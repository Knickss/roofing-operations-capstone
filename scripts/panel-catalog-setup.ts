import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import type { Material } from "../lib/generated/prisma/client";
import { systemAuditActor, validateAuditEvent, type AuditEvent } from "../lib/audit/contract";
import { materialAuditContext, materialSnapshot } from "../lib/catalog/audit";
import { ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M } from "../lib/catalog/coverage";
import { CONFIRMED_SPANDREL_IDENTITIES, PANEL_CATALOG_SETUP_SKUS, STEEL_DECKING_VARIANTS } from "../lib/catalog/panel-catalog";
import { MATERIAL_UNIT_LOCKED_MESSAGE } from "../lib/catalog/material-usage";
import { defaultCanSellDirectly } from "../lib/catalog/constants";
import { SPANDREL_MOULDING_USABLE_LENGTH_MM } from "../lib/estimator/panel-precision";

type SetupFields = Omit<Material, "id" | "createdAt" | "updatedAt">;
type Entry = {
  sku: string;
  action: "INSERT" | "UPDATE" | "UNCHANGED" | "MISSING" | "CONFLICT";
  before: Material | null;
  changes: Partial<SetupFields>;
  reason?: string;
};
const actor = systemAuditActor("system:panel-catalog-setup", "System / Panel catalog setup");

export function buildPanelCatalogPlan(materials: readonly Material[], targetIdentity?: string) {
  const existing = new Map(materials.map((material) => [material.sku, material]));
  const entries: Entry[] = [];
  for (const identity of CONFIRMED_SPANDREL_IDENTITIES) {
    const before = existing.get(identity.sku) ?? null;
    if (!before) {
      entries.push({ sku: identity.sku, action: "MISSING", before, changes: {}, reason: "Existing spandrel record is absent; no insert planned." });
      continue;
    }
    let reason: string | undefined;
    if (before.unitType !== identity.unitType) reason = MATERIAL_UNIT_LOCKED_MESSAGE;
    else if (before.category !== "SPANDREL" || before.ffdEligible ||
      (before.profile !== null && before.profile !== identity.profile)) reason = "SKU has conflicting category or role metadata.";
    else if (identity.unitType === "METER" && before.thicknessMm !== null && before.thicknessMm !== 0.4) reason = "SKU has conflicting panel thickness.";
    else if ("widthMm" in identity && before.widthMm !== null && before.widthMm !== identity.widthMm) reason = "SKU has conflicting moulding width.";
    const changes: Partial<SetupFields> = {};
    if (before.profile === null) changes.profile = identity.profile;
    if (identity.unitType === "PIECE" && before.mouldingUsableLengthMm == null) {
      changes.mouldingUsableLengthMm = SPANDREL_MOULDING_USABLE_LENGTH_MM;
    }
    if (identity.unitType === "METER" && before.effectiveCoverage !== ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M) {
      changes.effectiveCoverage = ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M;
    }
    entries.push({ sku: identity.sku, before, changes: reason ? {} : changes,
      action: reason ? "CONFLICT" : Object.keys(changes).length ? "UPDATE" : "UNCHANGED", ...(reason ? { reason } : {}) });
  }
  for (const variant of STEEL_DECKING_VARIANTS) {
    const before = existing.get(variant.sku) ?? null;
    if (!before) {
      const { unitPrice, ...fields } = variant;
      entries.push({ sku: variant.sku, action: "INSERT", before, changes: {
        ...fields, pricePerMeter: unitPrice, canSellDirectly: defaultCanSellDirectly(variant.category, variant.unitType),
        stockQuantity: 0, reorderLevel: 0, wasteFactor: 1,
      } });
      continue;
    }
    // An existing SKU must already establish the same physical variant. Fail
    // closed on collisions, including unused unit mismatches; never change units.
    const reason = before.unitType !== "METER" ? MATERIAL_UNIT_LOCKED_MESSAGE :
      before.category !== variant.category || before.profile !== variant.profile ||
      before.widthMm !== variant.widthMm || before.thicknessMm !== variant.thicknessMm || before.ffdEligible
        ? "SKU has conflicting decking variant metadata." : undefined;
    // Preserve all existing valid specifications and commercial settings.
    const changes = !reason && (before.effectiveCoverage === null || !Number.isFinite(before.effectiveCoverage) || before.effectiveCoverage <= 0)
      ? { effectiveCoverage: variant.effectiveCoverage } : {};
    entries.push({ sku: variant.sku, before, changes, action: reason ? "CONFLICT" :
      Object.keys(changes).length ? "UPDATE" : "UNCHANGED", ...(reason ? { reason } : {}) });
  }
  const fingerprint = createHash("sha256").update(JSON.stringify(targetIdentity ? { targetIdentity, entries } : entries)).digest("hex");
  return { fingerprint, entries };
}

// The default operation remains confined to identified local fixtures.
// Hosted operations additionally require an explicit confirmed project binding.
export function assertPanelCatalogFixtureUrl(connectionString: string | undefined) {
  if (!connectionString) throw new Error("PANEL_CATALOG_DATABASE_URL is required.");
  const target = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(target.protocol) ||
    !["127.0.0.1", "localhost"].includes(target.hostname) ||
    !/^\/roofing_(?:panel_catalog|inventory)_review_[a-f0-9]{8}$/.test(target.pathname)) {
    throw new Error("Panel catalog setup requires a named, isolated loopback fixture database.");
  }
}

export type PanelCatalogTarget = { readonly supabaseProjectRef: string };

/** A hosted operation must explicitly bind the confirmed project, database and TLS target. */
export function assertPanelCatalogTargetUrl(connectionString: string | undefined, target?: PanelCatalogTarget): string {
  if (!target) assertPanelCatalogFixtureUrl(connectionString);
  if (!connectionString) throw new Error("PANEL_CATALOG_DATABASE_URL is required.");
  const url = new URL(connectionString);
  if (target) {
    const ref = target.supabaseProjectRef;
    const direct = url.hostname === `db.${ref}.supabase.co`;
    const pooled = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) &&
      decodeURIComponent(url.username).endsWith(`.${ref}`);
    if (!/^[a-z0-9]{20}$/.test(ref) || !["postgres:", "postgresql:"].includes(url.protocol) ||
      !(direct || pooled) || url.pathname !== "/postgres" ||
      !["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode") ?? "") ||
      (url.searchParams.has("schema") && url.searchParams.get("schema") !== "public")) {
      throw new Error("Panel catalog setup requires the explicitly confirmed Supabase project, postgres database, public schema and TLS.");
    }
  }
  return JSON.stringify([url.hostname, url.port || "5432", url.pathname, target?.supabaseProjectRef ?? null]);
}

async function selectedMaterials(client: pg.PoolClient, lock = false) {
  return (await client.query<Material>(`SELECT * FROM public."Material" WHERE sku = ANY($1::text[]) ORDER BY sku${lock ? " FOR UPDATE" : ""}`,
    [PANEL_CATALOG_SETUP_SKUS])).rows;
}

export async function previewPanelCatalog(pool: pg.Pool, target?: PanelCatalogTarget) {
  const targetIdentity = assertPanelCatalogTargetUrl(pool.options.connectionString, target);
  const client = await pool.connect();
  try { return buildPanelCatalogPlan(await selectedMaterials(client), targetIdentity); }
  finally { client.release(); }
}

async function append(client: pg.PoolClient, event: AuditEvent) {
  validateAuditEvent(event);
  await client.query("SELECT * FROM public.roofing_append_audit_event($1::jsonb)", [JSON.stringify(event)]);
}

export async function applyPanelCatalog(pool: pg.Pool, previewFingerprint: string, target?: PanelCatalogTarget) {
  const targetIdentity = assertPanelCatalogTargetUrl(pool.options.connectionString, target);
  const client = await pool.connect();
  const correlationId = randomUUID();
  try {
    await client.query("BEGIN");
    // Share the import lock; row locks serialize material/stock API edits.
    await client.query("SELECT pg_advisory_xact_lock(1431520338, 8)");
    const plan = buildPanelCatalogPlan(await selectedMaterials(client, true), targetIdentity);
    if (plan.fingerprint !== previewFingerprint) throw new Error("Catalog changed since preview; preview again before applying.");
    if (plan.entries.some((entry) => entry.action === "CONFLICT")) throw new Error("Catalog setup has SKU or unit conflicts; resolve the preview first.");
    const counts = { selected: 0, inserted: 0, updated: 0, unchanged: 0, coverageBackfilled: 0, unavailableOnly: false };
    for (const entry of plan.entries) {
      if (entry.action === "MISSING") continue;
      counts.selected++;
      if (entry.action === "UNCHANGED") { counts.unchanged++; continue; }
      const changes = entry.changes;
      const keys = Object.keys(changes) as (keyof SetupFields)[];
      let after: Material;
      if (entry.action === "INSERT") {
        // No upsert: a concurrent API SKU collision aborts the whole transaction.
        after = (await client.query<Material>(`INSERT INTO public."Material" (${keys.map((key) => `"${key}"`).join(", ")}, id, "createdAt", "updatedAt")
          VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}, $${keys.length + 1}, NOW(), NOW()) RETURNING *`,
          [...keys.map((key) => changes[key]), `c${randomUUID().replaceAll("-", "").slice(0, 24)}`])).rows[0];
        await append(client, { ...materialAuditContext(actor, after, "CLI", correlationId), action: "MATERIAL_CREATED", details: { after: materialSnapshot(after) } });
        counts.inserted++;
      } else {
        if (!entry.before) throw new Error("Missing setup update identity.");
        after = (await client.query<Material>(`UPDATE public."Material" SET ${keys.map((key, i) => `"${key}" = $${i + 1}`).join(", ")}, "updatedAt" = NOW()
          WHERE id = $${keys.length + 1} RETURNING *`, [...keys.map((key) => changes[key]), entry.before.id])).rows[0];
        await append(client, { ...materialAuditContext(actor, after, "CLI", correlationId), action: "MATERIAL_UPDATED",
          details: { before: materialSnapshot(entry.before), after: materialSnapshot(after) } });
        counts.updated++;
        if (changes.effectiveCoverage !== undefined) counts.coverageBackfilled++;
      }
    }
    await append(client, { actor, subject: null, source: "CLI", outcome: "SUCCESS", action: "CATALOG_IMPORTED", correlationId,
      target: { type: "CATALOG", id: correlationId, reference: null, name: "Spandrel and decking setup" }, details: counts });
    await client.query("COMMIT");
    return { correlationId, ...counts };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
