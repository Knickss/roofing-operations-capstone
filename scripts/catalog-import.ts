import { MATERIAL_UNIT_LOCKED_MESSAGE } from "../lib/catalog/material-usage";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Material } from "../lib/generated/prisma/client";
import { systemAuditActor, validateAuditEvent, type AuditEvent } from "../lib/audit/contract";
import { materialAuditContext, materialChanged, materialSnapshot } from "../lib/catalog/audit";
import { ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M, isRoofingRoofCoverageProfile } from "../lib/catalog/coverage";
import type { CatalogVariant } from "../lib/catalog/pricelist";
import { defaultCanSellDirectly, supportsMouldingConfiguration } from "../lib/catalog/constants";
import { SPANDREL_MOULDING_USABLE_LENGTH_MM } from "../lib/estimator/panel-precision";

const actor = systemAuditActor("system:catalog-import", "System / Catalog import");
const columns = ["name", "pricePerMeter", "effectiveCoverage", "unitType", "category", "fulfillmentMode",
  "allowedColors", "profile", "widthMm", "thicknessMm", "materialType", "finish", "stockLengthMm",
  "overlapMm", "minimumReusableOffcutMm", "mouldingUsableLengthMm", "minimumSaleQuantity", "ffdEligible"] as const;

function importedFields(variant: CatalogVariant) {
  return {
    name: variant.name, pricePerMeter: variant.unitPrice, effectiveCoverage: variant.effectiveCoverage,
    unitType: variant.unitType, category: variant.category, fulfillmentMode: variant.fulfillmentMode,
    allowedColors: variant.allowedColors, profile: variant.profile, widthMm: variant.widthMm,
    thicknessMm: variant.thicknessMm, materialType: variant.materialType, finish: variant.finish,
    stockLengthMm: variant.stockLengthMm, overlapMm: variant.overlapMm,
    minimumReusableOffcutMm: variant.minimumReusableOffcutMm, ffdEligible: variant.ffdEligible,
    minimumSaleQuantity: null as number | null,
    mouldingUsableLengthMm: variant.mouldingUsableLengthMm ?? (supportsMouldingConfiguration(variant.category, variant.unitType, variant.profile)
      ? SPANDREL_MOULDING_USABLE_LENGTH_MM : null),
  };
}

async function append(client: pg.PoolClient, event: AuditEvent) {
  validateAuditEvent(event);
  await client.query("SELECT * FROM public.roofing_append_audit_event($1::jsonb)", [JSON.stringify(event)]);
}

export async function importCatalog(pool: pg.Pool, allVariants: CatalogVariant[], unavailableOnly = false) {
  const correlationId = randomUUID();
  const variants = unavailableOnly ? allVariants.filter((variant) => variant.availability === "UNAVAILABLE") : allVariants;
  const counts = { selected: variants.length, inserted: 0, updated: 0, unchanged: 0, coverageBackfilled: 0, unavailableOnly };
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize import runs; ordinary material and stock APIs rely on row locks.
    await client.query("SELECT pg_advisory_xact_lock(1431520338, 8)");
    await client.query('SELECT id FROM public."Material" WHERE sku = ANY($1::text[]) ORDER BY id FOR UPDATE', [variants.map((variant) => variant.sku)]);
    for (const variant of [...variants].sort((a, b) => a.sku.localeCompare(b.sku))) {
      const data = importedFields(variant);
      // Normalize the existing coverage backfill before comparing snapshots so
      // an identical rerun cannot clear and re-add the same coverage value.
      const defaultCoverage = !unavailableOnly && data.category === "ROOFING" && data.unitType === "METER" &&
        isRoofingRoofCoverageProfile(data.profile) &&
        (data.effectiveCoverage === null || data.effectiveCoverage <= 0);
      if (defaultCoverage) data.effectiveCoverage = ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M;
      let before = (await client.query<Material>('SELECT * FROM public."Material" WHERE sku = $1 FOR UPDATE', [variant.sku])).rows[0];
      if (!before) {
        const create = { ...data, id: `c${randomUUID().replaceAll("-", "").slice(0, 24)}`, sku: variant.sku,
          stockQuantity: 0, wasteFactor: 1.10, reorderLevel: variant.fulfillmentMode === "STOCKED" ? 10 : 0, availability: variant.availability,
          canSellDirectly: defaultCanSellDirectly(variant.category, variant.unitType) };
        const keys = [...columns, "id", "sku", "stockQuantity", "wasteFactor", "reorderLevel", "availability", "canSellDirectly"] as const;
        const inserted = await client.query<Material>(`INSERT INTO public."Material" (${keys.map((key) => `"${key}"`).join(", ")}, "createdAt", "updatedAt")
          VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}, NOW(), NOW()) ON CONFLICT (sku) DO NOTHING RETURNING *`, keys.map((key) => create[key]));
        if (inserted.rows[0]) {
          const material = inserted.rows[0];
          await append(client, { ...materialAuditContext(actor, material, "CLI", correlationId), action: "MATERIAL_CREATED", details: { after: materialSnapshot(material) } });
          counts.inserted++;
          if (defaultCoverage) counts.coverageBackfilled++;
          continue;
        }
        // An API may have inserted this SKU after the first lookup. Lock and
        // snapshot that committed row instead of inventing a creation event.
        before = (await client.query<Material>('SELECT * FROM public."Material" WHERE sku = $1 FOR UPDATE', [variant.sku])).rows[0];
        if (!before) throw new Error("Catalog import conflicted with another mutation.");
      }
      // Import defaults must not replace a length confirmed in the material editor.
      data.minimumSaleQuantity = data.unitType === "METER" ? null : before.minimumSaleQuantity;
      if (before.mouldingUsableLengthMm != null) data.mouldingUsableLengthMm = before.mouldingUsableLengthMm;
      if (before.unitType !== data.unitType) {
        const references = await client.query<{ used: boolean }>(`SELECT
          EXISTS(SELECT 1 FROM public."QuotationItem" WHERE "materialId" = $1) OR
          EXISTS(SELECT 1 FROM public."SaleItem" WHERE "materialId" = $1) AS used`, [before.id]);
        if (before.stockQuantity !== 0 || references.rows[0].used) {
          throw Object.assign(new Error(`${before.name}: ${MATERIAL_UNIT_LOCKED_MESSAGE}`), { status: 409, code: "MATERIAL_UNIT_LOCKED" });
        }
      }
      // Preserve the original importer contract: existing stock, reorder level,
      // waste factor, archive status and stored direct-sale choice survive even
      // a fulfillment-mode edit. Creation defaults never overwrite an override.
      if (!materialChanged(before, { ...before, ...data })) { counts.unchanged++; continue; }
      const after = (await client.query<Material>(`UPDATE public."Material" SET ${columns.map((key, i) => `"${key}" = $${i + 1}`).join(", ")}, "updatedAt" = NOW()
        WHERE id = $${columns.length + 1} RETURNING *`, [...columns.map((key) => data[key]), before.id])).rows[0];
      await append(client, { ...materialAuditContext(actor, after, "CLI", correlationId), action: "MATERIAL_UPDATED",
        details: { before: materialSnapshot(before), after: materialSnapshot(after) } });
      counts.updated++;
      if (defaultCoverage && (before.effectiveCoverage === null || before.effectiveCoverage <= 0)) counts.coverageBackfilled++;
    }
    // Coverage defaults are restricted to the selected, confirmed profiles
    // above. A filtered import must never backfill unselected roofing rows.
    await append(client, { actor, subject: null, source: "CLI", outcome: "SUCCESS", action: "CATALOG_IMPORTED", correlationId,
      target: { type: "CATALOG", id: correlationId, reference: null, name: "Catalog import" }, details: counts });
    await client.query("COMMIT");
    return { correlationId, ...counts };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
