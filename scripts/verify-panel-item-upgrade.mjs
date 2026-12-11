import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

// A separately created EMPTY fixture only; never resets or edits migration history.
const connectionString = process.env.PANEL_ITEM_UPGRADE_DATABASE_URL;
if (!connectionString) throw new Error("PANEL_ITEM_UPGRADE_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
    !(/^\/roofing_panel_item_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci_panel_item_upgrade"))) {
  throw new Error("Panel-item upgrade verification requires an isolated loopback upgrade database.");
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrations = path.join(root, "prisma/migrations");
const cutoff = "20261012140000_add_panel_item_snapshots";
const cacheRoot = path.join(root, "node_modules/.cache");
const temporary = path.join(cacheRoot, `panel-item-upgrade-${randomUUID()}`);
const oldMigrations = path.join(temporary, "migrations");
const configFile = path.join(temporary, "prisma.config.ts");
const client = new pg.Client({ connectionString });
const cli = path.join(root, "node_modules/prisma/build/index.js");
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000,
    env: { ...process.env, DATABASE_URL: connectionString, DIRECT_URL: connectionString, AUTH_TEST_DATABASE_URL: connectionString } });
  if (result.status !== 0) throw new Error(`Panel-item upgrade subprocess failed: ${result.stderr || result.error?.message || "no diagnostics"}`);
  return result.stdout;
};

await client.connect();
try {
  assert.equal((await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0, "The upgrade database must be empty.");
  run(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(oldMigrations, { recursive: true });
  for (const entry of await readdir(migrations, { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < cutoff) || entry.name === "migration_lock.toml") {
      await cp(path.join(migrations, entry.name), path.join(oldMigrations, entry.name), { recursive: true });
    }
  }
  await writeFile(configFile, `import { defineConfig } from "prisma/config";\nexport default defineConfig({schema: ${JSON.stringify(path.join(root, "prisma/schema.prisma"))}, migrations: {path: ${JSON.stringify(oldMigrations)}}, datasource: {url: process.env.PANEL_ITEM_UPGRADE_DATABASE_URL}});\n`);
  run([cli, "migrate", "deploy", "--config", configFile]);
  await client.query(`INSERT INTO public."Material" (id,name,"pricePerMeter","effectiveCoverage","updatedAt") VALUES ('panel-upgrade','Historical roof',350,1,NOW())`);
  const roofSheets = { version: 1, materialId: "panel-upgrade", selectedColor: null, totalSheetCount: 10, totalLinearMeters: 60,
    batches: [{ sourceRoofId: "roof", sourceRoofLabel: "Old roof", sheetCount: 10, sheetLengthM: 6, totalLinearMeters: 60 }] };
  for (const [id, calculation, roof] of [
    ["plural", { snapshotVersion: "1.4.0", roofResults: [{ id: "roof", rows: 10, sheetLengthM: 6, totalLinearMeters: 60 }] }, roofSheets],
    ["singular", { snapshotVersion: "1.0.0", roofResult: { id: "roof", rows: 10, sheetLengthM: 6, totalLinearMeters: 60 } }, null],
    ["manual", null, null],
  ]) {
    await client.query(`INSERT INTO public."Quotation" (id,"clientName","totalAmount","calculationSnapshot","updatedAt") VALUES ($1,'Legacy customer',21000,$2::jsonb,NOW())`, [id, JSON.stringify(calculation)]);
    await client.query(`INSERT INTO public."QuotationItem" (id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot","roofSheetSnapshot") VALUES ($1,$1,'panel-upgrade',60,21000,350,'METER',$2::jsonb)`, [id, JSON.stringify(roof)]);
    await client.query(`INSERT INTO public."Sale" (id,"invoiceNumber","customerName","totalAmount","amountPaid","quotationId","updatedAt") VALUES ($1,$1,'Legacy customer',21000,21000,$1,NOW())`, [id]);
    await client.query(`INSERT INTO public."SaleItem" (id,"saleId","materialId",quantity,"priceSold",subtotal,"nameSnapshot","unitTypeSnapshot","roofSheetSnapshot") VALUES ($1,$1,'panel-upgrade',60,350,21000,'Historical roof','METER',$2::jsonb)`, [id, JSON.stringify(roof)]);
  }
  await client.query(`INSERT INTO public."QuotationDraft" (id,"clientName",payload,"updatedAt") VALUES ('v1','Legacy', $1::jsonb,NOW())`,
    [JSON.stringify({ version: 1, clientName: "Legacy", roofTakeoffs: [], runs: [], addOns: [], contingencies: {}, nextRoofNumber: 5 })]);
  const actorId = "34000000-0000-4000-8000-000000000001";
  await client.query(`INSERT INTO public."UserProfile" ("userId",role,"updatedAt") VALUES ($1,'ADMIN',NOW())`, [actorId]);
  await client.query(`INSERT INTO public."AccountChangeLog" (id,"actorId","targetUserId",action,"after") VALUES ('history',$1,$2,'PASSWORD_CHANGED','{"changed":true}')`, [actorId, actorId]);
  const snapshot = () => Promise.all(["Material", "Quotation", "QuotationItem", "Sale", "SaleItem", "QuotationDraft", "AccountChangeLog"].map(async (table) => {
    const added = table === "Quotation" ? ["customerPresentedAt", "effectiveAcceptanceId", "revisionOfId", "supersededById"]
      : table === "QuotationItem" ? ["fulfillmentModeSnapshot"] : table === "QuotationDraft" ? ["revisionOfId", "revisionNote"] : [];
    const omit = ["minimumSaleQuantity", "minimumSaleQuantitySnapshot", "maximumSaleQuantity", "maximumSaleQuantitySnapshot", "panelRequirementSnapshot", "commercialSourceSnapshot", "mouldingUsableLengthMm", ...added].map((field) => ` - '${field}'`).join("");
    return (await client.query(`SELECT to_jsonb(record)${omit} AS record FROM public."${table}" record ORDER BY id`)).rows;
  }));
  const before = await snapshot();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(), before, "Historical dimensions, rates, roof batches, drafts and audit history must be preserved.");
  assert.equal((await client.query('SELECT id FROM public."Material" WHERE "mouldingUsableLengthMm" IS NOT NULL')).rowCount, 0);
  for (const table of ["QuotationItem", "SaleItem"]) {
    assert.equal((await client.query(`SELECT id FROM public."${table}" WHERE "panelRequirementSnapshot" IS NOT NULL OR "commercialSourceSnapshot" IS NOT NULL`)).rowCount, 0);
    const panels = { version: 1, kind: "DECKING", materialId: "panel-upgrade", selectedColor: null, totalPanelCount: 10, totalLinearMeters: 60,
      batches: [{ sourceTakeoffId: "deck", sourceTakeoffLabel: "Deck", panelCount: 10, panelLengthM: 6, totalLinearMeters: 60 }] };
    const source = { version: 1, source: "DECKING_TAKEOFF", materialId: "panel-upgrade", selectedColor: null, sourceTakeoffIds: ["deck"] };
    await client.query("BEGIN");
    try {
      await client.query(`UPDATE public."${table}" SET "panelRequirementSnapshot"=$1::jsonb,"commercialSourceSnapshot"=$2::jsonb WHERE id='plural'`, [JSON.stringify(panels), JSON.stringify(source)]);
      const row = (await client.query(`SELECT "panelRequirementSnapshot","commercialSourceSnapshot","roofSheetSnapshot" FROM public."${table}" WHERE id='plural'`)).rows[0];
      assert.deepEqual(row, { panelRequirementSnapshot: panels, commercialSourceSnapshot: source, roofSheetSnapshot: roofSheets });
    } finally { await client.query("ROLLBACK"); }
  }
  const sql = run(["node_modules/tsx/dist/cli.mjs", "scripts/render-audit-contract.ts"]);
  assert.deepEqual((await client.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract, JSON.parse(sql.split("$audit_json$")[1]));
  run([cli, "migrate", "status"]);
  process.stdout.write("Panel-item upgrade verified: historical quotations, sales, v1 drafts and audits preserved; nullable batch/source JSON and matching SQL contract available.\n");
} finally {
  await client.end();
  if (path.dirname(path.resolve(temporary)) !== path.resolve(cacheRoot)) throw new Error("Unsafe panel-item scratch directory.");
  await rm(temporary, { recursive: true, force: true });
}
