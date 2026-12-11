import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

// Explicitly supplied, empty, disposable loopback target; never reads the app's .env target.
const url = process.env.SALE_MINIMUM_UPGRADE_DATABASE_URL;
if (!url) throw new Error("SALE_MINIMUM_UPGRADE_DATABASE_URL is required.");
const target = new URL(url);
if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/roofing_quotation_review_[a-f0-9]{8}$/.test(target.pathname)) throw new Error("Use an isolated local quotation review database.");
const root = process.cwd(), migrations = path.join(root, "prisma/migrations");
const cutoff = "20261106110000_add_piece_box_sale_minimums";
const temp = path.join(root, "node_modules/.cache", `sale-minimum-upgrade-${randomUUID()}`);
const before = path.join(temp, "migrations-before"), config = path.join(temp, "before.config.mjs");
const cli = path.join(root, "node_modules/prisma/build/index.js");
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000,
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, AUTH_TEST_DATABASE_URL: url } });
  if (result.status !== 0) throw new Error(`Minimum upgrade verification failed: ${result.stderr || result.error?.message}`);
  return result.stdout;
};
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  assert.equal((await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rowCount, 0, "The upgrade database must be empty.");
  run(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(before, { recursive: true });
  for (const entry of await readdir(migrations, { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < cutoff) || entry.name === "migration_lock.toml") await cp(path.join(migrations, entry.name), path.join(before, entry.name), { recursive: true });
  }
  await writeFile(config, `import {defineConfig} from 'prisma/config';export default defineConfig({schema:${JSON.stringify(path.join(root, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(before)}},datasource:{url:process.env.SALE_MINIMUM_UPGRADE_DATABASE_URL}});`);
  run([cli, "migrate", "deploy", "--config", config]);
  const skus = ["SCR-WOOD-50", "SCR-TECK-55", "SCR-TECK-65", "SCR-TYPES-1FT"];
  for (const [i, sku] of skus.entries()) await client.query(`INSERT INTO public."Material"(id,name,sku,"pricePerMeter",category,"unitType","stockQuantity","updatedAt") VALUES ($1,$2,$3,10,'HARDWARE','PIECE',500,NOW())`, [`minimum-${i}`, `Historical ${sku}`, sku]);
  await client.query(`INSERT INTO public."Material"(id,name,sku,"pricePerMeter",category,"unitType","updatedAt") VALUES
    ('box','Blind Rivets','RIVETS',100,'HARDWARE','BOX',NOW()), ('meter','Meter product','METER',100,'INSULATION','METER',NOW());
    INSERT INTO public."Quotation"(id,"clientName",status,"totalAmount","updatedAt") VALUES
      ('legacy-approved','Legacy approved','Approved',20,NOW()), ('accepted','Accepted before minimum settings','Approved',20,NOW()), ('sold','Historical sold','Converted to Sale',20,NOW());
    INSERT INTO public."QuotationItem"(id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot") VALUES
      ('legacy-line','legacy-approved','minimum-0',2,20,10,'PIECE'), ('accepted-line','accepted','minimum-0',2,20,10,'PIECE'), ('sold-line','sold','minimum-0',2,20,10,'PIECE');
    INSERT INTO public."UserProfile"("userId",role,"displayName","updatedAt") VALUES ('b5000000-0000-4000-8000-000000000001','EMPLOYEE','Historical staff',NOW());
    INSERT INTO public."QuotationCustomerEvent"(id,"quotationId","quotationVersion",type,"happenedAt","recordedByUserId","staffRole","requestId","requestDigest")
      VALUES ('earlier-acceptance','accepted',NOW(),'ACCEPTED',NOW(),'b5000000-0000-4000-8000-000000000001','EMPLOYEE','prior-request',repeat('a',64));
    UPDATE public."Quotation" SET "effectiveAcceptanceId"='earlier-acceptance' WHERE id='accepted';
    INSERT INTO public."QuotationDraft"(id,"clientName",payload,"updatedAt") VALUES ('old-draft','Saved draft','{"addOns":[{"materialId":"minimum-0","quantity":"2"}]}',NOW());
    INSERT INTO public."Sale"(id,"invoiceNumber","customerName","quotationId","totalAmount","amountPaid","updatedAt") VALUES ('sale','INV-MINIMUM-UPGRADE','Historical customer','sold',20,5,NOW());
    INSERT INTO public."SalePayment"(id,"saleId","paymentNumber",sequence,"paymentMethod","amountApplied","amountTendered","changeDue","paidAt","updatedAt") VALUES ('payment','sale','INV-MINIMUM-UPGRADE-01',1,'CASH',5,5,0,NOW(),NOW());`);
  const snapshot = async (after = false) => Object.fromEntries(await Promise.all(["Material", "Quotation", "QuotationItem", "QuotationDraft", "QuotationCustomerEvent", "Sale", "SalePayment"].map(async (table) => {
    const field = table === "Material" ? "minimumSaleQuantity" : table === "QuotationItem" ? "minimumSaleQuantitySnapshot" : table === "QuotationCustomerEvent" ? "minimumQuantitySnapshot" : null;
    return [table, (await client.query(`SELECT to_jsonb(t) - 'maximumSaleQuantity' - 'maximumSaleQuantitySnapshot'${after && field ? ` - '${field}'` : ""} AS row FROM public."${table}" t ORDER BY id`)).rows];
  })));
  const original = await snapshot();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(true), original, "All original data, timestamps and history must survive.");
  const initialized = (await client.query('SELECT id,sku,"minimumSaleQuantity" FROM public."Material" WHERE "minimumSaleQuantity" IS NOT NULL ORDER BY id')).rows;
  assert.deepEqual(initialized, skus.map((sku, i) => ({ id: `minimum-${i}`, sku, minimumSaleQuantity: 100 })));
  assert.equal((await client.query('SELECT id FROM public."QuotationItem" WHERE "minimumSaleQuantitySnapshot" IS NOT NULL')).rowCount, 0);
  assert.equal((await client.query('SELECT id FROM public."QuotationCustomerEvent" WHERE "minimumQuantitySnapshot" IS NOT NULL')).rowCount, 0);
  for (const quantity of [0, -1]) await assert.rejects(client.query('UPDATE public."Material" SET "minimumSaleQuantity"=$1 WHERE id=\'box\'', [quantity]), { code: "23514" });
  await assert.rejects(client.query('UPDATE public."Material" SET "minimumSaleQuantity"=100 WHERE id=\'meter\''), { code: "23514" });
  assert.match(run([cli, "migrate", "status"]), /up to date/);
  console.log(JSON.stringify({ result: "Passed 49 → 50 migration upgrade; all original data retained", initialized, otherProducts: "null/baseline 1", historicalSnapshots: "null, no invented acceptance provenance" }, null, 2));
} finally { await client.end(); }
