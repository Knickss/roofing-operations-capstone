import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Only a newly created empty loopback database is accepted. No reset or shared
// database changes are used to verify this additive upgrade.
const connectionString = process.env.DIRECT_POS_UPGRADE_DATABASE_URL;
if (!connectionString) throw new Error("DIRECT_POS_UPGRADE_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["localhost", "127.0.0.1"].includes(target.hostname) ||
    !(/^\/roofing_direct_pos_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci_direct_pos_upgrade"))) {
  throw new Error("Direct POS upgrade requires an isolated loopback upgrade database.");
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrations = path.join(root, "prisma/migrations");
const cutoff = "20261004130000_add_direct_pos_roofing_sales";
const cacheRoot = path.join(root, "node_modules/.cache");
const temporary = path.join(cacheRoot, `direct-pos-upgrade-${randomUUID()}`);
const oldMigrations = path.join(temporary, "migrations");
const configFile = path.join(temporary, "prisma.config.ts");
const cli = path.join(root, "node_modules/prisma/build/index.js");
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60_000,
    env: { ...process.env, DATABASE_URL: connectionString, DIRECT_URL: connectionString, AUTH_TEST_DATABASE_URL: connectionString } });
  if (result.status !== 0) throw new Error(result.stderr || "Direct POS upgrade verification failed.");
  return result.stdout;
};
const client = new pg.Client({ connectionString });
await client.connect();
try {
  assert.equal((await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rowCount, 0, "Upgrade database must be empty.");
  run(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(oldMigrations, { recursive: true });
  for (const entry of await readdir(migrations, { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < cutoff) || entry.name === "migration_lock.toml") {
      await cp(path.join(migrations, entry.name), path.join(oldMigrations, entry.name), { recursive: true });
    }
  }
  await writeFile(configFile, `import { defineConfig } from "prisma/config";\nexport default defineConfig({schema: ${JSON.stringify(path.join(root, "prisma/schema.prisma"))}, migrations: {path: ${JSON.stringify(oldMigrations)}}, datasource: {url: process.env.DIRECT_POS_UPGRADE_DATABASE_URL}});\n`);
  run([cli, "migrate", "deploy", "--config", configFile]);
  for (const [id, category, unit, availability] of [
    ["roof", "ROOFING", "METER", "AVAILABLE"], ["accessory", "ACCESSORIES", "PIECE", "AVAILABLE"],
    ["custom", "ACCESSORIES", "METER", "AVAILABLE"], ["hardware", "HARDWARE", "BOX", "AVAILABLE"],
    ["archived", "ROOFING", "METER", "UNAVAILABLE"],
  ]) await client.query(`INSERT INTO public."Material" (id, name, category, "unitType", availability, "pricePerMeter", "updatedAt") VALUES ($1,$1,$2,$3,$4::"MaterialAvailability",350,NOW())`, [id, category, unit, availability]);
  await client.query(`INSERT INTO public."Quotation" (id,"clientName","totalAmount",status,"updatedAt") VALUES ('quoted','Legacy client',1000,'Converted to Sale',NOW())`);
  for (const [id, quotationId] of [["direct", null], ["quoted", "quoted"]]) {
    await client.query(`INSERT INTO public."Sale" (id,"invoiceNumber","customerName","totalAmount","amountPaid","paymentDueAt","quotationId","updatedAt") VALUES ($1,$1,'Legacy client',1000,250,'2026-09-01',$2,NOW())`, [id, quotationId]);
    await client.query(`INSERT INTO public."SaleItem" (id,"saleId","materialId",quantity,"priceSold",subtotal,"nameSnapshot","unitTypeSnapshot") VALUES ($1,$1,'hardware',2,500,1000,'Legacy item','BOX')`, [id]);
    await client.query(`INSERT INTO public."SalePayment" (id,"saleId","paymentNumber",sequence,"paymentMethod","amountApplied","amountTendered","changeDue","paidAt","updatedAt") VALUES ($1,$1,$1,1,'CASH',250,250,0,'2026-08-02',NOW())`, [id]);
  }
  const actorId = "33000000-0000-4000-8000-000000000001";
  await client.query(`INSERT INTO public."UserProfile" ("userId",role,"updatedAt") VALUES ($1,'ADMIN',NOW())`, [actorId]);
  await client.query(`INSERT INTO public."AccountChangeLog" (id,"actorId","targetUserId",action,"after") VALUES ('history',$1,$2,'PASSWORD_CHANGED','{"changed":true}')`, [actorId, actorId]);
  const snapshot = async () => Promise.all(["Material", "Sale", "SaleItem", "SalePayment", "Quotation", "AccountChangeLog"].map(async (table) => {
    const omit = table === "Material" ? ["canSellDirectly", "mouldingUsableLengthMm", "minimumSaleQuantity", "maximumSaleQuantity"] : table === "Sale" ? ["customerPhone", "paymentTermsSnapshot", "checkoutKey", "checkoutFingerprint"] : table === "SaleItem" ? ["fulfillmentModeSnapshot", "panelRequirementSnapshot", "commercialSourceSnapshot"] : table === "Quotation" ? ["clientPhone", "customerPresentedAt", "effectiveAcceptanceId", "revisionOfId", "supersededById"] : [];
    return (await client.query(`SELECT to_jsonb(record) ${omit.map((key) => `- '${key}'`).join(" ")} AS record FROM public."${table}" record ORDER BY id`)).rows;
  }));
  const before = await snapshot();
  run([cli, "migrate", "deploy"]);
  assert.deepEqual(await snapshot(), before, "Historical invoices, payments, due dates, catalog details and audit history must stay unchanged.");
  assert.equal((await client.query('SELECT id FROM public."Material" WHERE "mouldingUsableLengthMm" IS NOT NULL')).rowCount, 0);
  const eligibility = Object.fromEntries((await client.query('SELECT id,"canSellDirectly" FROM public."Material"')).rows.map((row) => [row.id, row.canSellDirectly]));
  assert.deepEqual(eligibility, { roof: true, accessory: true, custom: false, hardware: true, archived: true });
  assert.equal((await client.query('SELECT id FROM public."Sale" WHERE "customerPhone" IS NOT NULL OR "paymentTermsSnapshot" IS NOT NULL OR "checkoutKey" IS NOT NULL')).rowCount, 0);
  assert.equal((await client.query('SELECT id FROM public."SaleItem" WHERE "fulfillmentModeSnapshot" IS NOT NULL')).rowCount, 0);
  assert.equal((await client.query('SELECT id FROM public."Quotation" WHERE "clientPhone" IS NOT NULL')).rowCount, 0);
  const sql = run(["node_modules/tsx/dist/cli.mjs", "scripts/render-audit-contract.ts"]);
  assert.deepEqual((await client.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract, JSON.parse(sql.split("$audit_json$")[1]));
  assert.equal((await client.query('SELECT migration_name FROM public."_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL')).rowCount, 0);
  run([cli, "migrate", "status"]);
  process.stdout.write("Direct POS upgrade verified: historical totals, payments, due dates, sourcing and audits preserved; eligibility defaults and matching audit SQL applied.\n");
} finally {
  await client.end();
  if (path.dirname(path.resolve(temporary)) !== path.resolve(cacheRoot)) throw new Error("Unsafe direct POS scratch directory.");
  await rm(temporary, { recursive: true, force: true });
}
