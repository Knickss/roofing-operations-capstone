import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

const url = process.env.SALE_MAXIMUM_UPGRADE_DATABASE_URL;
if (!url) throw new Error("SALE_MAXIMUM_UPGRADE_DATABASE_URL is required.");
const target = new URL(url);
if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/roofing_quotation_review_[a-f0-9]{8}$/.test(target.pathname)) throw new Error("Use an empty isolated local quotation review database.");
const root = process.cwd(), migrations = path.join(root, "prisma/migrations");
const cutoff = "20261107010000_add_piece_box_sale_maximums";
const temp = path.join(root, "node_modules/.cache", `sale-maximum-upgrade-${randomUUID()}`);
const before = path.join(temp, "migrations-before"), config = path.join(temp, "before.config.mjs");
const cli = path.join(root, "node_modules/prisma/build/index.js");
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60000,
    env: { ...process.env, CI: "true", DATABASE_URL: url, DIRECT_URL: url, AUTH_TEST_DATABASE_URL: url } });
  if (result.status !== 0) throw new Error(`Maximum upgrade verification failed: ${result.stderr || result.error?.message}`);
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
  await writeFile(config, `import {defineConfig} from 'prisma/config';export default defineConfig({schema:${JSON.stringify(path.join(root, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(before)}},datasource:{url:process.env.SALE_MAXIMUM_UPGRADE_DATABASE_URL}});`);
  run([cli, "migrate", "deploy", "--config", config]);
  const skus = ["SCR-WOOD-50", "SCR-TECK-55", "SCR-TECK-65", "SCR-TYPES-1FT"];
  for (const [i, sku] of skus.entries()) await client.query(`INSERT INTO public."Material"(id,name,sku,"pricePerMeter",category,"unitType","stockQuantity","minimumSaleQuantity","updatedAt") VALUES ($1,$2,$3,10,'HARDWARE','PIECE',10000,100,NOW())`, [`maximum-${i}`, sku, sku]);
  await client.query(`INSERT INTO public."Material"(id,name,sku,"pricePerMeter",category,"unitType","updatedAt") VALUES
    ('box','Rivets','RIVETS',100,'HARDWARE','BOX',NOW()), ('meter','Linear product','METER',100,'INSULATION','METER',NOW());
    INSERT INTO public."Quotation"(id,"clientName",status,"totalAmount","updatedAt") VALUES
      ('pending','Pending','Pending',60000,NOW()), ('accepted','Historical signed quote','Approved',60000,NOW()), ('sold','Historical sold','Converted to Sale',20,NOW());
    INSERT INTO public."QuotationItem"(id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot","minimumSaleQuantitySnapshot") VALUES
      ('pending-line','pending','maximum-0',6000,60000,10,'PIECE',100), ('accepted-line','accepted','maximum-0',6000,60000,10,'PIECE',100), ('sold-line','sold','maximum-0',2,20,10,'PIECE',1);
    INSERT INTO public."UserProfile"("userId",role,"displayName","updatedAt") VALUES ('b7000000-0000-4000-8000-000000000001','EMPLOYEE','Historical staff',NOW());
    INSERT INTO public."QuotationCustomerEvent"(id,"quotationId","quotationVersion",type,"happenedAt","recordedByUserId","staffRole",method,"requestId","requestDigest","minimumQuantitySnapshot")
      VALUES ('v1-acceptance','accepted',NOW(),'ACCEPTED',NOW(),'b7000000-0000-4000-8000-000000000001','EMPLOYEE','SIGNED','prior-request',repeat('a',64),'{"version":1,"products":[{"materialId":"maximum-0","unitType":"PIECE","minimum":100,"quantity":6000}]}');
    UPDATE public."Quotation" SET "effectiveAcceptanceId"='v1-acceptance' WHERE id='accepted';
    INSERT INTO public."QuotationDraft"(id,"clientName",payload,"updatedAt") VALUES ('old-draft','Saved draft','{"addOns":[{"materialId":"maximum-0","quantity":"6000"}]}',NOW());
    INSERT INTO public."Sale"(id,"invoiceNumber","customerName","quotationId","totalAmount","amountPaid","updatedAt") VALUES ('sale','INV-MAXIMUM-UPGRADE','Historical customer','sold',20,5,NOW());
    INSERT INTO public."SalePayment"(id,"saleId","paymentNumber",sequence,"paymentMethod","amountApplied","amountTendered","changeDue","paidAt","updatedAt") VALUES ('payment','sale','INV-MAXIMUM-UPGRADE-01',1,'CASH',5,5,0,NOW(),NOW());`);
  const snapshot = async () => Object.fromEntries(await Promise.all(["Material", "Quotation", "QuotationItem", "QuotationDraft", "QuotationCustomerEvent", "Sale", "SalePayment", "AccountChangeLog"].map(async (table) => [table,
    (await client.query(`SELECT to_jsonb(t) - 'maximumSaleQuantity' - 'maximumSaleQuantitySnapshot' AS row FROM public."${table}" t ORDER BY id`)).rows])));
  const original = await snapshot();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(), original, "Preserve every original field, minimum, timestamp, stock, draft, signed event, sale and payment.");
  const initialized = (await client.query('SELECT id,sku,"maximumSaleQuantity" FROM public."Material" WHERE "maximumSaleQuantity" IS NOT NULL ORDER BY id')).rows;
  assert.deepEqual(initialized, skus.slice(0, 3).map((sku, i) => ({ id: `maximum-${i}`, sku, maximumSaleQuantity: 5000 })));
  assert.equal((await client.query('SELECT id FROM public."QuotationItem" WHERE "maximumSaleQuantitySnapshot" IS NOT NULL')).rowCount, 0);
  for (const quantity of [0, -1, 99]) await assert.rejects(client.query('UPDATE public."Material" SET "maximumSaleQuantity"=$1 WHERE id=\'maximum-0\'', [quantity]), { code: "23514" });
  await assert.rejects(client.query('UPDATE public."Material" SET "minimumSaleQuantity"=5001 WHERE id=\'maximum-0\''), { code: "23514" });
  await assert.rejects(client.query('UPDATE public."Material" SET "maximumSaleQuantity"=100 WHERE id=\'meter\''), { code: "23514" });
  await assert.rejects(client.query('UPDATE public."QuotationItem" SET "maximumSaleQuantitySnapshot"=99 WHERE id=\'pending-line\''), { code: "23514" });
  await client.query('UPDATE public."Material" SET "maximumSaleQuantity"=NULL WHERE id=\'maximum-0\'');
  assert.match(run([cli, "migrate", "status"]), /up to date/);
  console.log(JSON.stringify({ result: "Passed 50 → 51 maximum migration upgrade; original data preserved", initialized, typeSBoxesMeters: "uncapped", historicalAcceptance: "unchanged version 1, no maximum" }, null, 2));
} finally { await client.end(); }
