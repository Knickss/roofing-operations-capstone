import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Material } from "../lib/generated/prisma/client";
import { CATALOG_CATEGORIES } from "../lib/catalog/constants";
import { CONFIRMED_SPANDREL_IDENTITIES, STEEL_DECKING_VARIANTS } from "../lib/catalog/panel-catalog";
import { auditActorFromProfile, validateAuditEvent, type AuditEvent } from "../lib/audit/contract";
import { auditSqlContract } from "../lib/audit/sql-contract";
import { applyPanelCatalog, assertPanelCatalogFixtureUrl, previewPanelCatalog } from "./panel-catalog-setup";

describe.runIf(Boolean(process.env.PANEL_CATALOG_TEST_DATABASE_URL))("panel catalog setup on isolated PostgreSQL", () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    const connectionString = process.env.PANEL_CATALOG_TEST_DATABASE_URL;
    assertPanelCatalogFixtureUrl(connectionString);
    pool = new pg.Pool({ connectionString, max: 3 });
    expect((await pool.query('SELECT COUNT(*)::int AS count FROM public."Material"')).rows[0].count).toBe(0);
  });
  afterAll(async () => { await pool?.end(); });

  it("previews without writes, applies/repeats safely, preserves edits, and rolls back collisions and audit failures", async () => {
    for (const identity of CONFIRMED_SPANDREL_IDENTITIES) {
      await pool.query(`INSERT INTO public."Material" (id, sku, name, category, "unitType", "pricePerMeter", "stockQuantity", "reorderLevel",
        "fulfillmentMode", availability, "allowedColors", "finish", "canSellDirectly", "updatedAt")
        VALUES ($1, $2, 'Edited fixture name', 'SPANDREL', $3, 777, 17, 3, 'STOCKED', 'UNAVAILABLE', ARRAY['White'], 'Edited finish', $4, NOW())`,
      [`fixture-${identity.sku}`, identity.sku, identity.unitType, identity.sku.includes("WOOD")]);
    }
    await pool.query(`INSERT INTO public."Material" (id, sku, name, category, "unitType", "pricePerMeter", "profile", "effectiveCoverage", "updatedAt")
      VALUES ('unrelated', 'CUSTOM-ROOF', 'Edited other roof', 'ROOFING', 'METER', 999, 'OTHER', NULL, NOW())`);
    // A saved historical order proves neither coverage setup nor catalog rates
    // rewrite an issued quotation or its snapshot.
    await pool.query(`INSERT INTO public."Quotation" (id, "clientName", "totalAmount", "calculationSnapshot", "updatedAt")
      VALUES ('historical', 'Fixture customer', 100, '{"snapshotVersion":"1.4.0","roofResult":{"effectiveCoverageM":1.06}}', NOW())`);
    await pool.query(`INSERT INTO public."QuotationItem" (id, "quotationId", "materialId", quantity, subtotal)
      VALUES ('used-panel', 'historical', 'fixture-SPAN-040', 1, 100)`);
    const materials = async () => (await pool.query<Material>('SELECT * FROM public."Material" ORDER BY sku')).rows;
    const auditCount = async () => (await pool.query('SELECT COUNT(*)::int AS count FROM public."AccountChangeLog"')).rows[0].count as number;
    const before = await materials();
    const history = (await pool.query('SELECT * FROM public."Quotation" WHERE id = \'historical\'')).rows[0];
    const baselineAuditCount = await auditCount();
    const preview = await previewPanelCatalog(pool);
    expect(preview.entries.filter(({ action }) => action === "INSERT")).toHaveLength(7);
    expect(preview.entries.filter(({ action }) => action === "UPDATE")).toHaveLength(8);
    expect(await materials()).toEqual(before);
    expect(await auditCount()).toBe(baselineAuditCount);
    const result = await applyPanelCatalog(pool, preview.fingerprint);
    expect(result).toMatchObject({ selected: 15, inserted: 7, updated: 8, unchanged: 0, coverageBackfilled: 2 });
    const after = await materials();
    expect(after).toHaveLength(16);
    for (const original of before) {
      const saved = after.find(({ id }) => id === original.id)!;
      if (original.id === "unrelated") expect(saved).toEqual(original);
      else expect(saved).toEqual({ ...original, profile: original.unitType === "METER" ? "SPANDREL_PANEL" : "SPANDREL_MOULDING",
        mouldingUsableLengthMm: original.unitType === "PIECE" ? 2250 : null,
        effectiveCoverage: original.unitType === "METER" ? 0.14 : original.effectiveCoverage, updatedAt: saved.updatedAt });
    }
    for (const variant of STEEL_DECKING_VARIANTS) {
      expect(after.find(({ sku }) => sku === variant.sku)).toMatchObject({ category: "STEEL_DECKING", unitType: "METER",
        profile: variant.profile, widthMm: variant.widthMm, thicknessMm: variant.thicknessMm,
        effectiveCoverage: variant.effectiveCoverage, pricePerMeter: variant.unitPrice, canSellDirectly: true,
        stockQuantity: 0, reorderLevel: 0, fulfillmentMode: "MADE_TO_ORDER", allowedColors: [], ffdEligible: false });
    }
    expect((await pool.query('SELECT * FROM public."Quotation" WHERE id = \'historical\'')).rows[0]).toEqual(history);
    expect(await auditCount()).toBe(baselineAuditCount + 16);
    const repeat = await applyPanelCatalog(pool, (await previewPanelCatalog(pool)).fingerprint);
    expect(repeat).toMatchObject({ inserted: 0, updated: 0, unchanged: 15, coverageBackfilled: 0 });
    expect(await materials()).toEqual(after);
    expect(await auditCount()).toBe(baselineAuditCount + 17);

    const stale = await previewPanelCatalog(pool);
    // Reproduce all seven previously initialized disabled rows. A rerun must
    // preserve false without deciding whether it was a default or an override.
    await pool.query('UPDATE public."Material" SET "canSellDirectly" = false WHERE sku = ANY($1::text[])',
      [STEEL_DECKING_VARIANTS.map(({ sku }) => sku)]);
    await pool.query(`UPDATE public."Material" SET "pricePerMeter" = 888, "fulfillmentMode" = 'STOCKED', "stockQuantity" = 6,
      availability = 'UNAVAILABLE', finish = 'Edited decking finish' WHERE sku = 'DECK-WEB-48-080'`);
    await expect(applyPanelCatalog(pool, stale.fingerprint)).rejects.toThrow("changed since preview");
    const edited = await materials();
    await applyPanelCatalog(pool, (await previewPanelCatalog(pool)).fingerprint);
    expect(await materials()).toEqual(edited);
    expect(edited.filter(({ category }) => category === "STEEL_DECKING").every(({ canSellDirectly }) => !canSellDirectly)).toBe(true);

    // Even a used panel SKU with a wrong unit is refused without modifying its
    // unit or performing any earlier planned coverage update.
    await pool.query(`UPDATE public."Material" SET "unitType" = 'PIECE' WHERE sku = 'SPAN-040'`);
    await pool.query(`UPDATE public."Material" SET "effectiveCoverage" = NULL WHERE sku = 'SPAN-WOOD-040'`);
    const collisionBefore = await materials();
    const collisionAuditCount = await auditCount();
    const conflict = await previewPanelCatalog(pool);
    expect(conflict.entries[0]).toMatchObject({ action: "CONFLICT" });
    await expect(applyPanelCatalog(pool, conflict.fingerprint)).rejects.toThrow("SKU or unit conflicts");
    expect(await materials()).toEqual(collisionBefore);
    expect(await auditCount()).toBe(collisionAuditCount);
    await pool.query(`UPDATE public."Material" SET "unitType" = 'METER' WHERE sku = 'SPAN-040'`);
    await pool.query(`UPDATE public."Material" SET profile = 'OTHER' WHERE sku = 'DECK-FLAT-16-100'`);
    await expect(applyPanelCatalog(pool, (await previewPanelCatalog(pool)).fingerprint)).rejects.toThrow("SKU or unit conflicts");
    await pool.query(`UPDATE public."Material" SET profile = 'FLATDECK' WHERE sku = 'DECK-FLAT-16-100'`);

    // Reject a genuine SQL audit append after a planned row update; the whole
    // catalog operation, including preceding audit events, must roll back.
    await pool.query(`CREATE FUNCTION public.roofing_panel_fixture_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF current_setting('roofing.panel_fixture_reject', true) = 'on' AND NEW.action = 'CATALOG_IMPORTED' THEN
        RAISE EXCEPTION 'Synthetic panel fixture audit failure'; END IF; RETURN NEW; END; $$`);
    await pool.query(`CREATE TRIGGER roofing_panel_fixture_reject BEFORE INSERT ON public."AccountChangeLog"
      FOR EACH ROW EXECUTE FUNCTION public.roofing_panel_fixture_reject()`);
    const failingPool = new pg.Pool({ connectionString: process.env.PANEL_CATALOG_TEST_DATABASE_URL, options: "-c roofing.panel_fixture_reject=on", max: 1 });
    const failedBefore = await materials();
    const failedAuditCount = await auditCount();
    try { await expect(applyPanelCatalog(failingPool, (await previewPanelCatalog(pool)).fingerprint)).rejects.toThrow("Synthetic panel fixture audit failure"); }
    finally { await failingPool.end(); }
    expect(await materials()).toEqual(failedBefore);
    expect(await auditCount()).toBe(failedAuditCount);
    await applyPanelCatalog(pool, (await previewPanelCatalog(pool)).fingerprint);
  });

  it("accepts every historical inventory category and the new category in TypeScript and installed SQL", async () => {
    expect((await pool.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract).toEqual(auditSqlContract());
    const actor = auditActorFromProfile({ userId: randomUUID(), role: "ADMIN", displayName: "Panel fixture Admin" });
    for (const category of [null, ...CATALOG_CATEGORIES]) {
      const event: AuditEvent<"INVENTORY_CSV_GENERATED"> = {
        action: "INVENTORY_CSV_GENERATED", actor,
        subject: null, target: { type: "EXPORT", id: actor.id, reference: "fixture.csv", name: "Fixture export" },
        source: "APP", outcome: "SUCCESS", details: { dataset: "INVENTORY", filename: "fixture.csv", rowCount: 0, request: {},
          filters: { availability: "AVAILABLE", category, fulfillment: null, q: null } },
      };
      expect(() => validateAuditEvent(event)).not.toThrow();
      await expect(pool.query("SELECT * FROM public.roofing_append_audit_event($1::jsonb)", [JSON.stringify(event)])).resolves.toMatchObject({ rowCount: 1 });
    }
  });
});
