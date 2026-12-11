import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { materialAuditEvent } from "./test-fixtures";

const connectionString = process.env.AUDIT_TEST_DATABASE_URL;
if (connectionString) {
  const target = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(target.hostname) ||
    !(target.pathname === "/roofing_audit_review" || /^\/roofing_audit_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && target.pathname === "/ci"))) {
    throw new Error("Audit runtime permission tests require an isolated local audit or CI database.");
  }
}
let client: pg.Client;
let eventId: string;
const functions = [
  ["prevent_account_change_log_mutation()", "trigger", "BEGIN RETURN NEW; END"],
  ["roofing_validate_account_audit_insert()", "trigger", "BEGIN RETURN NEW; END"],
  ["roofing_audit_contract()", "jsonb", "BEGIN RETURN '{}'::jsonb; END"],
  ["roofing_validate_audit_event(jsonb)", "void", "BEGIN RETURN; END"],
  ["roofing_validate_audit_value(jsonb,jsonb)", "void", "BEGIN RETURN; END"],
  ["roofing_validate_legacy_audit_snapshot(text,jsonb)", "void", "BEGIN RETURN; END"],
  ["roofing_append_audit_event(jsonb)", "TABLE(id text, inserted boolean)", "BEGIN RETURN; END"],
] as const;

const fingerprint = async () => (await client.query(`SELECT count(*)::int AS count,
  md5(coalesce(string_agg(to_jsonb(a)::text, '\n' ORDER BY id), '')) AS fingerprint
  FROM public."AccountChangeLog" a`)).rows[0];

async function denied(sql: string, parameters?: unknown[]) {
  const before = await fingerprint();
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
    await expect(client.query(sql, parameters)).rejects.toMatchObject({ code: "42501" });
  } finally { await client.query("ROLLBACK"); }
  expect(await fingerprint()).toEqual(before);
}

describe.runIf(Boolean(connectionString))("restricted application audit permissions", () => {
  beforeAll(async () => {
    client = new pg.Client({ connectionString });
    await client.connect();
    eventId = (await client.query("SELECT id FROM public.roofing_append_audit_event($1::jsonb)",
      [JSON.stringify(materialAuditEvent())])).rows[0].id;
  });
  afterAll(async () => { await client?.end(); });

  it("keeps the table and every protection/contract function under the privileged evidence owner", async () => {
    const rows = (await client.query(`SELECT pg_get_userbyid(c.relowner) AS owner FROM pg_class c
      WHERE c.oid IN ('public."AccountChangeLog"'::regclass,'public."ProviderTransactionReference"'::regclass)
      UNION ALL SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = ANY($1::regprocedure[])`,
      [functions.map(([signature]) => `public.${signature}`)])).rows;
    expect(rows).toHaveLength(functions.length + 2);
    expect(new Set(rows.map((row: { owner: string }) => row.owner)).size).toBe(1);
    expect(rows[0].owner).not.toBe("roofing_app");
  });

  it("allows the runtime to read and append validated events while denying table and column mutations", async () => {
    const before = await fingerprint();
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
      expect((await client.query('SELECT id FROM public."AccountChangeLog" WHERE id=$1', [eventId])).rowCount).toBe(1);
      expect((await client.query("SELECT inserted FROM public.roofing_append_audit_event($1::jsonb)",
        [JSON.stringify(materialAuditEvent())])).rows[0].inserted).toBe(true);
      expect((await client.query(`SELECT
        has_table_privilege(current_user, 'public."AccountChangeLog"','UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS mutate,
        has_any_column_privilege(current_user, 'public."AccountChangeLog"','UPDATE,REFERENCES') AS columns,
        has_parameter_privilege(current_user,'session_replication_role','SET') AS replication`)).rows[0])
        .toEqual({ mutate: false, columns: false, replication: false });
      await expect(client.query(`INSERT INTO public."AccountChangeLog" (id,"actorId",action,"eventVersion")
        VALUES ($1,'system:test','INVALID',1)`, [randomUUID()])).rejects.toMatchObject({ code: "23514" });
    } finally { await client.query("ROLLBACK"); }
    expect(await fingerprint()).toEqual(before);
  });

  it.each([
    'UPDATE public."AccountChangeLog" SET action = \'PASSWORD_RESET\' WHERE id = $1',
    'UPDATE public."AccountChangeLog" SET "before" = \'{}\'::jsonb WHERE id = $1',
    'DELETE FROM public."AccountChangeLog" WHERE id = $1',
  ])("rejects history mutation: %s", async (sql) => { await denied(sql, [eventId]); });

  it.each([
    'TRUNCATE public."AccountChangeLog"',
    'ALTER TABLE public."AccountChangeLog" DISABLE TRIGGER USER',
    'ALTER TABLE public."AccountChangeLog" DISABLE TRIGGER "AccountChangeLog_append_only"',
    'ALTER TABLE public."AccountChangeLog" DISABLE TRIGGER "AccountChangeLog_validate_event"',
    'ALTER TABLE public."AccountChangeLog" DISABLE ROW LEVEL SECURITY',
    'ALTER TABLE public."AccountChangeLog" OWNER TO roofing_app',
    'DROP TRIGGER "AccountChangeLog_append_only" ON public."AccountChangeLog"',
    'DROP TABLE public."AccountChangeLog" CASCADE',
    "SET LOCAL session_replication_role = replica",
    "SET LOCAL ROLE postgres",
    'CREATE TRIGGER runtime_bypass BEFORE INSERT ON public."AccountChangeLog" FOR EACH ROW EXECUTE FUNCTION public.prevent_account_change_log_mutation()',
  ])("denies bypass privileges: %s", async (sql) => { await denied(sql); });

  it.each(functions)("denies ownership of or changes to protection function %s", async (signature, result, body) => {
    await denied(`ALTER FUNCTION public.${signature} OWNER TO roofing_app`);
    await denied(`ALTER FUNCTION public.${signature} SET search_path = public`);
    // Grant schema CREATE only within this rolled-back probe. This proves that
    // function ownership, rather than a missing schema grant, prevents replacement.
    await client.query("BEGIN");
    try {
      await client.query("GRANT CREATE ON SCHEMA public TO roofing_app");
      await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
      await expect(client.query(`CREATE OR REPLACE FUNCTION public.${signature} RETURNS ${result}
        LANGUAGE plpgsql AS $body$ ${body} $body$`)).rejects.toMatchObject({ code: "42501" });
    } finally { await client.query("ROLLBACK"); }
  });

  it("cannot grant itself mutation privileges, even when PostgreSQL treats GRANT as a warning", async () => {
    const before = await fingerprint();
    await client.query("BEGIN");
    try {
      await client.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
      await client.query('GRANT UPDATE ON public."AccountChangeLog" TO roofing_app');
      expect((await client.query("SELECT has_table_privilege(current_user,'public.\"AccountChangeLog\"','UPDATE') AS allowed")).rows[0])
        .toEqual({ allowed: false });
      await expect(client.query('UPDATE public."AccountChangeLog" SET action=\'PASSWORD_RESET\' WHERE id=$1', [eventId]))
        .rejects.toMatchObject({ code: "42501" });
    } finally { await client.query("ROLLBACK"); }
    expect(await fingerprint()).toEqual(before);
  });

  it("fails atomically when runtime grants inherited from another role can still rewrite history", async () => {
    const sql = await readFile(new URL("../../prisma/migrations/20261003120000_remove_audit_runtime_ownership/migration.sql", import.meta.url), "utf8");
    const transactionBody = sql.slice(sql.indexOf("SET LOCAL"), sql.lastIndexOf("COMMIT;"));
    const before = await fingerprint();
    await client.query("BEGIN");
    try {
      await client.query("CREATE ROLE roofing_audit_inherited_mutator NOLOGIN");
      await client.query('GRANT UPDATE ON public."AccountChangeLog" TO roofing_audit_inherited_mutator');
      await client.query("GRANT roofing_audit_inherited_mutator TO roofing_app");
      await expect(client.query(transactionBody)).rejects.toThrow("Inherited runtime grants");
    } finally { await client.query("ROLLBACK"); }
    expect(await fingerprint()).toEqual(before);
  });
});
