import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";

// This test deploys real Prisma migrations on a separate, EMPTY local database.
// It neither resets databases nor edits _prisma_migrations.
const connectionString = process.env.AUDIT_UPGRADE_DATABASE_URL;
if (!connectionString) throw new Error("AUDIT_UPGRADE_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
    !(target.pathname === "/roofing_audit_upgrade_review" || /^\/roofing_audit_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci_audit_upgrade"))) {
  throw new Error("Audit upgrade verification requires an isolated local upgrade database.");
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrations = path.join(root, "prisma", "migrations");
const foundation = "20261002090000_add_audit_foundation";
const cacheRoot = path.join(root, "node_modules", ".cache");
const temporary = path.join(cacheRoot, `audit-upgrade-${randomUUID()}`);
const oldMigrations = path.join(temporary, "migrations");
const configFile = path.join(temporary, "prisma.config.ts");
const client = new pg.Client({ connectionString });

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root, env: { ...process.env, DATABASE_URL: connectionString, DIRECT_URL: connectionString, AUTH_TEST_DATABASE_URL: connectionString },
    encoding: "utf8", timeout: 60_000,
  });
  if (result.status !== 0) throw new Error(`Audit upgrade subprocess failed: ${result.stderr || result.error?.message || "no diagnostics"}`);
}

await client.connect();
try {
  const tables = await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
  assert.equal(tables.rowCount, 0, "The upgrade database must be empty; no reset is performed.");
  runNode(["scripts/setup-auth-test-database.mjs"]);
  await mkdir(oldMigrations, { recursive: true });
  for (const entry of await readdir(migrations, { withFileTypes: true })) {
    if ((entry.isDirectory() && entry.name < foundation) || entry.name === "migration_lock.toml") {
      await cp(path.join(migrations, entry.name), path.join(oldMigrations, entry.name), { recursive: true });
    }
  }
  await writeFile(configFile, `import { defineConfig } from "prisma/config";\nexport default defineConfig({schema: ${JSON.stringify(path.join(root, "prisma/schema.prisma"))}, migrations: {path: ${JSON.stringify(oldMigrations)}}, datasource: {url: process.env.AUDIT_UPGRADE_DATABASE_URL}});\n`);
  const prismaCli = path.join(root, "node_modules/prisma/build/index.js");
  runNode([prismaCli, "migrate", "deploy", "--config", configFile]);

  const actorId = "30000000-0000-4000-8000-000000000001";
  const targetId = "30000000-0000-4000-8000-000000000002";
  await client.query(`INSERT INTO public."UserProfile" ("userId", "displayName", "role", "updatedAt") VALUES ($1, 'Historical Owner', 'OWNER', NOW()), ($2, 'Historical Admin', 'ADMIN', NOW())`, [actorId, targetId]);
  const legacyActions = ["ACCOUNT_CREATED", "ROLE_CHANGED", "OWNER_TRANSFERRED_IN", "OWNER_TRANSFERRED_OUT", "PASSWORD_CHANGED", "PASSWORD_RESET", "EMAIL_CHANGE_REQUESTED", "ACCOUNT_DEACTIVATED", "OWNER_PROMOTED"];
  for (const [index, action] of legacyActions.entries()) {
    await client.query(`INSERT INTO public."AccountChangeLog" ("id", "actorId", "targetUserId", "action", "before", "after", "createdAt") VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, '2026-09-01 01:02:03.456')`,
      [`legacy-upgrade-${index}`, action === "OWNER_PROMOTED" ? "system:promote-owner" : actorId, targetId, action, JSON.stringify({ role: "ADMIN" }), JSON.stringify({ role: "OWNER", isActive: true })]);
  }
  const originalColumns = `"id", "actorId", "targetUserId", "action", "before", "after", "createdAt"`;
  const snapshot = () => client.query(`SELECT to_jsonb(a) AS record FROM (SELECT ${originalColumns} FROM public."AccountChangeLog" ORDER BY "id") a`);
  const before = (await snapshot()).rows;

  // Match existing hosted targets: earlier public tables and the Auth definer
  // were installed by the application role, while new capture objects must be
  // installed by a separate privileged migration role. This fixture is guarded
  // above to an empty loopback-only database.
  await client.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_app') THEN
      CREATE ROLE roofing_app NOLOGIN BYPASSRLS;
    END IF;
  END $$;
  GRANT USAGE, CREATE ON SCHEMA public TO roofing_app;
  ALTER TABLE public."UserProfile" OWNER TO roofing_app;
  ALTER TABLE public."LoginSession" OWNER TO roofing_app;
  ALTER TABLE public."AccountChangeLog" OWNER TO roofing_app;
  ALTER FUNCTION public.prevent_account_change_log_mutation() OWNER TO roofing_app;
  GRANT UPDATE ("action") ON public."AccountChangeLog" TO roofing_app;
  ALTER FUNCTION public.roofing_invalidate_auth_user_sessions() OWNER TO roofing_app;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER ON TABLES TO roofing_app;`);
  runNode([prismaCli, "migrate", "deploy"]);
  assert.deepEqual((await snapshot()).rows, before, "Legacy records must remain byte-for-byte equivalent as JSONB.");
  const upgraded = await client.query(`SELECT "eventVersion", "actorName", "actorRole", "subjectName", "subjectRole", "category", "outcome", "details" FROM public."AccountChangeLog"`);
  for (const row of upgraded.rows) assert.deepEqual(row, { eventVersion: 0, actorName: null, actorRole: null, subjectName: null, subjectRole: null, category: null, outcome: null, details: null });
  assert.equal(upgraded.rowCount, legacyActions.length);

  // The exact legacy SQL contract remains usable after the upgrade.
  await client.query(`INSERT INTO public."AccountChangeLog" ("id", "actorId", "targetUserId", "action", "after") VALUES ('legacy-after-upgrade', $1, $2, 'PASSWORD_RESET', '{"changed":true}')`, [actorId, targetId]);
  await client.query("BEGIN");
  await assert.rejects(client.query(`DELETE FROM public."UserProfile" WHERE "userId" = $1`, [targetId]), /foreign key/);
  await client.query("ROLLBACK");
  const failures = await client.query(`SELECT migration_name FROM public."_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`);
  assert.equal(failures.rowCount, 0);

  const [ownership] = (await client.query(`SELECT
    pg_get_userbyid(p.proowner) AS function_owner,
    pg_get_userbyid(c.relowner) AS evidence_owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN pg_class c WHERE n.nspname = 'public'
      AND p.proname = 'roofing_invalidate_auth_user_sessions'
      AND c.oid = 'public."ProviderTransactionReference"'::regclass`)).rows;
  assert.equal(ownership.function_owner, ownership.evidence_owner);
  assert.notEqual(ownership.evidence_owner, "roofing_app");

  // Exercise the real application SQL writer/journal grants, not just ACL
  // metadata. Everything written as the runtime role rolls back after checks.
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
    assert.equal((await client.query(`SELECT id FROM public."AccountChangeLog"`)).rowCount, legacyActions.length + 1);
    const event = { action: "MATERIAL_CREATED", outcome: "SUCCESS", source: "APP",
      actor: { type: "USER", id: actorId, name: "Historical Owner", role: "OWNER" },
      target: { type: "MATERIAL", id: "runtime-upgrade-material", reference: "RUNTIME-UPGRADE", name: "Fixture material" },
      details: { after: { name: "Fixture material", sku: "RUNTIME-UPGRADE", stockQuantity: 1, pricePerMeter: 10,
        unitType: "METER", fulfillmentMode: "STOCKED", availability: "AVAILABLE" } } };
    assert.equal((await client.query(`SELECT inserted FROM public.roofing_append_audit_event($1::jsonb)`, [JSON.stringify(event)])).rows[0].inserted, true);
    const operationId = randomUUID();
    await client.query(`INSERT INTO public."ProviderOperation"
      (id, action, "actorType", "actorId", "actorName", "actorRole", "subjectId", "subjectName", "subjectRole", source, context)
      VALUES ($1, 'PASSWORD_CHANGE', 'USER', $2::text, 'Historical Owner', 'OWNER', $2::uuid, 'Historical Owner', 'OWNER', 'APP', '{}')`, [operationId, actorId]);
    await client.query(`INSERT INTO public."ProviderOperationObservation" (id, "operationId", kind)
      VALUES ($1, $2, 'DISPATCH_STARTED')`, [randomUUID(), operationId]);
    assert.equal((await client.query(`SELECT id FROM public."ProviderOperation" WHERE id = $1`, [operationId])).rowCount, 1);
    assert.equal((await client.query(`SELECT id FROM public."ProviderOperationObservation" WHERE "operationId" = $1`, [operationId])).rowCount, 1);
    const [permissions] = (await client.query(`SELECT
      has_table_privilege(current_user, (SELECT c.oid FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'auth' AND c.relname = 'audit_log_entries'), 'SELECT') AS raw_auth,
      has_table_privilege(current_user, 'public."ProviderTransactionReference"', 'SELECT') AS references,
      has_table_privilege(current_user, 'public."ProviderCapturedEvent"', 'SELECT') AS evidence,
      has_table_privilege(current_user, 'public."ProviderTransactionReference"', 'INSERT') AS reference_insert,
      has_table_privilege(current_user, 'public."ProviderCapturedEvent"', 'INSERT') AS evidence_insert,
      has_table_privilege(current_user, 'public."ProviderOperation"', 'UPDATE') AS journal_update,
      has_table_privilege(current_user, 'public."ProviderOperationObservation"', 'DELETE') AS observation_delete,
      has_function_privilege(current_user, 'public.roofing_invalidate_auth_user_sessions()', 'EXECUTE') AS provider_definer,
      has_function_privilege(current_user, 'public.roofing_replay_auth_audit_entries(uuid[])', 'EXECUTE') AS replay`)).rows;
    assert.deepEqual(permissions, { raw_auth: false, references: false, evidence: false,
      reference_insert: false, evidence_insert: false, journal_update: false, observation_delete: false,
      provider_definer: false, replay: false });
  } finally { await client.query("ROLLBACK"); }

  // Regression for the ownership bypass, against the actual preserved legacy
  // row. All attempts run as the runtime session identity and roll back.
  for (const statement of [
    'ALTER TABLE public."AccountChangeLog" DISABLE TRIGGER USER',
    'ALTER TABLE public."AccountChangeLog" DISABLE ROW LEVEL SECURITY',
    'DROP TRIGGER "AccountChangeLog_append_only" ON public."AccountChangeLog"',
    'ALTER FUNCTION public.prevent_account_change_log_mutation() OWNER TO roofing_app',
    `CREATE OR REPLACE FUNCTION public.prevent_account_change_log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`,
    `UPDATE public."AccountChangeLog" SET action = 'PASSWORD_RESET' WHERE id = 'legacy-upgrade-0'`,
    `DELETE FROM public."AccountChangeLog" WHERE id = 'legacy-upgrade-0'`,
    'TRUNCATE public."AccountChangeLog"',
    'SET LOCAL session_replication_role = replica',
    'SET LOCAL ROLE postgres',
  ]) {
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
      await assert.rejects(client.query(statement), { code: "42501" });
    } finally { await client.query("ROLLBACK"); }
  }
  assert.deepEqual((await snapshot()).rows.filter(row => row.record.id !== 'legacy-after-upgrade'), before);

  // A preserved old function owner would break this provider write even when
  // all migrations report complete. Verify capture and invalidation together.
  await client.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'before@upgrade.invalid')`, [actorId]);
  const versionBefore = (await client.query(`SELECT "authVersion" FROM public."UserProfile" WHERE "userId" = $1`, [actorId])).rows[0].authVersion;
  await client.query(`UPDATE auth.users SET email = 'after@upgrade.invalid' WHERE id = $1`, [actorId]);
  const versionAfter = (await client.query(`SELECT "authVersion" FROM public."UserProfile" WHERE "userId" = $1`, [actorId])).rows[0].authVersion;
  assert.equal(versionAfter, versionBefore + 1);
  assert.equal((await client.query(`SELECT id FROM public."AccountChangeLog" WHERE action = 'EMAIL_CHANGED' AND "subjectId" = $1`, [actorId])).rowCount, 1);
  // Read the migration as part of verification; historical triggers are retained.
  const sql = await readFile(path.join(migrations, foundation, "migration.sql"), "utf8");
  assert.ok(!/DROP\s+(TABLE|TRIGGER)|DISABLE\s+TRIGGER|DELETE\s+FROM|UPDATE\s+"AccountChangeLog"/i.test(sql));
  process.stdout.write(`Audit upgrade verified: ${legacyActions.length} existing records preserved, legacy SQL inserts and account FK retained; runtime trigger/function/role bypass and UPDATE/DELETE/TRUNCATE denied; application-role reads/writes, journal grants, provider ownership/capture, and raw-evidence isolation passed.\n`);
} finally {
  await client.end();
  // Resolve and check the exact generated scratch directory before removing it.
  if (path.dirname(path.resolve(temporary)) !== path.resolve(cacheRoot)) throw new Error("Unsafe audit scratch directory.");
  await rm(temporary, { recursive: true, force: true });
}
