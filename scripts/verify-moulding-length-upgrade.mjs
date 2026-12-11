import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

const connectionString = process.env.MOULDING_UPGRADE_DATABASE_URL;
if (!connectionString) throw new Error("MOULDING_UPGRADE_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
    !(/^\/roofing_moulding_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci_moulding_length_upgrade"))) {
  throw new Error("Moulding upgrade verification requires an isolated loopback upgrade database.");
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cutoff = "20261014020000_add_configurable_moulding_length";
const temporary = path.join(root, "node_modules/.cache", `moulding-upgrade-${randomUUID()}`);
const migrations = path.join(temporary, "migrations");
const configFile = path.join(temporary, "prisma.config.ts");
const cli = path.join(root, "node_modules/prisma/build/index.js");
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60000,
    env: { ...process.env, DATABASE_URL: connectionString, DIRECT_URL: connectionString, AUTH_TEST_DATABASE_URL: connectionString } });
  if (result.status !== 0) throw new Error(`Moulding upgrade subprocess failed: ${result.stderr || result.error?.message || "no diagnostics"}`);
}
const client = new pg.Client({ connectionString });
await client.connect();
try {
  assert.equal((await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0, "The upgrade database must be empty.");
  run(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(migrations, { recursive: true });
  for (const entry of await readdir(path.join(root, "prisma/migrations"), { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < cutoff) || entry.name === "migration_lock.toml") {
      await cp(path.join(root, "prisma/migrations", entry.name), path.join(migrations, entry.name), { recursive: true });
    }
  }
  await writeFile(configFile, `import { defineConfig } from "prisma/config";\nexport default defineConfig({schema: ${JSON.stringify(path.join(root, "prisma/schema.prisma"))}, migrations: {path: ${JSON.stringify(migrations)}}, datasource: {url: process.env.MOULDING_UPGRADE_DATABASE_URL}});\n`);
  run([cli, "migrate", "deploy", "--config", configFile]);
  await client.query(`INSERT INTO public."Material" (id,name,"pricePerMeter",category,"unitType",profile,availability,"updatedAt") VALUES
    ('moulding','Existing moulding',100,'SPANDREL','PIECE','SPANDREL_MOULDING','AVAILABLE',NOW()),
    ('archived','Archived moulding',100,'SPANDREL','PIECE','SPANDREL_MOULDING','UNAVAILABLE',NOW()),
    ('accessory','Other piece accessory',100,'SPANDREL','PIECE',NULL,'AVAILABLE',NOW()),
    ('panel','Existing panel',80,'SPANDREL','METER','SPANDREL_PANEL','AVAILABLE',NOW())`);
  const snapshot = { snapshotVersion: "1.5.0", mouldingResults: [{ usableLengthM: 2.25, perimeterM: 145.2, pieceCount: 65 }] };
  await client.query(`INSERT INTO public."Quotation" (id,"clientName","totalAmount","calculationSnapshot","updatedAt") VALUES ('history','Existing customer',6500,$1::jsonb,NOW())`, [JSON.stringify(snapshot)]);
  await client.query(`INSERT INTO public."QuotationItem" (id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot") VALUES ('history','history','moulding',65,6500,100,'PIECE')`);
  await client.query(`INSERT INTO public."Sale" (id,"invoiceNumber","totalAmount","amountPaid","quotationId","updatedAt") VALUES ('history','MOULDING-HISTORY',6500,6500,'history',NOW())`);
  await client.query(`INSERT INTO public."SaleItem" (id,"saleId","materialId",quantity,"priceSold",subtotal,"nameSnapshot","unitTypeSnapshot") VALUES ('history','history','moulding',65,100,6500,'Existing moulding','PIECE')`);
  const tables = ["Material", "Quotation", "QuotationItem", "Sale", "SaleItem", "AccountChangeLog"];
  const saved = async () => {
    const records = [];
    for (const table of tables) {
      // Compare every pre-existing field; later additive customer-event fields
      // are independently verified by verify-quotation-customer-upgrade.mjs.
      const added = table === "Quotation" ? ["customerPresentedAt", "effectiveAcceptanceId", "revisionOfId", "supersededById"]
        : table === "QuotationItem" ? ["fulfillmentModeSnapshot"] : [];
      const omit = ["minimumSaleQuantity", "minimumSaleQuantitySnapshot", "maximumSaleQuantity", "maximumSaleQuantitySnapshot", "mouldingUsableLengthMm", ...added].map((field) => ` - '${field}'`).join("");
      records.push((await client.query(`SELECT to_jsonb(record)${omit} AS record FROM public."${table}" record ORDER BY id`)).rows);
    }
    return records;
  };
  const before = await saved();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await saved(), before, "All pre-existing fields and issued evidence must remain unchanged.");
  assert.deepEqual((await client.query('SELECT id, "mouldingUsableLengthMm" AS length FROM public."Material" ORDER BY id')).rows,
    [{ id: "accessory", length: null }, { id: "archived", length: 2250 }, { id: "moulding", length: 2250 }, { id: "panel", length: null }]);
  await assert.rejects(client.query(`INSERT INTO public."Material" (id,name,"pricePerMeter",category,"unitType",profile,"updatedAt") VALUES ('missing','Unconfigured moulding',100,'SPANDREL','PIECE','SPANDREL_MOULDING',NOW())`), { code: "23514" });
  for (const length of [0, -1, 100001]) {
    await assert.rejects(client.query('UPDATE public."Material" SET "mouldingUsableLengthMm"=$1 WHERE id=\'moulding\'', [length]), { code: "23514" });
  }
  await client.query('UPDATE public."Material" SET "mouldingUsableLengthMm"=2000 WHERE id=\'moulding\'');
  assert.deepEqual((await client.query('SELECT "calculationSnapshot" FROM public."Quotation" WHERE id=\'history\'')).rows[0].calculationSnapshot, snapshot);
  const contract = (await client.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract;
  assert.ok(contract.actions.MATERIAL_CREATED.details.properties.after.properties.mouldingUsableLengthMm);
  run([cli, "migrate", "status"]);
  console.log("Moulding upgrade passed: backfill, clean deployment, constraints, historical evidence and audit contract.");
} finally { await client.end(); }
