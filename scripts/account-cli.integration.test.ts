import type { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountChangeLog } from "@/lib/generated/prisma/client";

const fixture = vi.hoisted(() => ({
  pool: null as Pool | null,
  listUsers: vi.fn(), createUser: vi.fn(), updateUser: vi.fn(), deleteUser: vi.fn(),
  rejectAudit: false,
  rejectJournal: "",
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: {
  listUsers: fixture.listUsers, createUser: fixture.createUser, updateUserById: fixture.updateUser, deleteUser: fixture.deleteUser,
} } }) }));
vi.mock("pg", () => ({ default: { Pool: class {
  // Owner-promotion retains its project guard. In this test ONLY, every command
  // connection is redirected to the separately validated loopback fixture.
  async query(sql: string, values?: unknown[]) {
    if (fixture.rejectJournal === "INTENT" && sql.includes('INSERT INTO public."ProviderOperation"') ||
        fixture.rejectJournal === "DISPATCH" && sql.includes("'DISPATCH_STARTED'") ||
        fixture.rejectJournal === "RESULT" && sql.includes('"reasonCode"')) throw new Error("private journal persistence failure");
    return fixture.pool!.query(sql, values);
  }
  async connect() {
    const client = await fixture.pool!.connect();
    return {
      query: (sql: string, values?: unknown[]) => {
        if (fixture.rejectAudit && sql.includes("roofing_append_audit_event")) throw new Error("secret simulated database failure");
        return client.query(sql, values);
      },
      release: () => client.release(),
    };
  }
  async end() { /* The suite owns the isolated pool. */ }
} } }));

const connectionString = process.env.AUDIT_CLI_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (url.hostname !== "127.0.0.1" ||
      !(/^\/roofing_audit_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci_audit_cli"))) {
    throw new Error("CLI audit tests require a separate isolated loopback database.");
  }
}
const ownerTargetId = "f0000000-0000-4000-8000-000000000001";
const bootstrapTargetId = "f0000000-0000-4000-8000-000000000002";
const originalArgv = process.argv;
const originalExitCode = process.exitCode;
let beforeIds: string[];
let beforeOperationIds: string[];

async function operations() {
  return (await fixture.pool!.query('SELECT * FROM public."ProviderOperation" WHERE NOT(id=ANY($1::uuid[])) ORDER BY "createdAt", id', [beforeOperationIds])).rows;
}

async function events() {
  // Automatic invalidation is covered by the Phase 6 database suite; retain
  // these command-specific canonical, snapshot, and rollback assertions.
  const result = await fixture.pool!.query<AccountChangeLog>('SELECT * FROM public."AccountChangeLog" WHERE NOT (id = ANY($1::text[])) AND action NOT IN (\'ACCOUNT_SESSIONS_INVALIDATED\', \'SESSION_REVOKED\') ORDER BY "createdAt", id', [beforeIds]);
  return result.rows;
}

// These commands never use the configured shared project: both HTTP and DB
// boundaries are replaced, with real SQL executed only on the fixture above.
describe.runIf(Boolean(connectionString))("account CLI audit compatibility on isolated PostgreSQL", () => {
  beforeAll(async () => {
    const { default: pg } = await vi.importActual<typeof import("pg")>("pg");
    fixture.pool = new pg.Pool({ connectionString });
  });
  beforeEach(async () => {
    vi.resetModules();
    vi.clearAllMocks();
    fixture.rejectAudit = false;
    fixture.rejectJournal = "";
    process.exitCode = undefined;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://portfolioexampleabcd.supabase.co");
    vi.stubEnv("SUPABASE_SECRET_KEY", "fake-test-secret");
    vi.stubEnv("DIRECT_URL", "postgresql://fixture.portfolioexampleabcd@aws-0-example.pooler.supabase.com/postgres");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await fixture.pool!.query('UPDATE "UserProfile" SET role = \'EMPLOYEE\' WHERE "userId" = ANY($1::uuid[])', [[ownerTargetId, bootstrapTargetId]]);
    for (const userId of [ownerTargetId, bootstrapTargetId]) {
      await fixture.pool!.query(`INSERT INTO "UserProfile" ("userId", "displayName", role, "isActive", "updatedAt")
        VALUES ($1, $2, 'ADMIN', true, NOW()) ON CONFLICT ("userId") DO UPDATE
        SET role = 'ADMIN', "isActive" = true, "displayName" = EXCLUDED."displayName", "updatedAt" = NOW()`, [userId, userId === ownerTargetId ? "Original Admin" : "Original Bootstrap"]);
      await fixture.pool!.query("INSERT INTO auth.users(id,email,encrypted_password) VALUES($1,$2,'synthetic-cli-storage') ON CONFLICT(id) DO NOTHING", [userId, "bootstrap@example.com"]);
    }
    fixture.listUsers.mockResolvedValue({ data: { users: [] }, error: null });
    fixture.createUser.mockResolvedValue({ data: { user: { id: randomUUID() } }, error: null });
    fixture.updateUser.mockImplementation(async (userId: string) => {
      // The actual provider transaction runs on another connection; the CLI
      // cannot hold UserProfile row locks across this boundary.
      const provider = await fixture.pool!.connect();
      try {
        await provider.query("BEGIN"); await provider.query("SET LOCAL statement_timeout='2s'");
        await provider.query("UPDATE auth.users SET encrypted_password=$1 WHERE id=$2", [randomUUID(), userId]);
        await provider.query("INSERT INTO auth.audit_log_entries(id,payload,created_at) VALUES($1,$2::json,NOW())", [randomUUID(), JSON.stringify({ action: "user_updated_password", actor_id: userId, log_type: "user" })]);
        await provider.query("COMMIT"); return { error: null };
      } catch { await provider.query("ROLLBACK"); return { error: { status: 503 } }; }
      finally { provider.release(); }
    });
    fixture.deleteUser.mockResolvedValue({ error: null });
    beforeIds = (await fixture.pool!.query('SELECT id FROM "AccountChangeLog"')).rows.map(({ id }) => id);
    beforeOperationIds = (await fixture.pool!.query('SELECT id FROM "ProviderOperation"')).rows.map(({ id }) => id);
  });
  afterEach(() => {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  afterAll(async () => { await fixture.pool?.end(); });

  async function bootstrap() {
    process.argv = [originalArgv[0], "scripts/bootstrap-admin.mjs", "bootstrap@example.com", "Secret-bootstrap1!"];
    const command = "./bootstrap-admin.mjs";
    await import(command);
  }
  async function promote(apply: boolean) {
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: ownerTargetId, email: "owner@example.test" }] }, error: null });
    process.argv = [originalArgv[0], "scripts/promote-owner.mjs", "--email=owner@example.test", "--project-ref=portfolioexampleabcd",
      apply ? "--apply" : "--dry-run"];
    const command = "./promote-owner.mjs";
    await import(command);
  }

  it("creates an Administrator with an explicit system actor through the SQL contract", async () => {
    await bootstrap();
    expect(process.exitCode).toBeUndefined();
    expect(await events()).toMatchObject([{ action: "ACCOUNT_CREATED", eventVersion: 1, source: "CLI", outcome: "SUCCESS", actorType: "SYSTEM", actorId: "system:bootstrap-admin", actorName: "System / Administrator bootstrap", actorRole: null, subjectRole: "ADMIN", details: { profile: { role: "ADMIN", displayName: null, isActive: true } } }]);
    expect(JSON.stringify(await events())).not.toContain("Secret-bootstrap1!");
  });

  it("promotes an Employee using the pre-change role/name and retains deactivation", async () => {
    await fixture.pool!.query('UPDATE "UserProfile" SET role = \'EMPLOYEE\', "isActive" = false WHERE "userId" = $1', [bootstrapTargetId]);
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    await bootstrap();
    expect(process.exitCode).toBeUndefined();
    const logs = await events();
    expect(logs).toHaveLength(2);
    expect(logs.find((row) => row.action === "ROLE_CHANGED")).toMatchObject({ source: "CLI", subjectName: "Original Bootstrap", subjectRole: "EMPLOYEE", details: { before: { role: "EMPLOYEE" }, after: { role: "ADMIN" } } });
    expect(logs.find((row) => row.action === "PASSWORD_CHANGED")).toMatchObject({ source: "SUPABASE", actorType: "SYSTEM", subjectRole: "EMPLOYEE", details: { changed: true } });
    expect(await operations()).toMatchObject([{ action: "PASSWORD_RESET", source: "CLI", actorName: "System / Administrator bootstrap", subjectRole: "EMPLOYEE" }]);
    expect((await fixture.pool!.query('SELECT role, "isActive" FROM "UserProfile" WHERE "userId" = $1', [bootstrapTargetId])).rows[0]).toEqual({ role: "ADMIN", isActive: false });
    expect(logs.find((row) => row.action === "PASSWORD_CHANGED")?.correlationId).toBeNull();
  });

  it("does not record a redundant role edit while provider password changes invalidate an existing Admin", async () => {
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    const before = (await fixture.pool!.query('SELECT "authVersion" FROM "UserProfile" WHERE "userId" = $1', [bootstrapTargetId])).rows[0];
    await bootstrap();
    expect((await events()).map(({ action }) => action)).toEqual(["PASSWORD_CHANGED"]);
    expect(await operations()).toMatchObject([{ action: "PASSWORD_RESET", source: "CLI", actorType: "SYSTEM" }]);
    expect((await fixture.pool!.query('SELECT role, "authVersion" FROM "UserProfile" WHERE "userId" = $1', [bootstrapTargetId])).rows[0]).toEqual({ role: "ADMIN", authVersion: before.authVersion + 1 });
  });

  it("rolls back creation if the SQL audit writer fails and deletes only the new provider fixture", async () => {
    fixture.rejectAudit = true;
    await bootstrap();
    expect(process.exitCode).toBe(1);
    const userId = (await fixture.createUser.mock.results[0].value).data.user.id;
    expect((await fixture.pool!.query('SELECT 1 FROM "UserProfile" WHERE "userId" = $1', [userId])).rowCount).toBe(0);
    expect(fixture.deleteUser).toHaveBeenCalledWith(userId);
    expect(await events()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("Administrator bootstrap failed. Check configuration and account eligibility.");
  });

  it("refuses to change the current Owner's password or role", async () => {
    await fixture.pool!.query('UPDATE "UserProfile" SET role = \'OWNER\' WHERE "userId" = $1', [bootstrapTargetId]);
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    await bootstrap();
    expect(process.exitCode).toBe(1);
    expect(fixture.updateUser).not.toHaveBeenCalled();
    expect(await events()).toEqual([]);
    expect(await operations()).toEqual([]);
  });

  it.each(["INTENT", "DISPATCH"])("does not send a CLI password request when %s journal persistence fails", async (fault) => {
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    fixture.rejectJournal = fault;
    await bootstrap();
    expect(process.exitCode).toBe(1); expect(fixture.updateUser).not.toHaveBeenCalled(); expect(await events()).toEqual([]);
    expect(await operations()).toHaveLength(fault === "INTENT" ? 0 : 1);
  });

  it("retains provider completion and truthful CLI failure when acknowledgment persistence fails", async () => {
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    fixture.rejectJournal = "RESULT";
    await bootstrap();
    expect(process.exitCode).toBe(1);
    expect(await events()).toMatchObject([{ action: "PASSWORD_CHANGED", source: "SUPABASE", actorType: "SYSTEM" }]);
    const [operation] = await operations();
    expect((await fixture.pool!.query('SELECT kind FROM public."ProviderOperationObservation" WHERE "operationId"=$1', [operation.id])).rows).toEqual([{ kind: "DISPATCH_STARTED" }]);
    expect(console.error).toHaveBeenCalledWith("Administrator setup failed after Supabase accepted the password update; the password may already be changed.");
  });

  it("journals CLI rejection without a completed password change or role promotion", async () => {
    await fixture.pool!.query('UPDATE "UserProfile" SET role=\'EMPLOYEE\' WHERE "userId"=$1', [bootstrapTargetId]);
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    fixture.updateUser.mockResolvedValue({ error: { code: "weak_password", status: 422, message: "private provider exception" } });
    await bootstrap();
    expect(process.exitCode).toBe(1); expect(await events()).toEqual([]);
    const [operation] = await operations();
    // Millisecond timestamps can tie; UUID order does not identify which
    // operation stage occurred first. Dispatch is the prerequisite stage.
    expect((await fixture.pool!.query('SELECT kind FROM public."ProviderOperationObservation" WHERE "operationId"=$1 ORDER BY "createdAt", CASE WHEN kind=\'DISPATCH_STARTED\' THEN 0 ELSE 1 END, id', [operation.id])).rows).toEqual([{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_REJECTED" }]);
    expect((await fixture.pool!.query('SELECT role FROM "UserProfile" WHERE "userId"=$1', [bootstrapTargetId])).rows[0].role).toBe("EMPLOYEE");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private provider exception");
  });

  it("keeps CLI provider timeouts uncertain without retrying or inferring a canonical change", async () => {
    const helperPath = "./provider-operations.mjs";
    const { runCliProviderOperation } = await import(helperPath);
    const invoke = vi.fn((signal: AbortSignal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("private provider timeout")), { once: true });
    }));
    const result = await runCliProviderOperation(fixture.pool, { type: "SYSTEM", id: "system:bootstrap-admin", name: "System / Administrator bootstrap", role: null },
      { userId: bootstrapTargetId, displayName: "Original Bootstrap", role: "ADMIN" }, invoke, 10);
    expect(result).toMatchObject({ providerOutcome: "OUTCOME_UNKNOWN", journalRecorded: true });
    expect(console.error).toHaveBeenCalledWith("[audit] Provider operation outcome is unknown; inspect the operation journal.");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private provider timeout");
    expect(invoke).toHaveBeenCalledOnce(); expect(await events()).toEqual([]);
    expect((await fixture.pool!.query('SELECT kind, "reasonCode" FROM public."ProviderOperationObservation" WHERE "operationId"=$1 AND kind<>\'DISPATCH_STARTED\'', [result.operationId])).rows).toEqual([{ kind: "OUTCOME_UNKNOWN", reasonCode: "TIMEOUT" }]);
  });

  it("keeps the governance mutex during HTTP while releasing profile row locks for provider capture", async () => {
    fixture.listUsers.mockResolvedValue({ data: { users: [{ id: bootstrapTargetId, email: "bootstrap@example.com" }] }, error: null });
    const providerUpdate = fixture.updateUser.getMockImplementation()!;
    fixture.updateUser.mockImplementationOnce(async (id: string) => {
      const other = await fixture.pool!.connect();
      try {
        await other.query("BEGIN");
        expect((await other.query("SELECT pg_try_advisory_xact_lock($1, $2) AS locked", [1431520338, 1])).rows[0].locked).toBe(false);
        expect((await other.query('SELECT "userId" FROM "UserProfile" WHERE "userId"=$1 FOR UPDATE NOWAIT', [id])).rowCount).toBe(1);
        await other.query("ROLLBACK");
      } finally { other.release(); }
      return providerUpdate(id);
    });
    await bootstrap(); expect(process.exitCode).toBeUndefined();
    const other = await fixture.pool!.connect();
    try {
      await other.query("BEGIN");
      expect((await other.query("SELECT pg_try_advisory_xact_lock($1, $2) AS locked", [1431520338, 1])).rows[0].locked).toBe(true);
      await other.query("ROLLBACK");
    } finally { other.release(); }
  });

  it("refuses to promote when the database project differs from the Auth project", async () => {
    vi.stubEnv("DIRECT_URL", "postgresql://fixture.otherprojectexamplea@aws-0-example.pooler.supabase.com/postgres");
    const exit = vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("CLI exit"); });

    await expect(promote(true)).rejects.toThrow("CLI exit");

    expect(exit).toHaveBeenCalledWith(1);
    expect(fixture.listUsers).not.toHaveBeenCalled();
    expect(await events()).toEqual([]);
  });

  it("preserves dry-run owner promotion with no mutation or event", async () => {
    await promote(false);
    expect(process.exitCode).toBeUndefined();
    expect(await events()).toEqual([]);
    expect((await fixture.pool!.query('SELECT role FROM "UserProfile" WHERE "userId" = $1', [ownerTargetId])).rows[0].role).toBe("ADMIN");
  });

  it("audits owner promotion with a system actor and pre-change Admin snapshot", async () => {
    await promote(true);
    expect(process.exitCode).toBeUndefined();
    const logs = await events();
    expect(logs).toMatchObject([{ action: "OWNER_PROMOTED", actorType: "SYSTEM", actorId: "system:promote-owner", actorName: "System / Owner promotion", actorRole: null, source: "CLI", subjectRole: "ADMIN", subjectName: "Original Admin", details: { before: { role: "ADMIN" }, after: { role: "OWNER" } } }]);
    vi.resetModules();
    await promote(true);
    expect(await events()).toEqual(logs);
  });

  it("rolls back owner promotion if its event cannot be recorded", async () => {
    fixture.rejectAudit = true;
    await promote(true);
    expect(process.exitCode).toBe(1);
    expect((await fixture.pool!.query('SELECT role FROM "UserProfile" WHERE "userId" = $1', [ownerTargetId])).rows[0].role).toBe("ADMIN");
    expect(await events()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("Owner promotion failed. Check configuration and account eligibility.");
  });

  it("reports provider cleanup failure with a fixed diagnostic after rollback", async () => {
    fixture.rejectAudit = true;
    fixture.deleteUser.mockRejectedValue(new Error("secret provider response"));
    await bootstrap();
    expect(process.exitCode).toBe(1);
    expect(await events()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith("Incomplete authentication account could not be removed. Contact your system administrator before retrying.");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret provider response");
  });
});
