import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Additive upgrade verification on a separately created EMPTY loopback database.
// No reset, production connection, or migration-history edits are permitted.
const connectionString = process.env.ROOF_SHEET_UPGRADE_DATABASE_URL;
if (!connectionString) throw new Error("ROOF_SHEET_UPGRADE_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
    !(/^\/roofing_roof_sheet_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci_roof_sheet_upgrade"))) {
  throw new Error("Roof-sheet upgrade verification requires an isolated loopback upgrade database.");
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrations = path.join(root, "prisma/migrations");
const cutoff = "20261004120000_add_roof_sheet_item_snapshots";
const cacheRoot = path.join(root, "node_modules/.cache");
const temporary = path.join(cacheRoot, `roof-sheet-upgrade-${randomUUID()}`);
const oldMigrations = path.join(temporary, "migrations");
const configFile = path.join(temporary, "prisma.config.ts");
const client = new pg.Client({ connectionString });
const runNode = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000,
    env: { ...process.env, DATABASE_URL: connectionString, DIRECT_URL: connectionString, AUTH_TEST_DATABASE_URL: connectionString } });
  if (result.status !== 0) throw new Error(`Roof-sheet upgrade subprocess failed: ${result.stderr || result.error?.message || "no diagnostics"}`);
};

await client.connect();
try {
  assert.equal((await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0,
    "The upgrade database must be empty; no reset is performed.");
  runNode(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(oldMigrations, { recursive: true });
  for (const entry of await readdir(migrations, { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < cutoff) || entry.name === "migration_lock.toml") {
      await cp(path.join(migrations, entry.name), path.join(oldMigrations, entry.name), { recursive: true });
    }
  }
  await writeFile(configFile, `import { defineConfig } from "prisma/config";\nexport default defineConfig({schema: ${JSON.stringify(path.join(root, "prisma/schema.prisma"))}, migrations: {path: ${JSON.stringify(oldMigrations)}}, datasource: {url: process.env.ROOF_SHEET_UPGRADE_DATABASE_URL}});\n`);
  const prismaCli = path.join(root, "node_modules/prisma/build/index.js");
  runNode([prismaCli, "migrate", "deploy", "--config", configFile]);

  const roofs = [
    { id: "front", label: "Front roof", materialId: "roof-upgrade", rows: 12, sheetLengthM: 6, totalLinearMeters: 72 },
    { id: "rear", label: "Rear roof", materialId: "roof-upgrade", rows: 8, sheetLengthM: 4, totalLinearMeters: 32 },
  ];
  await client.query(`INSERT INTO public."Material" (id, name, "pricePerMeter", "effectiveCoverage", "updatedAt")
    VALUES ('roof-upgrade', 'Historical Ribtype', 350, 1, NOW())`);
  for (const [id, calculation] of [
    ["plural", { snapshotVersion: "1.3.0", roofResults: roofs }],
    ["singular", { snapshotVersion: "1.0.0", roofResult: roofs[0] }], ["manual", null],
  ]) {
    const quantity = id === "plural" ? 104 : 72;
    await client.query(`INSERT INTO public."Quotation" (id, "clientName", "totalAmount", "calculationSnapshot", "updatedAt")
      VALUES ($1, 'Historical customer', $2, $3::jsonb, NOW())`, [id, quantity * 350, calculation === null ? null : JSON.stringify(calculation)]);
    await client.query(`INSERT INTO public."QuotationItem" (id, "quotationId", "materialId", quantity, subtotal, "unitPriceSnapshot", "unitTypeSnapshot")
      VALUES ($1, $2, 'roof-upgrade', $3, $4, 350, 'METER')`, [`quote-${id}`, id, quantity, quantity * 350]);
    await client.query(`INSERT INTO public."Sale" (id, "invoiceNumber", "customerName", "totalAmount", "amountPaid", "quotationId", "updatedAt")
      VALUES ($1, $2, 'Historical customer', $3, $3, $1, NOW())`, [id, `INV-UPGRADE-${id}`, quantity * 350]);
    await client.query(`INSERT INTO public."SaleItem" (id, "saleId", "materialId", quantity, "priceSold", subtotal, "nameSnapshot", "unitTypeSnapshot")
      VALUES ($1, $2, 'roof-upgrade', $3, 350, $4, 'Historical Ribtype', 'METER')`, [`sale-${id}`, id, quantity, quantity * 350]);
  }
  const actorId = "32000000-0000-4000-8000-000000000001";
  await client.query(`INSERT INTO public."UserProfile" ("userId", role, "updatedAt") VALUES ($1, 'ADMIN', NOW())`, [actorId]);
  // Use separate parameters for the VARCHAR actor and UUID target columns.
  await client.query(`INSERT INTO public."AccountChangeLog" (id, "actorId", "targetUserId", action, "after")
    VALUES ('roof-upgrade-history', $1, $2, 'PASSWORD_CHANGED', '{"changed":true}')`, [actorId, actorId]);
  const snapshot = async () => Promise.all(["Quotation", "QuotationItem", "Sale", "SaleItem", "AccountChangeLog"].map(async (table) =>
    (await client.query(`SELECT to_jsonb(record) - 'minimumSaleQuantitySnapshot' - 'maximumSaleQuantitySnapshot' - 'roofSheetSnapshot' - 'panelRequirementSnapshot' - 'commercialSourceSnapshot' - 'fulfillmentModeSnapshot' - 'customerPhone' - 'clientPhone' - 'paymentTermsSnapshot' - 'checkoutKey' - 'checkoutFingerprint' - 'customerPresentedAt' - 'effectiveAcceptanceId' - 'revisionOfId' - 'supersededById' AS record FROM public."${table}" record ORDER BY id`)).rows));
  const before = await snapshot();
  runNode([prismaCli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(), before, "Historical financial, calculation and audit records must be preserved.");
  for (const table of ["QuotationItem", "SaleItem"]) {
    assert.equal((await client.query(`SELECT id FROM public."${table}" WHERE "roofSheetSnapshot" IS NOT NULL`)).rowCount, 0);
    const saved = { version: 1, materialId: "roof-upgrade", selectedColor: null, totalSheetCount: 20, totalLinearMeters: 104,
      batches: roofs.map((roof) => ({ sourceRoofId: roof.id, sourceRoofLabel: roof.label, sheetCount: roof.rows,
        sheetLengthM: roof.sheetLengthM, totalLinearMeters: roof.totalLinearMeters })) };
    // Verify new nullable JSON can be written without altering old rows.
    await client.query("BEGIN");
    try {
      await client.query(`UPDATE public."${table}" SET "roofSheetSnapshot" = $1::jsonb WHERE id = $2`,
        [JSON.stringify(saved), table === "QuotationItem" ? "quote-plural" : "sale-plural"]);
      const [row] = (await client.query(`SELECT "roofSheetSnapshot" FROM public."${table}" WHERE id = $1`,
        [table === "QuotationItem" ? "quote-plural" : "sale-plural"])).rows;
      assert.deepEqual(row.roofSheetSnapshot, saved);
    } finally { await client.query("ROLLBACK"); }
  }
  assert.equal((await client.query(`SELECT migration_name FROM public."_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`)).rowCount, 0);
  const contract = (await client.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract;
  assert.ok(contract.actions.SALE_CHECKED_OUT.details.properties.sale.properties.itemsPreview.items.properties.roofSheets);
  assert.ok(contract.actions.QUOTATION_ISSUED.details.properties.after.properties.itemsPreview.items.properties.roofSheets);
  process.stdout.write("Roof-sheet upgrade verified: singular/plural/manual quotations, frozen sales and audit history preserved; nullable JSON writes and new SQL contracts available.\n");
} finally {
  await client.end();
  if (path.dirname(path.resolve(temporary)) !== path.resolve(cacheRoot)) throw new Error("Unsafe roof-sheet scratch directory.");
  await rm(temporary, { recursive: true, force: true });
}
