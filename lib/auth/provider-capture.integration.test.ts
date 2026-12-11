import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma, type UserRole } from "@/lib/generated/prisma/client";
import { auditSqlContract } from "@/lib/audit/sql-contract";
import { providerSourceKey } from "./provider-operation-contract";
import { manilaToday } from "@/lib/analytics-dates";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.PROVIDER_CAPTURE_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const target = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
    !(/^\/roofing_capture_review_[a-f0-9]{8}$/.test(target.pathname) || (process.env.CI === "true" && target.pathname === "/ci"))) {
    throw new Error("Provider capture tests require an isolated local capture or CI database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 1 })) }) };
});

import { prisma } from "@/lib/prisma";
import { getAuditLog, listAuditLogs } from "@/lib/audit/service";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { auditActorFromProfile, auditSubjectFromProfile } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import { getProviderOperation, runProviderOperation } from "./provider-operations";

const secret = "never-copy-password-otp-cookie-hash-token";
const precise = "user_updated_password";
const recovery = "user_recovery_requested";
let ownerId: string;
let adminId: string;
let pool: pg.Pool;
type Database = Prisma.TransactionClient;
const events = (userId: string, action?: string) => prisma.accountChangeLog.findMany({
  where: { subjectId: userId, ...(action ? { action } : {}) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
});
const nativePayload = (userId: string, action = precise) => ({
  action, log_type: "user", actor_id: userId, actor_name: secret, actor_username: secret,
  role: "OWNER", user_metadata: { role: "OWNER", password: secret },
  traits: { operationId: randomUUID(), password: secret },
});

async function native(db: Database, userId: string, action = precise, id = randomUUID(), payload: unknown = nativePayload(userId, action)) {
  await db.$executeRaw`INSERT INTO auth.audit_log_entries (id, payload, created_at, ip_address)
    VALUES (${id}::uuid, ${JSON.stringify(payload)}::json, statement_timestamp(), ${secret})`;
  return id;
}
async function account(role: UserRole = "EMPLOYEE") {
  const userId = randomUUID();
  const profile = await prisma.userProfile.create({ data: { userId, displayName: `Capture ${userId}`, role } });
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE roofing_capture_provider");
    await tx.$executeRaw`INSERT INTO auth.users (id, email, encrypted_password, raw_user_meta_data)
      VALUES (${userId}::uuid, 'old@example.invalid', ${secret}, '{"role":"OWNER"}'::jsonb)`;
  });
  return profile;
}
async function session(userId: string, purpose: "LOGIN" | "RECOVERY" = "LOGIN", verified = true) {
  const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId } });
  return prisma.loginSession.create({ data: {
    userId, authVersion: profile.authVersion, role: profile.role, email: "old@example.invalid",
    supabaseSessionId: randomUUID(), tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "0"),
    purpose, verifiedAt: verified ? new Date() : null, expiresAt: new Date(Date.now() + 60_000),
  } });
}
async function replay(ids: string[], source: "AUTH_AUDIT_ENTRY" | "AUTH_USER_CHANGE" = "AUTH_AUDIT_ENTRY") {
  const idArray = Prisma.sql`ARRAY[${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}]::uuid[]`;
  return source === "AUTH_AUDIT_ENTRY"
    ? prisma.$queryRaw<{ sourceId: string; status: string }[]>(Prisma.sql`SELECT * FROM public.roofing_replay_auth_audit_entries(${idArray})`)
    : prisma.$queryRaw<{ sourceId: string; status: string }[]>(Prisma.sql`SELECT * FROM public.roofing_replay_auth_user_changes(${idArray})`);
}
async function missNative(userId: string, action = precise) {
  const id = randomUUID();
  // Only this guarded, disposable test database may disable its fixture trigger.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("ALTER TABLE auth.audit_log_entries DISABLE TRIGGER roofing_auth_audit_projection");
    await tx.$executeRaw`INSERT INTO auth.audit_log_entries (id, payload, created_at)
      VALUES (${id}::uuid, ${JSON.stringify(nativePayload(userId, action))}::json, '2026-09-01 01:02:03.456+00')`;
    await tx.$executeRawUnsafe("ALTER TABLE auth.audit_log_entries ENABLE TRIGGER roofing_auth_audit_projection");
  });
  return id;
}
async function fault(tx: Database, action: string) {
  await tx.$queryRaw`SELECT set_config('roofing.capture_test_fault', ${action}, true)`;
}
const query = (userId: string, action?: string) => parseAuditLogQuery(new URLSearchParams({
  category: "SECURITY", from: manilaToday(), to: manilaToday(), q: userId, ...(action ? { action } : {}),
}));

describe.runIf(Boolean(process.env.PROVIDER_CAPTURE_TEST_DATABASE_URL))("authoritative provider capture on isolated PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.PROVIDER_CAPTURE_TEST_DATABASE_URL, max: 4 });
    ownerId = (await prisma.userProfile.findFirst({ where: { role: "OWNER", isActive: true } }))?.userId ??
      (await prisma.userProfile.create({ data: { userId: randomUUID(), displayName: "Capture Owner", role: "OWNER" } })).userId;
    adminId = (await prisma.userProfile.create({ data: { userId: randomUUID(), displayName: "Capture Admin", role: "ADMIN" } })).userId;
    await prisma.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_capture_runtime') THEN CREATE ROLE roofing_capture_runtime NOLOGIN BYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_capture_provider') THEN CREATE ROLE roofing_capture_provider NOLOGIN; END IF;
    END $$`);
    await prisma.$executeRawUnsafe('GRANT USAGE ON SCHEMA auth, public TO roofing_capture_runtime, roofing_capture_provider');
    await prisma.$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON auth.users, auth.audit_log_entries TO roofing_capture_provider');
    await prisma.$executeRawUnsafe('GRANT SELECT, UPDATE ON public."UserProfile", public."LoginSession" TO roofing_capture_runtime');
    await prisma.$executeRawUnsafe(`CREATE FUNCTION public.roofing_capture_test_fault() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action = current_setting('roofing.capture_test_fault', true) THEN RAISE EXCEPTION 'Simulated audit persistence failure.'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe('CREATE TRIGGER capture_test_fault BEFORE INSERT ON public."AccountChangeLog" FOR EACH ROW EXECUTE FUNCTION public.roofing_capture_test_fault()');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS capture_test_fault ON public."AccountChangeLog"');
    await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS public.roofing_capture_test_fault()');
    await prisma.$disconnect();
    await pool.end();
  });

  it("installs the exact expanded SQL contract and enabled provider/deferred triggers", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_audit_contract() AS contract`;
    expect(row.contract).toEqual(auditSqlContract());
    const triggers = await prisma.$queryRaw<{ tgname: string; tgenabled: string; tgdeferrable: boolean; tginitdeferred: boolean }[]>`
      SELECT tgname, tgenabled::text, tgdeferrable, tginitdeferred FROM pg_trigger WHERE
      tgname IN ('roofing_auth_audit_projection', 'roofing_auth_user_invalidation', 'ProviderCapturedEvent_credential_fallback')`;
    expect(triggers).toHaveLength(3);
    expect(triggers.every((item) => item.tgenabled === "O")).toBe(true);
    expect(triggers.find((item) => item.tgname === "ProviderCapturedEvent_credential_fallback")).toMatchObject({ tgdeferrable: true, tginitdeferred: true });
  });

  it.each([[precise, "PASSWORD_CHANGED"], [recovery, "RECOVERY_REQUESTED"]])("projects %s synchronously with only trusted application snapshots", async (action, projected) => {
    const profile = await account();
    let sourceId = "";
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL ROLE roofing_capture_provider");
      sourceId = await native(tx, profile.userId, action);
    });
    const [event] = await events(profile.userId, projected);
    expect(event).toMatchObject({ actorId: "system:supabase", actorName: "System / Supabase", actorType: "SYSTEM", actorRole: null,
      source: "SUPABASE", outcome: "SUCCESS", subjectRole: "EMPLOYEE", subjectName: profile.displayName, targetUserId: null,
      eventKey: providerSourceKey("AUTH_AUDIT_ENTRY", sourceId), correlationId: null });
    expect(JSON.stringify(event)).not.toContain(secret);
    expect(event.details).toMatchObject({ provider: { sourceId, recordedAt: expect.stringMatching(/Z$/) } });
    expect(await replay([sourceId])).toEqual([{ sourceId, status: "ALREADY_PROJECTED" }]);
    expect(await events(profile.userId, projected)).toHaveLength(1);
  });

  it("writes the native canonical event before the inserting statement returns, and rolls it back with its provider transaction", async () => {
    const profile = await account();
    await expect(prisma.$transaction(async (tx) => {
      const id = await native(tx, profile.userId);
      expect(await tx.accountChangeLog.count({ where: { eventKey: providerSourceKey("AUTH_AUDIT_ENTRY", id) } })).toBe(1);
      throw new Error("Interrupted provider transaction");
    })).rejects.toThrow("Interrupted");
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(0);
  });

  it.each(["login", "token_refreshed", "token_revoked", "logout", "user_modified", "user_signedup"])("does not import native %s as an application login or change", async (action) => {
    const profile = await account();
    const count = (await events(profile.userId)).length;
    const id = await prisma.$transaction((tx) => native(tx, profile.userId, action));
    expect(await events(profile.userId)).toHaveLength(count);
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
    expect(await replay([id])).toEqual([{ sourceId: id, status: "IGNORED" }]);
    expect(await events(profile.userId, "LOGIN_COMPLETED")).toHaveLength(0);
  });

  it.each([null, "bad-uuid", { role: "OWNER" }])("rejects a malformed selected account reference (%j) without retaining raw data", async (actorId) => {
    const profile = await account();
    const id = randomUUID();
    await expect(prisma.$transaction((tx) => native(tx, profile.userId, precise, id, { ...nativePayload(profile.userId), actor_id: actorId }))).rejects.toThrow("Invalid selected provider");
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
    expect((await pool.query('SELECT 1 FROM auth.audit_log_entries WHERE id = $1', [id])).rowCount).toBe(0);
  });

  it("keeps unknown profile classification unknown and ignores provider role/metadata", async () => {
    const id = randomUUID();
    await prisma.$transaction((tx) => native(tx, id));
    const [event] = await events(id, "PASSWORD_CHANGED");
    expect(event).toMatchObject({ subjectName: null, subjectRole: null, actorRole: null, targetName: null });
    expect(await getAuditLog(prisma, adminId, event.id)).toBeNull();
    expect(await getAuditLog(prisma, ownerId, event.id)).not.toBeNull();
  });

  it.each([false, true])("defers fallback and suppresses it for a precise same-account event in the same transaction (native first: %s)", async (nativeFirst) => {
    const profile = await account();
    await session(profile.userId);
    await prisma.$transaction(async (tx) => {
      if (nativeFirst) await native(tx, profile.userId);
      await tx.$executeRaw`UPDATE auth.users SET encrypted_password = 'changed-secret-hash' WHERE id = ${profile.userId}::uuid`;
      expect(await tx.accountChangeLog.count({ where: { subjectId: profile.userId, action: "CREDENTIAL_STORAGE_CHANGED" } })).toBe(0);
      if (!nativeFirst) await native(tx, profile.userId);
    });
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(1);
    expect(await events(profile.userId, "CREDENTIAL_STORAGE_CHANGED")).toHaveLength(0);
    const captured = await prisma.providerCapturedEvent.findMany();
    const pending = captured.find((item) => (item.event as { action: string; subject: { id: string } }).action === "CREDENTIAL_STORAGE_CHANGED" &&
      (item.event as { subject: { id: string } }).subject.id === profile.userId)!;
    const reference = await prisma.providerTransactionReference.findUniqueOrThrow({ where: { id: pending.referenceId } });
    expect(await replay([reference.sourceId], "AUTH_USER_CHANGE")).toEqual([{ sourceId: reference.sourceId, status: "SUPPRESSED" }]);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).authVersion).toBe(1);
  });

  it("emits fallback for storage rotation without storing either hash or claiming a password update", async () => {
    const profile = await account();
    await prisma.$executeRaw`UPDATE auth.users SET encrypted_password = 'rotated-hash-secret' WHERE id = ${profile.userId}::uuid`;
    const [event] = await events(profile.userId, "CREDENTIAL_STORAGE_CHANGED");
    expect(event).toMatchObject({ actorName: "System / Supabase", details: { changed: true } });
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(0);
    const serialized = JSON.stringify(await prisma.providerCapturedEvent.findMany());
    expect(serialized).not.toContain("rotated-hash-secret");
    expect(serialized).not.toContain(secret);
  });

  it("never suppresses a fallback using another account, a nearby transaction, or administrative replay", async () => {
    const first = await account();
    const second = await account();
    await prisma.$transaction(async (tx) => {
      await native(tx, first.userId);
      await tx.$executeRaw`UPDATE auth.users SET encrypted_password = 'rotated' WHERE id = ${second.userId}::uuid`;
    });
    expect(await events(second.userId, "CREDENTIAL_STORAGE_CHANGED")).toHaveLength(1);
    await prisma.$executeRaw`UPDATE auth.users SET encrypted_password = 'rotated-again' WHERE id = ${first.userId}::uuid`;
    expect(await events(first.userId, "CREDENTIAL_STORAGE_CHANGED")).toHaveLength(1);
    const missed = await missNative(second.userId);
    await replay([missed]);
    expect(await events(second.userId, "CREDENTIAL_STORAGE_CHANGED")).toHaveLength(1);
  });

  it("does not use the replay capture transaction as the original provider transaction", async () => {
    const profile = await account();
    const missed = await missNative(profile.userId);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE auth.users SET encrypted_password = 'storage-rotation' WHERE id = ${profile.userId}::uuid`;
      await tx.$queryRaw`SELECT * FROM public.roofing_replay_auth_audit_entries(ARRAY[${missed}::uuid])`;
    });
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(1);
    expect(await events(profile.userId, "CREDENTIAL_STORAGE_CHANGED")).toHaveLength(1);
    const reference = await prisma.providerTransactionReference.findFirstOrThrow({ where: { sourceId: missed } });
    expect(reference.providerTransactionId).toBeNull();
  });

  it("deduplicates a native UUID without collapsing distinct recovery requests", async () => {
    const profile = await account();
    const id = await prisma.$transaction((tx) => native(tx, profile.userId, recovery));
    await prisma.$executeRaw`INSERT INTO auth.audit_log_entries (id) VALUES (${id}::uuid) ON CONFLICT DO NOTHING`;
    await prisma.$transaction((tx) => native(tx, profile.userId, recovery));
    expect(await replay([id, id])).toEqual([{ sourceId: id, status: "ALREADY_PROJECTED" }]);
    expect(await events(profile.userId, "RECOVERY_REQUESTED")).toHaveLength(2);
  });

  it("records completed email transitions, excluding requests and partial confirmations", async () => {
    const profile = await account();
    await session(profile.userId);
    await prisma.$executeRaw`UPDATE auth.users SET email_change = 'pending@example.invalid', email_change_confirm_status = 1 WHERE id = ${profile.userId}::uuid`;
    expect(await events(profile.userId, "EMAIL_CHANGED")).toHaveLength(0);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(1);
    await prisma.$executeRaw`UPDATE auth.users SET email = 'completed@example.invalid', email_change = '', email_change_confirm_status = 0 WHERE id = ${profile.userId}::uuid`;
    expect(await events(profile.userId, "EMAIL_CHANGED")).toHaveLength(1);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
    expect(JSON.stringify(await events(profile.userId))).not.toContain("completed@example.invalid");
  });

  it("captures account creation and hard deletion while retaining independent application state and snapshots", async () => {
    const profile = await account();
    await session(profile.userId);
    expect(await events(profile.userId, "AUTH_ACCOUNT_CREATED")).toHaveLength(1);
    await prisma.$executeRaw`DELETE FROM auth.users WHERE id = ${profile.userId}::uuid`;
    expect(await events(profile.userId, "AUTH_ACCOUNT_DELETED")).toMatchObject([{ subjectName: profile.displayName, subjectRole: "EMPLOYEE", targetUserId: null, details: { exists: false } }]);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).isActive).toBe(true);
    await prisma.userProfile.delete({ where: { userId: profile.userId } });
    expect(await events(profile.userId, "AUTH_ACCOUNT_DELETED")).toMatchObject([{ subjectName: profile.displayName }]);
  });

  it("captures soft deletion and revokes recovery/pending application sessions", async () => {
    const profile = await account();
    await session(profile.userId, "RECOVERY", false);
    await session(profile.userId, "LOGIN", false);
    await prisma.$executeRaw`UPDATE auth.users SET deleted_at = statement_timestamp() WHERE id = ${profile.userId}::uuid`;
    expect(await events(profile.userId, "AUTH_ACCOUNT_DELETED")).toHaveLength(1);
    expect(await events(profile.userId, "SESSION_REVOKED")).toHaveLength(2);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it("observes ban, extension, and unban and never resurrects revoked sessions", async () => {
    const profile = await account();
    const login = await session(profile.userId);
    await prisma.$executeRaw`UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = ${profile.userId}::uuid`;
    await prisma.$executeRaw`UPDATE auth.users SET banned_until = statement_timestamp() + interval '2 hours' WHERE id = ${profile.userId}::uuid`;
    await prisma.$executeRaw`UPDATE auth.users SET banned_until = NULL WHERE id = ${profile.userId}::uuid`;
    const changes = await events(profile.userId, "AUTH_ACCOUNT_BAN_CHANGED");
    expect(changes.map((item) => (item.details as { banned: boolean }).banned)).toEqual([true, true, false]);
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: login.id } })).revokedAt).not.toBeNull();
    expect(await events(profile.userId, "SESSION_REVOKED")).toHaveLength(1);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).authVersion).toBe(3);
  });

  it("ignores no-op storage/email/ban and metadata updates", async () => {
    const profile = await account();
    const before = (await events(profile.userId)).length;
    await prisma.$executeRaw`UPDATE auth.users SET email = email, encrypted_password = encrypted_password, banned_until = banned_until,
      raw_user_meta_data = '{"role":"OWNER","full_name":"Untrusted"}'::jsonb WHERE id = ${profile.userId}::uuid`;
    expect(await events(profile.userId)).toHaveLength(before);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).authVersion).toBe(0);
  });

  it.each(["ROLE_CHANGED", "DEACTIVATED", "REACTIVATED", "AUTH_VERSION_CHANGED"])("captures the existing %s application invalidation boundary", async (reason) => {
    const profile = await account();
    if (reason === "REACTIVATED") await prisma.userProfile.update({ where: { userId: profile.userId }, data: { isActive: false } });
    await session(profile.userId);
    const before = (await events(profile.userId, "ACCOUNT_SESSIONS_INVALIDATED")).length;
    await prisma.userProfile.update({ where: { userId: profile.userId }, data: reason === "ROLE_CHANGED" ? { role: "ADMIN" } :
      reason === "DEACTIVATED" ? { isActive: false } : reason === "REACTIVATED" ? { isActive: true } : { authVersion: { increment: 1 } } });
    expect((await events(profile.userId, "ACCOUNT_SESSIONS_INVALIDATED")).slice(before)).toMatchObject([{ source: "DATABASE", details: { reasonCode: reason } }]);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it("captures direct session revocation/removal, keeps historical Admin privacy, and excludes already-revoked cleanup", async () => {
    const profile = await account("ADMIN");
    const login = await session(profile.userId);
    const recoverySession = await session(profile.userId, "RECOVERY", false);
    await prisma.loginSession.update({ where: { id: login.id }, data: { revokedAt: new Date() } });
    await prisma.loginSession.update({ where: { id: login.id }, data: { revokedAt: new Date() } });
    await prisma.loginSession.delete({ where: { id: login.id } });
    await prisma.loginSession.delete({ where: { id: recoverySession.id } });
    const logs = await events(profile.userId, "SESSION_REVOKED");
    expect(logs).toHaveLength(2);
    expect(logs.map((item) => item.details)).toEqual([
      { purpose: "LOGIN", verified: true, reasonCode: "REVOKED" },
      { purpose: "RECOVERY", verified: false, reasonCode: "REMOVED" },
    ]);
    await prisma.userProfile.update({ where: { userId: profile.userId }, data: { role: "EMPLOYEE" } });
    expect(await getAuditLog(prisma, adminId, logs[0].id)).toBeNull();
    expect(JSON.stringify(logs)).not.toContain(login.tokenHash);
    expect(JSON.stringify(logs)).not.toContain(login.supabaseSessionId);
  });

  it("replays selected missed native rows once with unknown historical snapshots and original recorded time", async () => {
    const profile = await account("ADMIN");
    const id = await missNative(profile.userId);
    await prisma.userProfile.update({ where: { userId: profile.userId }, data: { displayName: "Later name", role: "EMPLOYEE" } });
    expect(await replay([id])).toEqual([{ sourceId: id, status: "PROJECTED" }]);
    expect(await replay([id])).toEqual([{ sourceId: id, status: "ALREADY_PROJECTED" }]);
    const [event] = await events(profile.userId, "PASSWORD_CHANGED");
    expect(event).toMatchObject({ source: "REPLAY", subjectName: null, subjectRole: null, actorId: "system:supabase",
      details: { provider: { recordedAt: "2026-09-01T01:02:03.456Z", sourceId: id } } });
    const reference = await prisma.providerTransactionReference.findFirstOrThrow({ where: { sourceId: id } });
    expect(reference.capture).toBe("ADMIN_REPLAY");
    expect(reference.providerTransactionId).toBeNull();
    expect(reference.captureTransactionId).toMatch(/^\d+$/);
    expect(await getAuditLog(prisma, adminId, event.id)).toBeNull();
  });

  it("serializes concurrent replays using the source UUID across independent database connections", async () => {
    const profile = await account();
    const id = await missNative(profile.userId, recovery);
    const results = await Promise.all([pool.query('SELECT * FROM public.roofing_replay_auth_audit_entries($1::uuid[])', [[id]]),
      pool.query('SELECT * FROM public.roofing_replay_auth_audit_entries($1::uuid[])', [[id]])]);
    expect(results.flatMap((item) => item.rows.map((row: { status: string }) => row.status)).sort()).toEqual(["ALREADY_PROJECTED", "PROJECTED"]);
    expect(await events(profile.userId, "RECOVERY_REQUESTED")).toHaveLength(1);
  });

  it("preserves live snapshots/provenance across replay, profile removal, and raw provider edits", async () => {
    const profile = await account();
    const id = await prisma.$transaction((tx) => native(tx, profile.userId));
    const original = (await events(profile.userId, "PASSWORD_CHANGED"))[0];
    const reference = await prisma.providerTransactionReference.findFirstOrThrow({ where: { sourceId: id } });
    await prisma.userProfile.delete({ where: { userId: profile.userId } });
    await prisma.$executeRaw`UPDATE auth.audit_log_entries SET payload = '{"action":"login"}' WHERE id = ${id}::uuid`;
    expect(await replay([id])).toEqual([{ sourceId: id, status: "ALREADY_PROJECTED" }]);
    expect((await events(profile.userId, "PASSWORD_CHANGED"))[0]).toEqual(original);
    expect(await prisma.providerTransactionReference.findUnique({ where: { id: reference.id } })).toEqual(reference);
    expect(reference.providerTransactionId).toBe(reference.captureTransactionId);
  });

  it("replays retained auth.users transition UUIDs and does not fabricate uncaptured historical changes", async () => {
    const profile = await account();
    await prisma.$executeRaw`UPDATE auth.users SET email = 'new@example.invalid' WHERE id = ${profile.userId}::uuid`;
    const [event] = await events(profile.userId, "EMAIL_CHANGED");
    const sourceId = (event.details as { provider: { sourceId: string } }).provider.sourceId;
    expect(await replay([sourceId], "AUTH_USER_CHANGE")).toEqual([{ sourceId, status: "ALREADY_PROJECTED" }]);
    const missing = randomUUID();
    expect(await replay([missing], "AUTH_USER_CHANGE")).toEqual([{ sourceId: missing, status: "MISSING" }]);
    expect(await replay([missing])).toEqual([{ sourceId: missing, status: "MISSING" }]);
  });

  it.each(["NULL", "ARRAY[]::uuid[]", "ARRAY[NULL]::uuid[]", "array_fill(gen_random_uuid(), ARRAY[101])"])("rejects unbounded or invalid replay selection %s", async (ids) => {
    await expect(prisma.$queryRawUnsafe(`SELECT * FROM public.roofing_replay_auth_audit_entries(${ids})`)).rejects.toThrow("Select between");
    await expect(prisma.$queryRawUnsafe(`SELECT * FROM public.roofing_replay_auth_user_changes(${ids})`)).rejects.toThrow("Select between");
  });

  it.each(["PASSWORD_CHANGED", "RECOVERY_REQUESTED"])("rolls back a selected native provider write when %s persistence fails", async (action) => {
    const profile = await account();
    const id = randomUUID();
    await expect(prisma.$transaction(async (tx) => {
      await fault(tx, action);
      await native(tx, profile.userId, action === "PASSWORD_CHANGED" ? precise : recovery, id);
    })).rejects.toThrow("Simulated audit persistence");
    expect((await pool.query('SELECT 1 FROM auth.audit_log_entries WHERE id = $1', [id])).rowCount).toBe(0);
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
    expect(await events(profile.userId, action)).toHaveLength(0);
  });

  it.each(["CREDENTIAL_STORAGE_CHANGED", "EMAIL_CHANGED", "AUTH_ACCOUNT_BAN_CHANGED", "ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"])("fails the whole provider transaction when %s auditing fails, including deferred commit", async (failedAction) => {
    const profile = await account();
    await session(profile.userId);
    const before = (await events(profile.userId)).length;
    await expect(prisma.$transaction(async (tx) => {
      await fault(tx, failedAction);
      if (failedAction === "EMAIL_CHANGED") await tx.$executeRaw`UPDATE auth.users SET email = 'failed@example.invalid' WHERE id = ${profile.userId}::uuid`;
      else if (failedAction === "AUTH_ACCOUNT_BAN_CHANGED") await tx.$executeRaw`UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = ${profile.userId}::uuid`;
      else await tx.$executeRaw`UPDATE auth.users SET encrypted_password = 'failed-hash' WHERE id = ${profile.userId}::uuid`;
    })).rejects.toThrow("Simulated audit persistence");
    const stored = (await pool.query('SELECT email, encrypted_password, banned_until FROM auth.users WHERE id = $1', [profile.userId])).rows[0];
    expect(stored).toEqual({ email: "old@example.invalid", encrypted_password: secret, banned_until: null });
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).authVersion).toBe(0);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(1);
    expect(await events(profile.userId)).toHaveLength(before);
  });

  it.each(["AUTH_ACCOUNT_CREATED", "AUTH_ACCOUNT_DELETED"])("prevents unaudited provider %s", async (failedAction) => {
    const profile = await account();
    const id = failedAction === "AUTH_ACCOUNT_CREATED" ? randomUUID() : profile.userId;
    await expect(prisma.$transaction(async (tx) => {
      await fault(tx, failedAction);
      if (failedAction === "AUTH_ACCOUNT_CREATED") await tx.$executeRaw`INSERT INTO auth.users (id) VALUES (${id}::uuid)`;
      else await tx.$executeRaw`DELETE FROM auth.users WHERE id = ${id}::uuid`;
    })).rejects.toThrow("Simulated audit persistence");
    expect((await pool.query('SELECT 1 FROM auth.users WHERE id = $1', [id])).rowCount).toBe(failedAction === "AUTH_ACCOUNT_CREATED" ? 0 : 1);
  });

  it("keeps application security revocation available during an audit outage with fixed diagnostics", async () => {
    const profile = await account();
    const login = await session(profile.userId);
    const notices: string[] = [];
    const client = await pool.connect();
    const notice = (item: { message?: string }) => { if (item.message) notices.push(item.message); };
    client.on("notice", notice);
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE roofing_capture_runtime");
      await client.query("SELECT set_config('roofing.capture_test_fault', 'SESSION_REVOKED', true)");
      await client.query('UPDATE public."LoginSession" SET "revokedAt" = now() WHERE id = $1', [login.id]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.removeListener("notice", notice); client.release(); }
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: login.id } })).revokedAt).not.toBeNull();
    expect(await events(profile.userId, "SESSION_REVOKED")).toHaveLength(0);
    expect(notices).toContain("[audit] Application session invalidation could not be recorded.");
  });

  it("retains account-wide application revocation when its invalidation audit is unavailable", async () => {
    const profile = await account();
    await session(profile.userId);
    await prisma.$transaction(async (tx) => {
      await fault(tx, "ACCOUNT_SESSIONS_INVALIDATED");
      await tx.userProfile.update({ where: { userId: profile.userId }, data: { authVersion: { increment: 1 } } });
    });
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: profile.userId } })).authVersion).toBe(1);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
    expect(await events(profile.userId, "ACCOUNT_SESSIONS_INVALIDATED")).toHaveLength(0);
    expect(await events(profile.userId, "SESSION_REVOKED")).toHaveLength(1);
  });

  it("rejects conflicting canonical source keys instead of silently losing the authoritative native event", async () => {
    const profile = await account();
    const id = randomUUID();
    await writeAuditEvent(prisma, { action: "PASSWORD_CHANGED", actor: auditActorFromProfile(profile),
      subject: auditSubjectFromProfile(profile), target: { type: "ACCOUNT", id: profile.userId, reference: null, name: profile.displayName },
      source: "APP", outcome: "SUCCESS", eventKey: providerSourceKey("AUTH_AUDIT_ENTRY", id), details: { changed: true } });
    await expect(prisma.$transaction((tx) => native(tx, profile.userId, precise, id))).rejects.toThrow("Audit event key conflicts");
    expect((await pool.query('SELECT 1 FROM auth.audit_log_entries WHERE id = $1', [id])).rowCount).toBe(0);
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
  });

  it.each(["password", "otp", "token", "cookie", "hash", "rawBody", "exception", "user_metadata"])("rejects %s in privileged captured details at the SQL boundary", async (field) => {
    const profile = await account();
    const id = randomUUID();
    const details = JSON.stringify({ changed: true, [field]: secret });
    await expect(prisma.$queryRaw`SELECT public.roofing_capture_provider_event('AUTH_AUDIT_ENTRY', ${id}::uuid,
      ${profile.userId}::uuid, 'PASSWORD_CHANGED', ${details}::jsonb, statement_timestamp())`).rejects.toThrow();
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(0);
  });

  it("rolls back administrative replay evidence and canonical events when projection cannot finish", async () => {
    const profile = await account();
    const id = await missNative(profile.userId);
    await expect(prisma.$transaction(async (tx) => {
      await fault(tx, "PASSWORD_CHANGED");
      await tx.$queryRaw`SELECT * FROM public.roofing_replay_auth_audit_entries(ARRAY[${id}::uuid])`;
    })).rejects.toThrow("Simulated audit persistence");
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: id } })).toBe(0);
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(0);
    expect(await replay([id])).toEqual([{ sourceId: id, status: "PROJECTED" }]);
  });

  it("rejects malformed missed provider rows atomically, without projecting an earlier selected row", async () => {
    const profile = await account();
    const first = await missNative(profile.userId);
    const second = await missNative(profile.userId);
    await prisma.$executeRaw`UPDATE auth.audit_log_entries SET payload = '{"action":"user_updated_password","actor_id":"invalid","log_type":"user"}' WHERE id = ${second}::uuid`;
    await expect(replay([first, second])).rejects.toThrow("Invalid selected provider");
    expect(await prisma.providerTransactionReference.count({ where: { sourceId: { in: [first, second] } } })).toBe(0);
    expect(await events(profile.userId, "PASSWORD_CHANGED")).toHaveLength(0);
  });

  it("does not settle an uncertain journal or attribute the initiating human from a same-account native event", async () => {
    const profile = await account();
    const result = await runProviderOperation(prisma, { action: "PASSWORD_CHANGE", actor: auditActorFromProfile(profile),
      subject: auditSubjectFromProfile(profile), context: {}, source: "APP" }, async () => { throw new Error(secret); });
    await prisma.$transaction((tx) => native(tx, profile.userId));
    const operation = await getProviderOperation(prisma, ownerId, result.operationId);
    expect(operation).toMatchObject({ state: "OUTCOME_UNKNOWN", unfinished: true, completedChange: "NOT_ESTABLISHED" });
    const [event] = await events(profile.userId, "PASSWORD_CHANGED");
    expect(event.actorId).toBe("system:supabase");
    expect(event.correlationId).toBeNull();
    expect(JSON.stringify(event)).not.toContain(result.operationId);
  });

  it.each(["PASSWORD_CHANGED", "RECOVERY_REQUESTED", "EMAIL_CHANGED", "CREDENTIAL_STORAGE_CHANGED", "ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"])("applies personal-security visibility before counts/filter options for captured %s", async (action) => {
    const self = await prisma.userProfile.findUniqueOrThrow({ where: { userId: adminId } });
    const employee = await account();
    const peer = await account("ADMIN");
    for (const id of [ownerId, self.userId, employee.userId, peer.userId]) {
      if (action === "PASSWORD_CHANGED" || action === "RECOVERY_REQUESTED") await prisma.$transaction((tx) => native(tx, id, action === "PASSWORD_CHANGED" ? precise : recovery));
      else if (action === "ACCOUNT_SESSIONS_INVALIDATED") await prisma.userProfile.update({ where: { userId: id }, data: { authVersion: { increment: 1 } } });
      else if (action === "SESSION_REVOKED") {
        const login = await session(id);
        await prisma.loginSession.update({ where: { id: login.id }, data: { revokedAt: new Date() } });
      }
      else {
        // The viewing Admin/Owner profiles need a provider row for this test.
        await prisma.$executeRaw`INSERT INTO auth.users (id) VALUES (${id}::uuid) ON CONFLICT DO NOTHING`;
        if (action === "EMAIL_CHANGED") await prisma.$executeRaw`UPDATE auth.users SET email = ${randomUUID() + '@example.invalid'} WHERE id = ${id}::uuid`;
        else await prisma.$executeRaw`UPDATE auth.users SET encrypted_password = ${randomUUID()} WHERE id = ${id}::uuid`;
      }
      const [event] = await events(id, action);
      expect(await getAuditLog(prisma, adminId, event.id) !== null).toBe(id === adminId || id === employee.userId);
      const list = await listAuditLogs(prisma, adminId, query(id, action));
      expect(list.totalCount > 0).toBe(id === adminId || id === employee.userId);
      const optionsScope = { ...query(id, action), q: null, actor: null, affectedAccount: null, action: null, group: null, outcome: null };
      expect(list.filterOptions).toEqual((await listAuditLogs(prisma, adminId, optionsScope)).filterOptions);
    }
    const [historical] = await events(employee.userId, action);
    await prisma.userProfile.update({ where: { userId: employee.userId }, data: { role: "ADMIN" } });
    expect(await getAuditLog(prisma, adminId, historical.id)).toBeNull();
    await prisma.userProfile.update({ where: { userId: peer.userId }, data: { role: "EMPLOYEE" } });
    expect(await getAuditLog(prisma, adminId, (await events(peer.userId, action))[0].id)).toBeNull();
  });

  it("allows provider governance summaries while keeping invalidation/session security private", async () => {
    const peer = await account("ADMIN");
    await session(peer.userId);
    await prisma.$executeRaw`UPDATE auth.users SET banned_until = statement_timestamp() + interval '1 hour' WHERE id = ${peer.userId}::uuid`;
    for (const action of ["AUTH_ACCOUNT_CREATED", "AUTH_ACCOUNT_BAN_CHANGED"]) {
      expect(await getAuditLog(prisma, adminId, (await events(peer.userId, action))[0].id)).not.toBeNull();
    }
    for (const action of ["ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"]) {
      expect(await getAuditLog(prisma, adminId, (await events(peer.userId, action))[0].id)).toBeNull();
    }
  });

  it.each(["roofing_capture_runtime", "anon", "authenticated", "service_role"])("isolates raw native storage, protected evidence, and replay from %s", async (role) => {
    const permissions = await prisma.$queryRaw<{ raw: boolean; evidence: boolean; replay: boolean; projector: boolean }[]>`
      SELECT has_table_privilege(${role}, 'auth.audit_log_entries', 'SELECT') AS raw,
        has_table_privilege(${role}, 'public."ProviderCapturedEvent"', 'SELECT') AS evidence,
        has_function_privilege(${role}, 'public.roofing_replay_auth_audit_entries(uuid[])', 'EXECUTE') AS replay,
        has_function_privilege(${role}, 'public.roofing_project_provider_event(uuid)', 'EXECUTE') AS projector`;
    expect(permissions).toEqual([{ raw: false, evidence: false, replay: false, projector: false }]);
  });

  it("retains RLS browser denial and owner validation even after accidental grants", async () => {
    const profile = await account();
    const captured = (await prisma.providerCapturedEvent.findMany())[0];
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('GRANT USAGE ON SCHEMA public TO authenticated');
      await tx.$executeRawUnsafe('GRANT SELECT, INSERT ON public."ProviderCapturedEvent" TO authenticated');
      await tx.$executeRawUnsafe('SET LOCAL ROLE authenticated');
      expect(await tx.providerCapturedEvent.count()).toBe(0);
      await tx.providerCapturedEvent.create({ data: { referenceId: randomUUID(), event: captured.event! } });
    })).rejects.toThrow();
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO roofing_capture_runtime');
      await tx.$executeRawUnsafe('SET LOCAL ROLE roofing_capture_runtime');
      await tx.$queryRaw`SELECT * FROM public.roofing_replay_auth_audit_entries(ARRAY[${randomUUID()}::uuid])`;
    })).rejects.toThrow("Privileged provider projection");
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('GRANT INSERT ON public."ProviderCapturedEvent" TO roofing_capture_runtime');
      await tx.$executeRawUnsafe('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO roofing_capture_runtime');
      await tx.$executeRawUnsafe('SET LOCAL ROLE roofing_capture_runtime');
      await tx.$executeRaw`INSERT INTO public."ProviderCapturedEvent" ("referenceId", event) VALUES (${randomUUID()}::uuid, ${JSON.stringify(captured.event)}::jsonb)`;
    })).rejects.toThrow("Privileged provider projection");
    expect(await events(profile.userId, "AUTH_ACCOUNT_CREATED")).toHaveLength(1);
  });

  it("does not permit the runtime/provider writer to install or disable provider triggers", async () => {
    for (const role of ["roofing_capture_runtime", "roofing_capture_provider"]) {
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.$executeRawUnsafe('ALTER TABLE auth.users DISABLE TRIGGER roofing_auth_user_invalidation');
      })).rejects.toThrow();
    }
  });

  it.each(["UPDATE", "DELETE", "TRUNCATE"])("preserves captured evidence against privileged %s", async (operation) => {
    const profile = await account();
    const sql = operation === "UPDATE" ? 'UPDATE public."ProviderCapturedEvent" SET event = event' :
      operation === "DELETE" ? 'DELETE FROM public."ProviderCapturedEvent"' : 'TRUNCATE public."ProviderCapturedEvent"';
    await expect(prisma.$executeRawUnsafe(sql)).rejects.toThrow("append-only");
    expect(await events(profile.userId, "AUTH_ACCOUNT_CREATED")).toHaveLength(1);
  });

  it("uses UTC evidence time under a Manila provider session timezone", async () => {
    const profile = await account();
    const id = randomUUID();
    const before = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Manila'");
      await native(tx, profile.userId, precise, id);
    });
    const event = (await events(profile.userId, "PASSWORD_CHANGED"))[0];
    const reference = await prisma.providerTransactionReference.findFirstOrThrow({ where: { sourceId: id } });
    const evidence = await prisma.providerCapturedEvent.findUniqueOrThrow({ where: { referenceId: reference.id } });
    for (const value of [event.createdAt, evidence.createdAt, reference.createdAt]) {
      expect(value.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1);
      expect(value.getTime()).toBeLessThanOrEqual(Date.now());
    }
  });
});
