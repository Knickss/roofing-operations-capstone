import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

// Requires a separately created EMPTY loopback database. No reset or history edits.
const url = process.env.QUOTATION_CUSTOMER_UPGRADE_DATABASE_URL;
if (!url) throw new Error("QUOTATION_CUSTOMER_UPGRADE_DATABASE_URL is required.");
const target = new URL(url);
if (!["localhost", "127.0.0.1"].includes(target.hostname) || !/^\/roofing_quotation_review_[a-f0-9]{8}$/.test(target.pathname)) throw new Error("Use an isolated local quotation review database.");
const root = process.cwd(), migrations = path.join(root, "prisma/migrations");
const cutoff = "20261106093000_add_quotation_customer_events";
const temp = path.join(root, "node_modules/.cache", `quotation-customer-upgrade-${randomUUID()}`);
const before = path.join(temp, "migrations-before"), config = path.join(temp, "before.config.mjs");
const cli = path.join(root, "node_modules/prisma/build/index.js");
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000,
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, AUTH_TEST_DATABASE_URL: url } });
  if (result.status !== 0) throw new Error(`Upgrade verification failed: ${result.stderr || result.error?.message}`);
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
  await writeFile(config, `import {defineConfig} from 'prisma/config';export default defineConfig({schema:${JSON.stringify(path.join(root, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(before)}},datasource:{url:process.env.QUOTATION_CUSTOMER_UPGRADE_DATABASE_URL}});`);
  run([cli, "migrate", "deploy", "--config", config]);
  await client.query(`INSERT INTO public."Material"(id,name,"pricePerMeter",category,"unitType","stockQuantity","updatedAt") VALUES ('historical-product','Original product',100,'HARDWARE','PIECE',20,NOW());
    INSERT INTO public."Quotation"(id,"clientName",status,"totalAmount","calculationSnapshot","updatedAt") VALUES
      ('legacy-approved','Approved before customer events','Approved',200,'{"historical":"frozen"}',NOW()),
      ('legacy-sold','Sold before customer events','Converted to Sale',200,'{"historical":"frozen"}',NOW());
    INSERT INTO public."QuotationItem"(id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot") VALUES
      ('approved-item','legacy-approved','historical-product',2,200,100,'PIECE'),('sold-item','legacy-sold','historical-product',2,200,100,'PIECE');
    INSERT INTO public."Sale"(id,"invoiceNumber","customerName","quotationId","totalAmount","amountPaid","updatedAt") VALUES ('legacy-sale','INV-CUSTOMER-UPGRADE','Original customer','legacy-sold',200,50,NOW());
    INSERT INTO public."SalePayment"(id,"saleId","paymentNumber",sequence,"paymentMethod","amountApplied","amountTendered","changeDue","paidAt","updatedAt") VALUES ('legacy-payment','legacy-sale','INV-CUSTOMER-UPGRADE-01',1,'CASH',50,50,0,NOW(),NOW());`);
  const snapshot = async () => ({
    quotations: (await client.query('SELECT id,"clientName",status,"totalAmount","calculationSnapshot","updatedAt" FROM public."Quotation" ORDER BY id')).rows,
    items: (await client.query('SELECT id,"quotationId","materialId",quantity,subtotal,"unitPriceSnapshot","unitTypeSnapshot" FROM public."QuotationItem" ORDER BY id')).rows,
    sales: (await client.query('SELECT * FROM public."Sale" ORDER BY id')).rows,
    payments: (await client.query('SELECT * FROM public."SalePayment" ORDER BY id')).rows,
    stock: (await client.query('SELECT id,"stockQuantity" FROM public."Material" ORDER BY id')).rows,
  });
  const old = await snapshot();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(), old);
  assert.equal((await client.query('SELECT * FROM public."QuotationCustomerEvent"')).rowCount, 0);
  assert.equal((await client.query('SELECT * FROM public."Quotation" WHERE "effectiveAcceptanceId" IS NOT NULL OR "customerPresentedAt" IS NOT NULL')).rowCount, 0);
  assert.equal((await client.query('SELECT * FROM public."QuotationItem" WHERE "fulfillmentModeSnapshot" IS NOT NULL')).rowCount, 0);
  assert.match(run([cli, "migrate", "status"]), /up to date/);
  console.log("Passed 48 → 49 migration upgrade: legacy Approved remains unaccepted; saved quotations, items, sale, payment and stock remain unchanged.");
} finally { await client.end(); }
