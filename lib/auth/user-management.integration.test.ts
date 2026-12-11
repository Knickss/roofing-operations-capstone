import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasRequiredRole } from "@/lib/auth/policy";
import { randomUUID } from "node:crypto";

const { authorize, verifyPassword, getIdentity, setBanned, listIdentities, updateAuthUser, createIdentity, deleteIdentity, findIdentity, loginState, auditWrite } = vi.hoisted(() => ({
  authorize: vi.fn(), verifyPassword: vi.fn(), getIdentity: vi.fn(),
  setBanned: vi.fn(), listIdentities: vi.fn(),
  updateAuthUser: vi.fn(),
  createIdentity: vi.fn(), deleteIdentity: vi.fn(), findIdentity: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  requireApiUser: authorize,
  isAuthError: (value: unknown) => value instanceof Response,
}));
vi.mock("@/lib/auth/verify-password", async (importOriginal) => ({ ...await importOriginal<typeof import("./verify-password")>(), verifyCurrentPassword: verifyPassword }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { updateUser: updateAuthUser } }),
  createMutationClient: async () => ({ client: { auth: { updateUser: updateAuthUser } }, assertCookieWrites: () => {} }),
}));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://auth.supabase.invalid", publishableKey: "test-public-key" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  getAuthIdentityById: getIdentity,
  setAuthIdentityBanned: setBanned,
  listAuthIdentities: listIdentities,
  createAdminClient: () => ({ auth: { admin: { createUser: createIdentity, deleteUser: deleteIdentity } } }),
  findAuthIdentityByEmail: findIdentity,
}));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.OWNER_REVIEW_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  const isolatedDatabase = ["/roofing_owner_review", "/roofing_login_review"].includes(url.pathname) ||
    (process.env.CI === "true" && url.pathname === "/ci");
  if (url.hostname !== "127.0.0.1" || !isolatedDatabase) {
    throw new Error("Owner integration tests require the isolated local review or CI database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { default: pg } = await import("pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString })) }) };
});

import { prisma } from "@/lib/prisma";
const { writeAuditEvent: actualAuditWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
import { POST as createAccount } from "../../app/api/admin/users/route";
import { PATCH as editAccount } from "../../app/api/admin/users/[id]/route";
import { PATCH as managedEmail } from "../../app/api/admin/users/[id]/email/route";
import { POST as changeStatus } from "../../app/api/admin/users/[id]/status/route";
import { POST as transferOwnership } from "../../app/api/admin/users/ownership-transfer/route";
import { PATCH as editOwnProfile } from "../../app/api/auth/profile/route";
import { PATCH as changeOwnEmail } from "../../app/api/auth/email/route";
import { PATCH as changeOwnPassword } from "../../app/api/auth/password/route";
import { auditActorFromProfile } from "@/lib/audit/contract";
import { accountAuditContext } from "./account-audit";

const ownerId = "00000000-0000-4000-8000-000000000001";
const adminId = "00000000-0000-4000-8000-000000000002";
const employeeId = "00000000-0000-4000-8000-000000000003";
const secondAdminId = "00000000-0000-4000-8000-000000000004";
const fixtureIds = [ownerId, adminId, employeeId, secondAdminId];
let actorId = ownerId;
let previousLogIds: string[];
async function newLogs(includeAcceptedPasswordChecks = false) {
  // Phase 6 verifies the automatic authorization-boundary events separately.
  // These assertions still check every requested governance event and denial.
  const logs = await prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds },
    action: { notIn: ["ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"] } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  // Governance rollback/no-op assertions concern the requested mutation. A
  // separate accepted reauthentication remains truthful even if it later fails.
  return includeAcceptedPasswordChecks ? logs : logs.filter((log) => !(log.action === "PASSWORD_AUTHENTICATION" && log.outcome === "SUCCESS"));
}

function jsonRequest(body: object) {
  return new Request("http://local/api/admin/users", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://local" }, body: JSON.stringify(body),
  });
}
function params(id: string) { return { params: Promise.resolve({ id }) }; }
async function version(id: string) {
  const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: id } });
  return profile.updatedAt.toISOString();
}
async function transferRequest(recipientUserId: string) {
  return jsonRequest({ recipientUserId, confirmationEmail: `${recipientUserId}@example.com`,
    expectedUpdatedAt: await version(recipientUserId), currentPassword: "Verified-pass1!", confirmed: true });
}

describe.runIf(Boolean(process.env.OWNER_REVIEW_DATABASE_URL))("user management on isolated PostgreSQL", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    actorId = ownerId;
    // Full CI regression can run this suite after another suite's synthetic
    // Owner. Release that role without removing profiles or append-only history.
    await prisma.userProfile.updateMany({ where: { role: "OWNER", userId: { notIn: fixtureIds } }, data: { role: "EMPLOYEE" } });
    await prisma.userProfile.updateMany({ where: { userId: { in: fixtureIds } }, data: { role: "EMPLOYEE", isActive: true, authSyncPending: false } });
    for (const userId of fixtureIds) {
      const role = userId === ownerId ? "OWNER" : userId === employeeId ? "EMPLOYEE" : "ADMIN";
      const data = { role, displayName: userId, isActive: true, authSyncPending: false } as const;
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    }
    authorize.mockImplementation(async (requiredRole) => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      return profile.isActive && hasRequiredRole(profile.role, requiredRole)
        ? { ...profile, id: actorId, email: `${actorId}@example.com` }
        : Response.json({ error: "Forbidden" }, { status: 403 });
    });
    verifyPassword.mockResolvedValue({ status: "ACCEPTED" });
    auditWrite.mockImplementation(actualAuditWrite);
    loginState.mockResolvedValue({ status: "anonymous" });
    createIdentity.mockResolvedValue({ data: { user: { id: randomUUID() } }, error: null });
    deleteIdentity.mockResolvedValue({ error: null });
    findIdentity.mockResolvedValue(null);
    getIdentity.mockImplementation(async (id: string) => ({ id, email: `${id}@example.com`, lastSignInAt: new Date(), createdAt: new Date() }));
    setBanned.mockResolvedValue(null);
    updateAuthUser.mockResolvedValue({ error: null });
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it("blocks peer administration, self changes, and ordinary Owner assignment", async () => {
    actorId = adminId;
    expect((await editAccount(jsonRequest({ displayName: "Changed", expectedUpdatedAt: await version(secondAdminId) }), params(secondAdminId))).status).toBe(403);
    expect((await changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: await version(adminId), confirmed: true, currentPassword: "Verified-pass1!" }), params(adminId))).status).toBe(409);
    actorId = ownerId;
    expect((await editAccount(jsonRequest({ role: "OWNER", expectedUpdatedAt: await version(employeeId) }), params(employeeId))).status).toBe(400);
  });

  it("rejects invalid current passwords and stale role edits without changing the account", async () => {
    verifyPassword.mockResolvedValue({ status: "INVALID_CREDENTIALS" });
    expect((await editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Wrong-pass1!" }), params(employeeId))).status).toBe(401);
    verifyPassword.mockResolvedValue({ status: "ACCEPTED" });
    expect((await editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: "2000-01-01T00:00:00Z", confirmed: true, currentPassword: "Verified-pass1!" }), params(employeeId))).status).toBe(409);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).role).toBe("EMPLOYEE");
  });

  it("commits a role change and a nonsecret change record together", async () => {
    expect((await editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Verified-pass1!" }), params(employeeId))).status).toBe(200);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).role).toBe("ADMIN");
    const log = await prisma.accountChangeLog.findFirstOrThrow({ where: { targetUserId: employeeId, action: "ROLE_CHANGED" }, orderBy: { createdAt: "desc" } });
    expect(log.details).toMatchObject({ after: { role: "ADMIN" } });
    expect(JSON.stringify(log)).not.toContain("Verified-pass1!");
  });

  it("allows exactly one concurrent ownership transfer and immediately removes former Owner authority", async () => {
    const requests = await Promise.all([transferRequest(adminId), transferRequest(secondAdminId)]);
    const responses = await Promise.all(requests.map(transferOwnership));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 403]);
    expect(await prisma.userProfile.count({ where: { role: "OWNER", isActive: true } })).toBe(1);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: ownerId } })).role).toBe("ADMIN");
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(403);
  });

  it("rejects transfer to a never-signed-in or deactivated Administrator", async () => {
    getIdentity.mockResolvedValue({ id: adminId, email: `${adminId}@example.com`, lastSignInAt: null });
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(409);
    getIdentity.mockImplementation(async (id: string) => ({ id, email: `${id}@example.com`, lastSignInAt: new Date() }));
    await prisma.userProfile.update({ where: { userId: adminId }, data: { isActive: false } });
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(409);
  });

  it("retains the deactivated profile and pending sync when the Auth ban fails", async () => {
    setBanned.mockResolvedValue(new Error("Auth unavailable"));
    expect((await changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Verified-pass1!" }), params(employeeId))).status).toBe(502);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: true });
    expect(setBanned).toHaveBeenCalledWith(employeeId, true);
  });

  it("keeps the account disabled on unban failure and enables it only after unbanning", async () => {
    await prisma.userProfile.update({ where: { userId: employeeId }, data: { isActive: false, authSyncPending: true } });
    const request = async () => jsonRequest({ isActive: true, expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Verified-pass1!" });
    setBanned.mockResolvedValue(new Error("Auth unavailable"));
    expect((await changeStatus(await request(), params(employeeId))).status).toBe(502);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).isActive).toBe(false);
    setBanned.mockImplementation(async () => {
      expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).isActive).toBe(false);
      return null;
    });
    expect((await changeStatus(await request(), params(employeeId))).status).toBe(200);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: true, authSyncPending: false });
  });

  it("enforces a single enabled Owner and append-only change records in the database", async () => {
    await expect(prisma.userProfile.update({ where: { userId: adminId }, data: { role: "OWNER" } })).rejects.toThrow();
    await expect(prisma.userProfile.update({ where: { userId: ownerId }, data: { isActive: false } })).rejects.toThrow();
    const log = await prisma.accountChangeLog.create({ data: { actorId: ownerId, targetUserId: employeeId, action: "CONSTRAINT_TEST" } });
    await expect(prisma.accountChangeLog.update({ where: { id: log.id }, data: { action: "CHANGED" } })).rejects.toThrow();
    await expect(prisma.accountChangeLog.delete({ where: { id: log.id } })).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE TABLE "AccountChangeLog"`).rejects.toThrow();
  });

  it("returns the new profile timestamp for subsequent self-service email changes", async () => {
    const response = await editOwnProfile(jsonRequest({ displayName: "Updated name" }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.profile.updatedAt).toBe(await version(ownerId));
  });

  it("blocks the old managed-email endpoint for authorized administrators", async () => {
    expect((await managedEmail()).status).toBe(403);
  });

  it("uses the signed-in user's confirmation flow after saving their display name", async () => {
    const profileResponse = await editOwnProfile(jsonRequest({ displayName: "Updated name" }));
    const { profile } = await profileResponse.json();
    const emailRequest = () => jsonRequest({ email: "new@example.com", confirmationEmail: "new@example.com", currentPassword: "Verified-pass1!", confirmed: true, expectedUpdatedAt: profile.updatedAt });
    expect((await changeOwnEmail(emailRequest())).status).toBe(200);
    expect(updateAuthUser).toHaveBeenCalledWith(
      { email: "new@example.com" },
      { emailRedirectTo: "http://local/auth/callback?flow=email-change" },
    );
    expect(verifyPassword).toHaveBeenCalledWith(ownerId, `${ownerId}@example.com`, "Verified-pass1!");
    // The saved timestamp makes a duplicate request stale before another send.
    expect((await changeOwnEmail(emailRequest())).status).toBe(409);
    expect(updateAuthUser).toHaveBeenCalledTimes(1);
  });

  it("denies browser access to the change log even if table privileges are granted", async () => {
    await prisma.$executeRaw`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_owner_review_browser') THEN
        CREATE ROLE roofing_owner_review_browser NOLOGIN NOBYPASSRLS;
      END IF;
    END $$`;
    await prisma.$executeRaw`GRANT USAGE ON SCHEMA public TO roofing_owner_review_browser`;
    await prisma.$executeRaw`GRANT SELECT, INSERT ON "AccountChangeLog" TO roofing_owner_review_browser`;
    const visibleCount = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE roofing_owner_review_browser`;
      return tx.accountChangeLog.count();
    });
    expect(visibleCount).toBe(0);
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE roofing_owner_review_browser`;
      return tx.accountChangeLog.create({ data: { actorId: ownerId, targetUserId: employeeId, action: "BROWSER_WRITE" } });
    })).rejects.toThrow();
  });

  it("records account creation with immutable server snapshots in the profile transaction", async () => {
    const response = await createAccount(jsonRequest({ email: "new@example.com", displayName: "New Employee", role: "EMPLOYEE", password: "New-secret1!", confirmPassword: "New-secret1!" }));
    expect(response.status).toBe(201);
    const { user } = await response.json();
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: user.id } })).toMatchObject({ displayName: "New Employee", role: "EMPLOYEE" });
    expect(await newLogs()).toMatchObject([{
      eventVersion: 1, action: "ACCOUNT_CREATED", outcome: "SUCCESS", actorId: ownerId, actorName: ownerId, actorRole: "OWNER",
      subjectId: user.id, subjectName: "New Employee", subjectRole: "EMPLOYEE", targetName: "New Employee", source: "APP",
      details: { profile: { displayName: "New Employee", role: "EMPLOYEE", isActive: true } },
    }]);
    expect(JSON.stringify(await newLogs())).not.toContain("New-secret1!");
  });

  it("rolls back an incomplete application account on audit failure and cleans up the provider identity", async () => {
    auditWrite.mockRejectedValue(new Error("secret database error"));
    const response = await createAccount(jsonRequest({ email: "new@example.com", password: "New-secret1!", confirmPassword: "New-secret1!" }));
    expect(response.status).toBe(500);
    const userId = createIdentity.mock.results[0].value ? (await createIdentity.mock.results[0].value).data.user.id : null;
    expect(await prisma.userProfile.findUnique({ where: { userId } })).toBeNull();
    expect(deleteIdentity).toHaveBeenCalledWith(userId);
    expect(await newLogs()).toEqual([]);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
  });

  it("reports failed provider cleanup without claiming an incomplete identity was removed", async () => {
    auditWrite.mockRejectedValue(new Error("audit failed"));
    deleteIdentity.mockResolvedValue({ error: { status: 503 } });
    expect((await createAccount(jsonRequest({ email: "new@example.com", password: "New-secret1!", confirmPassword: "New-secret1!" }))).status).toBe(502);
    expect(await newLogs()).toEqual([]);
  });

  it("audits forbidden account creation before contacting Supabase", async () => {
    actorId = adminId;
    expect((await createAccount(jsonRequest({ email: "new@example.com", role: "ADMIN", password: "New-secret1!", confirmPassword: "New-secret1!" }))).status).toBe(403);
    expect(createIdentity).not.toHaveBeenCalled();
    expect(await newLogs()).toMatchObject([{ action: "SECURITY_ACTION_DENIED", actorRole: "ADMIN", outcome: "BLOCKED", details: { requestedAction: "MANAGE_ACCOUNT", reasonCode: "INSUFFICIENT_PERMISSION" } }]);
  });

  it("records both name and role changes with pre-change snapshots and one correlation", async () => {
    const response = await editAccount(jsonRequest({ displayName: "Promoted Person", role: "ADMIN", expectedUpdatedAt: await version(employeeId), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId));
    expect(response.status).toBe(200);
    const logs = await newLogs();
    expect(logs.map(({ action }) => action).sort()).toEqual(["DISPLAY_NAME_CHANGED", "ROLE_CHANGED"]);
    expect(new Set(logs.map(({ correlationId }) => correlationId)).size).toBe(1);
    for (const log of logs) expect(log).toMatchObject({ eventVersion: 1, actorRole: "OWNER", subjectRole: "EMPLOYEE", subjectName: employeeId, targetName: employeeId, outcome: "SUCCESS" });
    expect(logs.find(({ action }) => action === "DISPLAY_NAME_CHANGED")?.details).toEqual({ before: { displayName: employeeId }, after: { displayName: "Promoted Person" } });
  });

  it("rolls back all fields and the first event when the second event cannot be written", async () => {
    const before = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    auditWrite.mockImplementation(async (db, event) => {
      if (event.action === "DISPLAY_NAME_CHANGED") throw new Error("audit unavailable");
      return actualAuditWrite(db, event);
    });
    expect((await editAccount(jsonRequest({ displayName: "Changed", role: "ADMIN", expectedUpdatedAt: before.updatedAt.toISOString(), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(500);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toEqual(before);
    expect(await newLogs()).toEqual([]);
  });

  it("audits demotion and clearing a managed name without inventing the old identity", async () => {
    expect((await editAccount(jsonRequest({ displayName: "", role: "EMPLOYEE", expectedUpdatedAt: await version(adminId), currentPassword: "Verified-pass1!", confirmed: true }), params(adminId))).status).toBe(200);
    const logs = await newLogs();
    expect(logs.find(({ action }) => action === "ROLE_CHANGED")).toMatchObject({ subjectRole: "ADMIN", details: { before: { role: "ADMIN" }, after: { role: "EMPLOYEE" } } });
    expect(logs.find(({ action }) => action === "DISPLAY_NAME_CHANGED")?.details).toEqual({ before: { displayName: adminId }, after: { displayName: null } });
  });

  it("does not change timestamps or emit events for identical managed or self-service name saves", async () => {
    const employeeVersion = await version(employeeId);
    expect((await editAccount(jsonRequest({ displayName: ` ${employeeId} `, role: "EMPLOYEE", expectedUpdatedAt: employeeVersion }), params(employeeId))).status).toBe(200);
    expect(await version(employeeId)).toBe(employeeVersion);
    const ownerVersion = await version(ownerId);
    expect((await editOwnProfile(jsonRequest({ displayName: ` ${ownerId} ` }))).status).toBe(200);
    expect(await version(ownerId)).toBe(ownerVersion);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(await newLogs()).toEqual([]);
  });

  it("audits self-service names for Employees and rolls back names when the audit fails", async () => {
    actorId = employeeId;
    expect((await editOwnProfile(jsonRequest({ displayName: "New Employee Name" }))).status).toBe(200);
    const [log] = await newLogs();
    expect(log).toMatchObject({ action: "DISPLAY_NAME_CHANGED", actorName: employeeId, actorRole: "EMPLOYEE", subjectName: employeeId, targetName: employeeId });
    const before = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    auditWrite.mockRejectedValue(new Error("secret audit error"));
    expect((await editOwnProfile(jsonRequest({ displayName: "Unaudited Name" }))).status).toBe(503);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toEqual(before);
    expect((await newLogs()).map(({ id }) => id)).toEqual([log.id]);
  });

  it("retains the recorded names and roles after later profile changes", async () => {
    expect((await editAccount(jsonRequest({ displayName: "Recorded Name", expectedUpdatedAt: await version(employeeId) }), params(employeeId))).status).toBe(200);
    const [event] = await newLogs();
    await prisma.userProfile.update({ where: { userId: employeeId }, data: { displayName: "Later Name", role: "ADMIN" } });
    await prisma.userProfile.update({ where: { userId: ownerId }, data: { displayName: "Later Actor" } });
    expect(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: event.id } })).toEqual(event);
  });

  it("rolls back both transfer roles when the one logical audit event fails", async () => {
    auditWrite.mockImplementation((db, event) => {
      if (event.action === "OWNERSHIP_TRANSFERRED") throw new Error("audit unavailable");
      return actualAuditWrite(db, event);
    });
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(500);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: ownerId } })).role).toBe("OWNER");
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: adminId } })).role).toBe("ADMIN");
    expect(await newLogs()).toEqual([]);
  });

  it("captures the original Owner and recipient roles in a single concurrent transfer event", async () => {
    const responses = await Promise.all((await Promise.all([transferRequest(adminId), transferRequest(secondAdminId)])).map(transferOwnership));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 403]);
    const events = await newLogs();
    const transfers = events.filter(({ action }) => action === "OWNERSHIP_TRANSFERRED");
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({ actorId: ownerId, actorName: ownerId, actorRole: "OWNER", subjectRole: "ADMIN", outcome: "SUCCESS", details: { previousOwner: { userId: ownerId, displayName: ownerId, role: "ADMIN" }, newOwner: { role: "OWNER" } } });
    expect(events.some(({ action }) => action === "OWNER_TRANSFERRED_IN" || action === "OWNER_TRANSFERRED_OUT")).toBe(false);
    expect(events.some(({ action }) => action === "SECURITY_ACTION_DENIED")).toBe(true);
  });

  it("keeps the audited deactivation committed when Supabase rejects the ban, and retries only synchronization", async () => {
    setBanned.mockImplementation(async () => {
      expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: true });
      return { status: 403, message: "secret provider rejection" };
    });
    const request = async () => jsonRequest({ isActive: false, expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Verified-pass1!" });
    const failed = await changeStatus(await request(), params(employeeId));
    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({ isActive: false, authSyncPending: true });
    expect(await newLogs()).toMatchObject([
      { action: "ACCOUNT_DEACTIVATED", outcome: "SUCCESS", details: { before: { isActive: true }, after: { isActive: false } } },
      { action: "AUTH_BAN_SYNCHRONIZED", outcome: "FAILED", details: { banned: true, reasonCode: "PROVIDER_REJECTED" } },
    ]);
    setBanned.mockResolvedValue(null);
    expect((await changeStatus(await request(), params(employeeId))).status).toBe(200);
    const logs = await newLogs();
    expect(logs.filter(({ action }) => action === "ACCOUNT_DEACTIVATED")).toHaveLength(1);
    expect(logs.filter(({ action }) => action === "AUTH_BAN_SYNCHRONIZED").map(({ outcome }) => outcome)).toEqual(["FAILED", "SUCCESS"]);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: false });
    expect(JSON.stringify(logs)).not.toContain("secret provider rejection");
  });

  it.each(["throw", "unavailable"])("records %s ban results as unknown while retaining deactivation", async (failure) => {
    if (failure === "throw") setBanned.mockRejectedValue(new Error("secret transport failure"));
    else setBanned.mockResolvedValue({ status: 503, message: "secret response" });
    expect((await changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: await version(employeeId), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(502);
    const logs = await newLogs();
    expect(logs.find(({ action }) => action === "ACCOUNT_DEACTIVATED")?.outcome).toBe("SUCCESS");
    expect(logs.find(({ action }) => action === "AUTH_BAN_SYNCHRONIZED")).toMatchObject({ outcome: "UNKNOWN", details: { banned: true, reasonCode: "PROVIDER_UNAVAILABLE" } });
  });

  it("does not contact the provider if the deactivation event cannot commit", async () => {
    const before = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    auditWrite.mockImplementation((db, event) => {
      if (event.action === "ACCOUNT_DEACTIVATED") throw new Error("audit unavailable");
      return actualAuditWrite(db, event);
    });
    expect((await changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: before.updatedAt.toISOString(), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(500);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toEqual(before);
    expect(setBanned).not.toHaveBeenCalled();
    expect(await newLogs()).toEqual([]);
  });

  it("keeps reactivation disabled on provider rejection and commits it only with both success events", async () => {
    await prisma.userProfile.update({ where: { userId: employeeId }, data: { isActive: false } });
    const request = async () => jsonRequest({ isActive: true, expectedUpdatedAt: await version(employeeId), currentPassword: "Verified-pass1!", confirmed: true });
    setBanned.mockResolvedValue({ status: 403 });
    expect((await changeStatus(await request(), params(employeeId))).status).toBe(502);
    expect((await newLogs()).map(({ action }) => action)).toEqual(["AUTH_BAN_SYNCHRONIZED"]);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: true });
    setBanned.mockResolvedValue(null);
    expect((await changeStatus(await request(), params(employeeId))).status).toBe(200);
    const logs = await newLogs();
    expect(logs.filter(({ action }) => action === "ACCOUNT_REACTIVATED")).toMatchObject([{ outcome: "SUCCESS", details: { before: { isActive: false }, after: { isActive: true } } }]);
    expect(logs[1].correlationId).toBe(logs[2].correlationId);
  });

  it("compensates a provider unban after reactivation audit failure without a false success event", async () => {
    await prisma.userProfile.update({ where: { userId: employeeId }, data: { isActive: false } });
    auditWrite.mockImplementation(async (db, event) => {
      if (event.action === "ACCOUNT_REACTIVATED") throw new Error("audit unavailable");
      return actualAuditWrite(db, event);
    });
    const response = await changeStatus(jsonRequest({ isActive: true, expectedUpdatedAt: await version(employeeId), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId));
    expect(response.status).toBe(502);
    expect(setBanned.mock.calls).toEqual([[employeeId, false], [employeeId, true]]);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: false });
    expect(await newLogs()).toMatchObject([{ action: "AUTH_BAN_SYNCHRONIZED", actorType: "SYSTEM", actorId: "system:auth-ban-recovery", outcome: "SUCCESS", details: { banned: true } }]);
  });

  it("retains pending state and deactivation if synchronization auditing and its repair both fail", async () => {
    auditWrite.mockImplementation(async (db, event) => {
      if (event.action === "AUTH_BAN_SYNCHRONIZED") throw new Error("audit unavailable");
      return actualAuditWrite(db, event);
    });
    expect((await changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: await version(employeeId), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(502);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toMatchObject({ isActive: false, authSyncPending: true });
    expect((await newLogs()).map(({ action }) => action)).toEqual(["ACCOUNT_DEACTIVATED"]);
  });

  it("does not repeat settled status changes, provider calls, or audit events", async () => {
    const before = await version(employeeId);
    expect((await changeStatus(jsonRequest({ isActive: true, expectedUpdatedAt: before, currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(200);
    expect(await version(employeeId)).toBe(before);
    expect(setBanned).not.toHaveBeenCalled();
    expect(await newLogs()).toEqual([]);
  });

  it.each([
    ["INVALID_CREDENTIALS", 401, "FAILED"], ["THROTTLED", 429, "BLOCKED"],
    ["PROVIDER_UNAVAILABLE", 503, "UNKNOWN"], ["ACCOUNT_DISABLED", 403, "BLOCKED"],
  ] as const)("records %s current-password evidence as %s without governance success", async (status, httpStatus, outcome) => {
    verifyPassword.mockResolvedValue({ status });
    const responses = await Promise.all([
      editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "secret-password" }), params(employeeId)),
      changeStatus(jsonRequest({ isActive: false, expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "secret-password" }), params(employeeId)),
      transferOwnership(await transferRequest(adminId)),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([httpStatus, httpStatus, httpStatus]);
    for (const response of responses) {
      const body = await response.json();
      if (status !== "INVALID_CREDENTIALS") expect(body.error).not.toContain("incorrect");
    }
    const logs = await newLogs();
    expect(logs).toHaveLength(3);
    for (const log of logs) expect(log).toMatchObject({ action: "PASSWORD_AUTHENTICATION", actorRole: "OWNER", subjectId: ownerId, targetId: ownerId, outcome, details: { purpose: "CURRENT_PASSWORD", reasonCode: status } });
    expect(JSON.stringify(logs)).not.toContain("secret-password");
    expect(setBanned).not.toHaveBeenCalled();
  });

  it("records Employee management and Admin ownership denials from trusted actor snapshots", async () => {
    actorId = employeeId;
    expect((await editAccount(jsonRequest({ displayName: "Hacked", expectedUpdatedAt: await version(adminId) }), params(adminId))).status).toBe(403);
    actorId = adminId;
    expect((await transferOwnership(await transferRequest(secondAdminId))).status).toBe(403);
    expect(await newLogs()).toMatchObject([
      { action: "SECURITY_ACTION_DENIED", actorId: employeeId, actorRole: "EMPLOYEE", details: { requestedAction: "MANAGE_ACCOUNT" } },
      { action: "SECURITY_ACTION_DENIED", actorId: adminId, actorRole: "ADMIN", details: { requestedAction: "TRANSFER_OWNERSHIP" } },
    ]);
    expect(verifyPassword).not.toHaveBeenCalled();
  });

  it.each(["anonymous", "disabled", "pending"])("records the %s authentication boundary without trusting submitted actor data", async (status) => {
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    loginState.mockResolvedValue(status === "anonymous" ? { status } : { status, profile });
    authorize.mockResolvedValue(Response.json({ error: "Forbidden" }, { status: status === "anonymous" ? 401 : 403 }));
    expect((await createAccount(jsonRequest({ actorId: ownerId, role: "OWNER", password: "secret" }))).status).toBe(status === "anonymous" ? 401 : 403);
    expect(await newLogs()).toMatchObject([{
      action: "SECURITY_ACTION_DENIED", actorType: status === "anonymous" ? "UNAUTHENTICATED" : "USER",
      actorId: status === "anonymous" ? "unauthenticated" : employeeId,
      details: { requestedAction: "MANAGE_ACCOUNT", reasonCode: status === "anonymous" ? "UNAUTHENTICATED" : status === "disabled" ? "ACCOUNT_DISABLED" : "VERIFICATION_REQUIRED" },
    }]);
  });

  it("still denies privileged actions when denial auditing is unavailable", async () => {
    actorId = employeeId;
    auditWrite.mockRejectedValue(new Error("secret audit failure"));
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(403);
    expect(verifyPassword).not.toHaveBeenCalled();
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: ownerId } })).role).toBe("OWNER");
  });

  it("rechecks authority under the lock after current-password verification", async () => {
    verifyPassword.mockImplementation(async () => {
      await prisma.userProfile.update({ where: { userId: ownerId }, data: { role: "ADMIN" } });
      return { status: "ACCEPTED" };
    });
    expect((await editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: await version(employeeId), confirmed: true, currentPassword: "Verified-pass1!" }), params(employeeId))).status).toBe(403);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).role).toBe("EMPLOYEE");
    expect(await newLogs()).toMatchObject([{ action: "SECURITY_ACTION_DENIED", actorRole: "ADMIN", subjectRole: "EMPLOYEE" }]);
  });

  it("does not audit harmless validation failures, stale edits, or rejected cross-origin forms", async () => {
    expect((await editAccount(jsonRequest({ displayName: "A", expectedUpdatedAt: await version(employeeId) }), params(employeeId))).status).toBe(400);
    expect((await editAccount(jsonRequest({ displayName: "Changed", expectedUpdatedAt: "2000-01-01T00:00:00Z" }), params(employeeId))).status).toBe(409);
    expect((await editOwnProfile(new Request("http://local/api/auth/profile", { method: "PATCH", headers: { "Content-Type": "application/json", Origin: "http://other" }, body: JSON.stringify({ displayName: "Changed" }) }))).status).toBe(403);
    expect(await newLogs()).toEqual([]);
  });

  it("rolls back the profile when PostgreSQL rejects conflicting audit replay content", async () => {
    const owner = await prisma.userProfile.findUniqueOrThrow({ where: { userId: ownerId } });
    const before = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    const eventKey = `phase3-rollback:${randomUUID()}`;
    const written = await actualAuditWrite(prisma, {
      ...accountAuditContext(auditActorFromProfile(owner), before), action: "ROLE_CHANGED", outcome: "SUCCESS", eventKey,
      details: { before: { role: "ADMIN" }, after: { role: "EMPLOYEE" } },
    });
    auditWrite.mockImplementation((db, event) => actualAuditWrite(db, event.action === "ROLE_CHANGED" ? { ...event, eventKey } : event));
    expect((await editAccount(jsonRequest({ role: "ADMIN", expectedUpdatedAt: before.updatedAt.toISOString(), currentPassword: "Verified-pass1!", confirmed: true }), params(employeeId))).status).toBe(500);
    expect(await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).toEqual(before);
    expect((await newLogs()).map(({ id }) => id)).toEqual([written.id]);
  });

  it("allows one concurrent name edit and records only the winner's accurate before/after values", async () => {
    const expectedUpdatedAt = await version(employeeId);
    const responses = await Promise.all(["First Name", "Second Name"].map((displayName) => editAccount(jsonRequest({ displayName, expectedUpdatedAt }), params(employeeId))));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } });
    expect(await newLogs()).toMatchObject([{ action: "DISPLAY_NAME_CHANGED", details: { before: { displayName: employeeId }, after: { displayName: profile.displayName } } }]);
  });

  it("allows one concurrent deactivation and sends one provider ban with one canonical event", async () => {
    const expectedUpdatedAt = await version(employeeId);
    const request = () => jsonRequest({ isActive: false, expectedUpdatedAt, currentPassword: "Verified-pass1!", confirmed: true });
    const responses = await Promise.all([changeStatus(request(), params(employeeId)), changeStatus(request(), params(employeeId))]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(setBanned).toHaveBeenCalledTimes(1);
    expect((await newLogs()).map(({ action }) => action).sort()).toEqual(["ACCOUNT_DEACTIVATED", "AUTH_BAN_SYNCHRONIZED"]);
  });

  it("cleans up a newly created provider identity when the actor loses creation authority", async () => {
    const userId = randomUUID();
    createIdentity.mockImplementation(async () => {
      await prisma.userProfile.update({ where: { userId: ownerId }, data: { role: "ADMIN" } });
      return { data: { user: { id: userId } }, error: null };
    });
    expect((await createAccount(jsonRequest({ email: "new@example.com", role: "ADMIN", password: "New-secret1!", confirmPassword: "New-secret1!" }))).status).toBe(403);
    expect(deleteIdentity).toHaveBeenCalledWith(userId);
    expect(await prisma.userProfile.findUnique({ where: { userId } })).toBeNull();
    expect(await newLogs()).toMatchObject([{ action: "SECURITY_ACTION_DENIED", actorRole: "ADMIN" }]);
  });

  it.each([["INVALID_CREDENTIALS", 401], ["THROTTLED", 429], ["PROVIDER_UNAVAILABLE", 503]] as const)("preserves self-service password/email compatibility for %s", async (status, expectedStatus) => {
    verifyPassword.mockResolvedValue({ status });
    expect((await changeOwnEmail(jsonRequest({ email: "new@example.com", confirmationEmail: "new@example.com", confirmed: true, currentPassword: "secret", expectedUpdatedAt: await version(ownerId) }))).status).toBe(expectedStatus);
    expect((await changeOwnPassword(jsonRequest({ currentPassword: "secret", password: "New-secret1!", confirmPassword: "New-secret1!" }))).status).toBe(expectedStatus);
    expect(updateAuthUser).not.toHaveBeenCalled();
    const checks = await newLogs();
    expect(checks).toHaveLength(2);
    for (const check of checks) expect(check).toMatchObject({ action: "PASSWORD_AUTHENTICATION", actorId: ownerId,
      subjectId: ownerId, outcome: status === "INVALID_CREDENTIALS" ? "FAILED" : status === "THROTTLED" ? "BLOCKED" : "UNKNOWN",
      details: { purpose: "CURRENT_PASSWORD", reasonCode: status } });
  });

  it("records ownership denials for ineligible recipients, without recording a transfer", async () => {
    getIdentity.mockResolvedValue({ id: adminId, email: `${adminId}@example.com`, lastSignInAt: null });
    expect((await transferOwnership(await transferRequest(adminId))).status).toBe(409);
    expect(await newLogs()).toMatchObject([{ action: "SECURITY_ACTION_DENIED", actorRole: "OWNER", subjectId: adminId, subjectRole: "ADMIN", details: { requestedAction: "TRANSFER_OWNERSHIP", reasonCode: "INSUFFICIENT_PERMISSION" } }]);
  });

  it("audits self-service profile denial if deactivation occurs after the guard", async () => {
    actorId = employeeId;
    authorize.mockImplementation(async () => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      await prisma.userProfile.update({ where: { userId: actorId }, data: { isActive: false } });
      return { ...profile, id: actorId, email: `${actorId}@example.com` };
    });
    expect((await editOwnProfile(jsonRequest({ displayName: "Unaudited Name" }))).status).toBe(403);
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: employeeId } })).displayName).toBe(employeeId);
    expect(await newLogs()).toMatchObject([{ action: "SECURITY_ACTION_DENIED", actorRole: "EMPLOYEE", details: { requestedAction: "MANAGE_ACCOUNT", reasonCode: "ACCOUNT_DISABLED" } }]);
  });
});
