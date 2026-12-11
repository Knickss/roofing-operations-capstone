import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, type UserRole } from "@/lib/generated/prisma/client";
import { hasRequiredRole } from "@/lib/auth/policy";
import { manilaDayStart, manilaToday } from "@/lib/analytics-dates";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor, validateAuditEvent, type AuditEvent } from "./contract";
import { materialSnapshot } from "./test-fixtures";
import type { AuditLogDetailResponse, AuditLogListResponse } from "./types";

const { authorize } = vi.hoisted(() => ({ authorize: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.AUDIT_READ_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(url.pathname === "/roofing_audit_review" || /^\/roofing_audit_review_[a-f0-9]{8}$/.test(url.pathname) ||
        (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Audit read integration tests require an isolated local audit or CI database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { default: pg } = await import("pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 4 })) }) };
});

import { prisma } from "@/lib/prisma";
import { writeAuditEvent } from "./write";
import { listAuditLogs, getAuditLog } from "./service";
import { parseAuditLogQuery } from "./query";
import { GET as listRoute } from "../../app/api/audit-logs/route";
import { GET as detailRoute } from "../../app/api/audit-logs/[id]/route";

const prefix = `read-${randomUUID().slice(0, 8)}`;
const today = manilaToday();
const start = manilaDayStart(today);
const profiles = {
  owner: { userId: randomUUID(), displayName: "Current Owner", role: "OWNER" },
  admin: { userId: randomUUID(), displayName: "Viewing Admin", role: "ADMIN" },
  peer: { userId: randomUUID(), displayName: "Peer Admin", role: "ADMIN" },
  employee: { userId: randomUUID(), displayName: "Employee", role: "EMPLOYEE" },
  formerOwner: { userId: randomUUID(), displayName: "Former Owner", role: "ADMIN" },
  demotedAdmin: { userId: randomUUID(), displayName: "Demoted Admin", role: "EMPLOYEE" },
} as const;
type ProfileKey = keyof typeof profiles;
const ids = new Map<string, string>();
const missingAccountId = randomUUID();
const allowedSecurity = new Set<string>();
let viewer: ProfileKey = "admin";
const request = (query = "") => {
  const url = new URL(`http://local/api/audit-logs?category=ALL&from=${today}&to=${today}`);
  for (const [key, value] of new URLSearchParams(query)) url.searchParams.set(key, value);
  return new Request(url);
};
const detailRequest = (id: string) => detailRoute(request(), { params: Promise.resolve({ id }) });
const query = (extra = "") => parseAuditLogQuery(new URL(request(extra).url).searchParams, today);
async function list(extra = ""): Promise<AuditLogListResponse> {
  const response = await listRoute(request(extra));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}
async function save(name: string, event: AuditEvent, visible: boolean) {
  const written = await writeAuditEvent(prisma, event);
  ids.set(name, written.id);
  if (visible) allowedSecurity.add(written.id);
}
function target(name: string, key: ProfileKey, type: "ACCOUNT" | "AUTHENTICATION" = "AUTHENTICATION") {
  return { type, id: profiles[key].userId, reference: `${prefix}-security-${name}`, name: `${prefix}-security-${name}` };
}
async function login(name: string, key: ProfileKey, historicalRole: UserRole | null, visible: boolean,
  actorKey: ProfileKey | "system" | "unauthenticated" = key) {
  const subject = { ...profiles[key], role: historicalRole };
  const actor = actorKey === "system" ? systemAuditActor("system:supabase", "System / Supabase") :
    actorKey === "unauthenticated" ? unauthenticatedAuditActor() :
      auditActorFromProfile({ ...profiles[actorKey], role: actorKey === key ? historicalRole! : profiles[actorKey].role });
  await save(name, { action: "LOGIN_COMPLETED", actor,
    subject: { id: subject.userId, name: subject.displayName, role: subject.role }, target: target(name, key),
    outcome: "SUCCESS", source: "APP", details: { verificationRequired: true } }, visible);
}

describe.runIf(Boolean(process.env.AUDIT_READ_TEST_DATABASE_URL))("audit read APIs on isolated PostgreSQL", () => {
  beforeAll(async () => {
    // This suite runs only on the guarded disposable test DB. CI may retain the
    // preceding lifecycle suite's Owner; clear that fixture role before ours.
    await prisma.userProfile.updateMany({ where: { role: "OWNER" }, data: { role: "EMPLOYEE" } });
    for (const profile of Object.values(profiles)) await prisma.userProfile.create({ data: profile });
    await login("self", "admin", "ADMIN", true);
    await login("employee", "employee", "EMPLOYEE", true);
    await login("owner", "owner", "OWNER", false);
    await login("before-owner-transfer", "owner", "EMPLOYEE", false);
    await login("former-owner", "formerOwner", "OWNER", false);
    await login("peer", "peer", "ADMIN", false);
    await login("demoted-admin", "demotedAdmin", "ADMIN", false);
    await login("self-before-owner-transfer", "admin", "OWNER", false);
    await login("unknown-classification", "employee", null, false, "unauthenticated");
    await login("employee-system", "employee", "EMPLOYEE", true, "system");
    await login("employee-unauthenticated", "employee", "EMPLOYEE", true, "unauthenticated");
    await login("peer-initiated", "employee", "EMPLOYEE", false, "peer");
    await login("owner-initiated", "employee", "EMPLOYEE", false, "owner");
    await save("unclassified-attempt", { action: "PASSWORD_AUTHENTICATION", actor: unauthenticatedAuditActor(),
      target: { type: "AUTHENTICATION", id: null, reference: `${prefix}-hidden-only`, name: `${prefix}-security-hidden-only` },
      outcome: "UNKNOWN", source: "APP", details: { purpose: "LOGIN", reasonCode: "PROVIDER_UNAVAILABLE" } }, false);

    const actor = auditActorFromProfile(profiles.owner);
    const subject = auditSubjectFromProfile(profiles.peer);
    const governanceTarget = target("governance", "peer", "ACCOUNT");
    const governance: AuditEvent[] = [
      { action: "ACCOUNT_CREATED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { profile: { displayName: "Peer", role: "ADMIN", isActive: true } } },
      { action: "ROLE_CHANGED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { before: { role: "EMPLOYEE" }, after: { role: "ADMIN" } } },
      { action: "DISPLAY_NAME_CHANGED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { before: { displayName: "Old" }, after: { displayName: "New" } } },
      { action: "ACCOUNT_DEACTIVATED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { before: { isActive: true }, after: { isActive: false } } },
      { action: "ACCOUNT_REACTIVATED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { before: { isActive: false }, after: { isActive: true } } },
      { action: "OWNERSHIP_TRANSFERRED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "APP", details: { previousOwner: profiles.owner, newOwner: profiles.peer } },
      { action: "OWNER_PROMOTED", actor, subject, target: governanceTarget, outcome: "SUCCESS", source: "CLI", details: { before: { role: "ADMIN" }, after: { role: "OWNER" } } },
      { action: "AUTH_BAN_SYNCHRONIZED", actor, subject, target: governanceTarget, outcome: "FAILED", source: "APP", details: { banned: true, reasonCode: "PROVIDER_UNAVAILABLE" } },
      { action: "SECURITY_ACTION_DENIED", actor, subject, target: governanceTarget, outcome: "BLOCKED", source: "APP", details: { requestedAction: "MANAGE_ACCOUNT", reasonCode: "INSUFFICIENT_PERMISSION" } },
    ];
    for (const event of governance) await save(`governance-${event.action}`, event, true);
    for (const requestedAction of ["CHANGE_PASSWORD", "TRANSFER_OWNERSHIP"] as const) {
      await save(`denial-${requestedAction}`, { action: "SECURITY_ACTION_DENIED", actor, subject,
        target: target(`denial-${requestedAction}`, "owner", "ACCOUNT"), outcome: "BLOCKED", source: "APP",
        details: { requestedAction, reasonCode: "CURRENT_PASSWORD_REJECTED" } }, false);
    }
    await save("password-owner", { action: "PASSWORD_CHANGED", actor, subject: auditSubjectFromProfile(profiles.owner),
      target: target("password-owner", "owner", "ACCOUNT"), outcome: "SUCCESS", source: "APP", details: { changed: true } }, false);
    for (const [name, key, type, hasSubject, visible] of [
      ["self-no-subject", "admin", "ACCOUNT", false, true],
      ["owner-no-subject", "owner", "ACCOUNT", false, false],
      ["peer-no-subject", "peer", "AUTHENTICATION", false, false],
      ["unknown-target-no-subject", "employee", "AUTHENTICATION", false, false],
      ["mismatched-account-subject", "owner", "ACCOUNT", true, false],
    ] as const) {
      const eventTarget = target(name, key, type);
      if (name === "unknown-target-no-subject") eventTarget.id = randomUUID();
      await save(name, { action: type === "ACCOUNT" ? "PASSWORD_CHANGED" : "LOGIN_COMPLETED",
        actor: auditActorFromProfile(profiles.admin),
        ...(hasSubject ? { subject: auditSubjectFromProfile(profiles.employee) } : {}),
        target: eventTarget, outcome: "SUCCESS", source: "APP",
        details: type === "ACCOUNT" ? { changed: true } : { verificationRequired: true },
      } as AuditEvent, visible);
    }
    await save("business-owner", { action: "MATERIAL_CREATED", actor, target: {
      type: "MATERIAL", id: "deleted-business-target", reference: `${prefix}-business`, name: `${prefix}-business`,
    }, outcome: "SUCCESS", source: "APP", details: { after: { ...materialSnapshot } } }, false);
    await save("missing-account", { action: "PASSWORD_CHANGED", actor: systemAuditActor("system:supabase", "System / Supabase"),
      subject: { id: missingAccountId, name: "Recorded removed account", role: "EMPLOYEE" },
      target: { type: "ACCOUNT", id: missingAccountId, reference: `${prefix}-account-history`, name: "Recorded removed account" },
      outcome: "SUCCESS", source: "APP", details: { changed: true } }, false);
    await save("export-account", { action: "AUDIT_CSV_GENERATED", actor, subject: auditSubjectFromProfile(profiles.owner),
      target: { type: "EXPORT", id: profiles.owner.userId, reference: "historical-audit.csv", name: "Historical audit CSV" },
      outcome: "SUCCESS", source: "APP", details: { dataset: "AUDIT", filename: "historical-audit.csv", rowCount: 0, request: {},
        filters: { category: "ALL", group: null, from: today, to: today, actor: null, action: null, outcome: null, q: null } } }, false);
    const hiddenSnapshot = { ...profiles.employee, displayName: "Hidden latest account snapshot", role: "OWNER" as const };
    await save("hidden-latest-snapshot", { action: "LOGIN_COMPLETED", actor: auditActorFromProfile(hiddenSnapshot), subject: auditSubjectFromProfile(hiddenSnapshot),
      target: target("hidden-latest-snapshot", "employee"), outcome: "SUCCESS", source: "APP", details: { verificationRequired: true } }, false);

    await prisma.$transaction(async (tx) => {
      // Reproduce immutable records from before the validator existed, including
      // sparse/unknown roles and historical unexpected fields. Bypass is LOCAL
      // to fixture creation on this isolated DB; no application code uses it.
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      // Keep modern snapshots after the 01:00 legacy fixtures even when CI
      // runs just after Manila midnight. Preserve insertion order explicitly.
      for (const [index, id] of [...ids.values()].entries()) {
        await tx.accountChangeLog.update({ where: { id },
          data: { createdAt: new Date(start.getTime() + 7_200_000 + index) } });
      }
      const legacy = async (name: string, action: string, key: ProfileKey, before: Prisma.InputJsonObject,
        after: Prisma.InputJsonObject, actorId = profiles[key].userId) => {
        const id = `${prefix}-legacy-${name}`;
        await tx.accountChangeLog.create({ data: { id, actorId, targetUserId: profiles[key].userId,
          action, before, after, createdAt: new Date(start.getTime() + 3_600_000) } });
        ids.set(`legacy-${name}`, id);
      };
      await legacy("unknown-self", "PASSWORD_CHANGED", "admin", {}, { changed: true, token: "historical-secret" });
      await legacy("employee", "PASSWORD_CHANGED", "employee", { role: "EMPLOYEE" }, { changed: true });
      await legacy("owner", "PASSWORD_CHANGED", "owner", { role: "EMPLOYEE" }, { changed: true });
      await legacy("former-owner", "PASSWORD_CHANGED", "formerOwner", { role: "OWNER" }, { role: "ADMIN", changed: true });
      await legacy("demoted-admin", "PASSWORD_CHANGED", "demotedAdmin", { role: "ADMIN" }, { role: "EMPLOYEE", changed: true });
      await legacy("self", "PASSWORD_CHANGED", "admin", { role: "ADMIN" }, { changed: true });
      await legacy("unknown-action", "UNKNOWN_HISTORICAL", "admin", { token: "historical-secret" }, {});
      await legacy("governance", "ROLE_CHANGED", "peer", { role: "EMPLOYEE" },
        { role: "ADMIN", displayName: `${prefix}-security-legacy-governance`, token: "historical-secret" }, profiles.owner.userId);
      allowedSecurity.add(ids.get("legacy-governance")!);
      await legacy("transfer-in", "OWNER_TRANSFERRED_IN", "peer", { role: "ADMIN" }, { role: "OWNER" }, profiles.owner.userId);
      await legacy("transfer-out", "OWNER_TRANSFERRED_OUT", "owner", { role: "OWNER" }, { role: "ADMIN" }, profiles.owner.userId);
      await tx.accountChangeLog.create({ data: { id: `${prefix}-legacy-missing-account`, actorId: profiles.owner.userId,
        targetUserId: missingAccountId, action: "ROLE_CHANGED", before: { role: "EMPLOYEE" }, after: { role: "ADMIN", displayName: "Older removed name" }, createdAt: new Date(start.getTime() + 5_000) } });
      for (let index = 0; index < 55; index++) {
        await tx.accountChangeLog.create({ data: {
          id: `${prefix}-page-${String(index).padStart(2, "0")}`, actorId: profiles.owner.userId,
          action: "MATERIAL_CREATED", createdAt: new Date(start.getTime() + 5_000), eventVersion: 1,
          category: "BUSINESS", group: "INVENTORY", outcome: "SUCCESS", actorType: "USER",
          actorName: "Recorded Owner", actorRole: "OWNER", targetType: "MATERIAL", targetId: `deleted-${index}`,
          targetName: `${prefix}-pages`, targetReference: `${prefix}-literal_%_reference`, source: "APP", details: { after: { ...materialSnapshot } },
        } });
      }
      for (const [name, offset] of [["before", -1], ["start", 0], ["end", 86_400_000 - 1], ["after", 86_400_000]] as const) {
        await tx.accountChangeLog.create({ data: {
          id: `${prefix}-boundary-${name}`, actorId: profiles.owner.userId, action: "MATERIAL_CREATED",
          createdAt: new Date(start.getTime() + offset), eventVersion: 1, category: "BUSINESS", group: "INVENTORY",
          outcome: "SUCCESS", actorType: "USER", actorName: "Recorded Owner", actorRole: "OWNER", targetType: "MATERIAL",
          targetId: name, targetName: `${prefix}-boundary`, source: "APP", details: { after: { ...materialSnapshot } },
        } });
      }
      await tx.$executeRaw`SET LOCAL session_replication_role = origin`;
    });
  }, 30_000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    viewer = "admin";
    await prisma.userProfile.updateMany({ where: { userId: { in: Object.values(profiles).map((p) => p.userId) } }, data: { role: "EMPLOYEE", isActive: true } });
    for (const profile of Object.values(profiles)) await prisma.userProfile.update({ where: { userId: profile.userId }, data: { role: profile.role, displayName: profile.displayName } });
    authorize.mockImplementation(async (requiredRole) => {
      if (!hasRequiredRole(profiles[viewer].role, requiredRole)) return Response.json({ error: "Forbidden" }, { status: 403 });
      return { id: profiles[viewer].userId, role: profiles[viewer].role, isActive: true };
    });
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it.each([401, 403, 503])("does not query audit rows after authentication returns %s", async (status) => {
    authorize.mockResolvedValue(Response.json({ error: "Denied" }, { status }));
    const lookup = vi.spyOn(prisma, "$transaction");
    for (const response of [await listRoute(request()), await detailRequest(ids.get("self")!)]) {
      expect(response.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(lookup).not.toHaveBeenCalled();
  });
  it("denies Employees at the API and service boundaries", async () => {
    viewer = "employee";
    expect((await listRoute(request())).status).toBe(403);
    expect((await detailRequest(ids.get("employee")!)).status).toBe(403);
    await expect(listAuditLogs(prisma, profiles.employee.userId, query())).rejects.toThrow("Administrator access required");
    await expect(getAuditLog(prisma, profiles.employee.userId, ids.get("employee")!)).rejects.toThrow("Administrator access required");
  });
  it("rechecks stale privileged viewers and disabled accounts inside the database snapshot", async () => {
    await prisma.userProfile.update({ where: { userId: profiles.admin.userId }, data: { role: "EMPLOYEE" } });
    expect((await listRoute(request())).status).toBe(403);
    await prisma.userProfile.update({ where: { userId: profiles.admin.userId }, data: { role: "ADMIN", isActive: false } });
    expect((await detailRequest(ids.get("self")!)).status).toBe(403);
  });
  it.each(["self", "employee", "employee-system", "employee-unauthenticated", "business-owner", "self-no-subject"])("allows eligible activity: %s", async (name) => {
    expect((await detailRequest(ids.get(name)!)).status).toBe(200);
  });
  it.each(["owner", "before-owner-transfer", "former-owner", "peer", "demoted-admin", "self-before-owner-transfer",
    "unknown-classification", "unclassified-attempt", "peer-initiated", "owner-initiated", "password-owner", "denial-CHANGE_PASSWORD", "denial-TRANSFER_OWNERSHIP",
    "owner-no-subject", "peer-no-subject", "unknown-target-no-subject", "mismatched-account-subject"])("hides privileged or unknown personal activity: %s", async (name) => {
    const hidden = await detailRequest(ids.get(name)!);
    const missing = await detailRequest("nonexistent-id");
    expect(hidden.status).toBe(404);
    expect(hidden.headers.get("Cache-Control")).toBe("no-store");
    expect(await hidden.json()).toEqual(await missing.json());
  });
  it("lets the Owner read every supported personal event and unknown legacy history", async () => {
    viewer = "owner";
    for (const [name, id] of ids) {
      const response = await detailRequest(id);
      expect(response.status, name).toBe(200);
      expect(JSON.stringify(await response.json())).not.toContain("historical-secret");
    }
  });
  it("keeps every Owner account-governance summary visible to Admins", async () => {
    for (const [name, id] of ids) if (name.startsWith("governance-")) expect((await detailRequest(id)).status, name).toBe(200);
  });
  it("protects earlier Employee history immediately when that account becomes privileged", async () => {
    await prisma.userProfile.update({ where: { userId: profiles.employee.userId }, data: { role: "ADMIN" } });
    expect((await detailRequest(ids.get("employee")!)).status).toBe(404);
    await prisma.userProfile.update({ where: { userId: profiles.owner.userId }, data: { role: "ADMIN" } });
    await prisma.userProfile.update({ where: { userId: profiles.employee.userId }, data: { role: "OWNER" } });
    expect((await detailRequest(ids.get("employee-system")!)).status).toBe(404);
    expect((await detailRequest(ids.get("legacy-employee")!)).status).toBe(404);
  });
  it("retains historical Admin/Owner protection after demotion and ownership transfer", async () => {
    await prisma.userProfile.update({ where: { userId: profiles.peer.userId }, data: { role: "EMPLOYEE" } });
    expect((await detailRequest(ids.get("peer")!)).status).toBe(404);
    expect((await detailRequest(ids.get("former-owner")!)).status).toBe(404);
    viewer = "formerOwner";
    expect((await detailRequest(ids.get("former-owner")!)).status).toBe(404);
  });
  it.each(["unknown-self", "owner", "former-owner", "demoted-admin", "unknown-action"])("defaults unsafe legacy personal classification to Owner-only: %s", async (name) => {
    expect((await detailRequest(ids.get(`legacy-${name}`)!)).status).toBe(404);
  });
  it.each(["employee", "self", "governance", "transfer-in", "transfer-out"])("reads eligible or organizational legacy events without inventing snapshots: %s", async (name) => {
    const response = await detailRequest(ids.get(`legacy-${name}`)!);
    expect(response.status).toBe(200);
    const { event }: AuditLogDetailResponse = await response.json();
    expect(event.actor.name).toBe("Not recorded");
    expect(event.actor.role).toBeNull();
    expect(event.outcome).toBeNull();
    expect(JSON.stringify(event)).not.toContain("historical-secret");
    if (name.startsWith("transfer-")) expect(event.legacyOwnershipDirection).toBe(name === "transfer-in" ? "IN" : "OUT");
  });
  it("applies visibility to search, counts, pages and all filter options", async () => {
    const body = await list(`q=${prefix}-security&pageSize=50`);
    expect(new Set(body.items.map((event) => event.id))).toEqual(allowedSecurity);
    expect(body.totalCount).toBe(allowedSecurity.size);
    expect(body.filterOptions.actors.map((actor) => actor.id)).not.toContain(profiles.peer.userId);
    // Other suites can retain authorized password attempts/unknown outcomes.
    // Search never changes options, including when it matches only hidden rows.
    expect(body.filterOptions).toEqual((await list()).filterOptions);
    expect(body.filterOptions.outcomes.map((outcome) => outcome.value)).toContain("NOT_RECORDED");
    expect(body.items.every((item) => !("details" in item) && !("eventKey" in item))).toBe(true);
    const empty = await list(`q=${prefix}-hidden-only`);
    expect(empty).toMatchObject({ items: [], totalCount: 0, totalPages: 1 });
    expect(empty.filterOptions).toEqual(body.filterOptions);
    const beyond = await list(`q=${prefix}-security&page=2&pageSize=50`);
    expect(beyond.items).toEqual([]);
    expect(beyond.totalCount).toBe(body.totalCount);
    expect(beyond.filterOptions).toEqual(body.filterOptions);
  });
  it("prevents actor, action and outcome filters from probing hidden history", async () => {
    const baseline = await list();
    for (const filter of [`actor=${profiles.peer.userId}`, "action=PASSWORD_AUTHENTICATION", "outcome=UNKNOWN"]) {
      const body = await list(`q=${prefix}-security&${filter}`);
      expect(body.totalCount).toBe(0);
      expect(body.filterOptions).toEqual(baseline.filterOptions);
    }
    viewer = "owner";
    expect((await list(`q=${prefix}-security&action=PASSWORD_AUTHENTICATION`)).totalCount).toBe(1);
  });
  it("supports category, security group, actor, action, outcome and target/reference filters together", async () => {
    const body = await list(`category=SECURITY&group=ACCOUNTS_PERMISSIONS&actor=${profiles.owner.userId}&action=ROLE_CHANGED&outcome=SUCCESS&q=${prefix}-security`);
    expect(body.items.map((item) => item.id)).toEqual([ids.get("governance-ROLE_CHANGED")]);
    expect(body.totalCount).toBe(1);
    expect(new Set(body.filterOptions.groups)).toEqual(new Set(["ACCOUNTS_PERMISSIONS", "SIGN_IN_VERIFICATION"]));
    const legacy = await list(`category=SECURITY&actor=${profiles.owner.userId}&action=ROLE_CHANGED&outcome=NOT_RECORDED`);
    expect(new Set(legacy.items.map((item) => item.id))).toEqual(new Set([ids.get("legacy-governance"), `${prefix}-legacy-missing-account`]));
    const signIns = await list(`category=SECURITY&group=SIGN_IN_VERIFICATION&q=${prefix}-security`);
    expect(new Set(signIns.items.map((item) => item.id))).toEqual(new Set(["self", "employee", "employee-system", "employee-unauthenticated"].map((name) => ids.get(name))));
  });
  it("keeps actor-only meaning and combines the affected account with AND, including system events", async () => {
    const baseline = await list("category=SECURITY");
    const account = await list(`category=SECURITY&affectedAccount=${profiles.employee.userId}&q=${prefix}-security`);
    expect(new Set(account.items.map((item) => item.id))).toEqual(new Set(["employee", "employee-system", "employee-unauthenticated"].map((name) => ids.get(name))));
    const performed = await list(`category=SECURITY&actor=${profiles.employee.userId}&q=${prefix}-security`);
    expect(performed.items.map((item) => item.id)).toEqual([ids.get("employee")]);
    const combined = await list(`category=SECURITY&actor=system:supabase&affectedAccount=${profiles.employee.userId}&q=${prefix}-security`);
    expect(combined.items.map((item) => item.id)).toEqual([ids.get("employee-system")]);
    expect(account.filterOptions).toEqual(baseline.filterOptions);
    expect(combined.filterOptions).toEqual(baseline.filterOptions);
    expect((await list(`affectedAccount=${profiles.formerOwner.userId}`)).totalCount).toBe(0);
    expect(baseline.filterOptions.affectedAccounts.map((item) => item.id)).not.toContain(profiles.formerOwner.userId);
    expect(JSON.stringify(baseline.filterOptions)).not.toContain("Hidden latest account snapshot");
    expect(baseline.filterOptions.affectedAccounts.find((item) => item.id === profiles.employee.userId)).toMatchObject({ name: "Employee", role: "EMPLOYEE" });
  });
  it("uses latest authorized recorded account snapshots for historical/missing identities and excludes exports", async () => {
    viewer = "owner";
    const body = await list(`category=SECURITY&affectedAccount=${missingAccountId}`);
    expect(new Set(body.items.map((item) => item.id))).toEqual(new Set([ids.get("missing-account"), `${prefix}-legacy-missing-account`]));
    expect(body.filterOptions.affectedAccounts.find((item) => item.id === missingAccountId)).toMatchObject({ name: "Recorded removed account", role: "EMPLOYEE" });
    expect(body.items.find((item) => item.isLegacy)?.affectedAccount).toMatchObject({ name: "Older removed name", role: "ADMIN" });
    // Retained exports from other suites can fill the default first page.
    // Scope to our actor and require the fixture before checking its account.
    const exports = await list(`category=SECURITY&action=AUDIT_CSV_GENERATED&actor=${profiles.owner.userId}`);
    expect(exports.items).toEqual([expect.objectContaining({ id: ids.get("export-account"), affectedAccount: null })]);
    expect((await list(`category=SECURITY&action=AUDIT_CSV_GENERATED&affectedAccount=${profiles.owner.userId}`)).totalCount).toBe(0);
    const noSubject = await detailRequest(ids.get("self-no-subject")!);
    expect((await noSubject.json()).event.affectedAccount).toMatchObject({ id: profiles.admin.userId, role: null });
  });
  it("defaults the API to Business Activity and keeps unknown legacy classifications out of Security", async () => {
    const response = await listRoute(new Request(`http://local/api/audit-logs?from=${today}&to=${today}&q=${prefix}-pages`));
    expect(response.status).toBe(200);
    expect((await response.json()).filters.category).toBe("BUSINESS");
    viewer = "owner";
    expect((await list(`actor=${profiles.admin.userId}&action=UNKNOWN_HISTORICAL`)).totalCount).toBe(1);
    expect((await list(`category=SECURITY&actor=${profiles.admin.userId}&action=UNKNOWN_HISTORICAL`)).totalCount).toBe(0);
  });
  it("matches target IDs and literal SQL wildcard characters without broadening search", async () => {
    const exact = await list(`q=${encodeURIComponent(`${prefix}-literal_%_reference`)}&pageSize=50`);
    expect(exact.totalCount).toBe(55);
    expect((await list(`q=${encodeURIComponent(`${prefix}-literal_XY_reference`)}`)).totalCount).toBe(0);
    expect((await list("q=deleted-business-target")).items.some((item) => item.id === ids.get("business-owner"))).toBe(true);
  });
  it("paginates 55 tied timestamps deterministically by descending ID, with a 200-row cap", async () => {
    const expected = Array.from({ length: 55 }, (_, index) => `${prefix}-page-${String(index).padStart(2, "0")}`).reverse();
    const all: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const body = await list(`q=${prefix}-pages&page=${page}`);
      expect(body).toMatchObject({ pageSize: 20, totalCount: 55, totalPages: 3 });
      all.push(...body.items.map((item) => item.id));
    }
    expect(all).toEqual(expected);
    const capped = await list(`q=${prefix}-pages&pageSize=999`);
    expect(capped).toMatchObject({ pageSize: 200, totalCount: 55, totalPages: 1 });
    expect(capped.items).toHaveLength(55);
  });
  it("uses inclusive Manila day boundaries and descending timestamps", async () => {
    const body = await list(`q=${prefix}-boundary`);
    expect(body.items.map((item) => item.id)).toEqual([`${prefix}-boundary-end`, `${prefix}-boundary-start`]);
  });
  it("does not replace historical names after live profile edits", async () => {
    await prisma.userProfile.update({ where: { userId: profiles.owner.userId }, data: { displayName: "Later Owner name" } });
    const body = await list(`q=${prefix}-pages`);
    expect(body.items[0].actor.name).toBe("Recorded Owner");
    expect(JSON.stringify(body)).not.toContain("Later Owner name");
  });
  it("returns validation errors without querying audit data, and uses indistinguishable malformed-ID 404s", async () => {
    const lookup = vi.spyOn(prisma, "$transaction");
    const invalid = await listRoute(request("page=0"));
    expect(invalid.status).toBe(400);
    expect(invalid.headers.get("Cache-Control")).toBe("no-store");
    expect(lookup).not.toHaveBeenCalled();
    const malformed = await detailRequest("' OR TRUE --");
    const missing = await detailRequest("nonexistent-id");
    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toEqual(await missing.json());
  });
  it("returns a fixed uncached error without provider/database exception text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prisma, "$transaction").mockRejectedValue(new Error("private-provider-token"));
    for (const response of [await listRoute(request()), await detailRequest(ids.get("self")!)]) {
      expect(response.status).toBe(500);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(JSON.stringify(await response.json())).not.toContain("private-provider-token");
    }
    expect(log).toHaveBeenCalledWith("Failed to read audit history.");
  });

  it.each([
    { action: "LOGIN_CODE_SENT", details: { resend: true, reasonCode: "SENT" } },
    { action: "LOGIN_CODE_VERIFIED", details: { reasonCode: "INVALID_CODE", remainingAttempts: 4 } },
    { action: "LOGIN_VERIFICATION_LOCKED", details: { failures: 5, windowStartedAt: "2026-10-02T00:00:00.000Z", retryAt: "2026-10-02T00:10:00.000Z" } },
    { action: "LOGIN_SESSION_FAILED", details: { reasonCode: "COOKIE_WRITE_FAILED" } },
    { action: "LOGIN_CANCELLED", details: {} },
    { action: "LOGOUT_COMPLETED", details: { scope: "ACCOUNT" } },
  ] as const)("applies personal-security privacy before IDs, counts, filters and context for $action", async (event) => {
    const reference = `phase4-${randomUUID().slice(0, 8)}`;
    const written: { id: string; visible: boolean }[] = [];
    for (const [key, role, visible] of [
      ["admin", "ADMIN", true], ["employee", "EMPLOYEE", true], ["peer", "ADMIN", false],
      ["owner", "OWNER", false], ["formerOwner", "OWNER", false], ["demotedAdmin", "ADMIN", false],
    ] as const) {
      const snapshot = { ...profiles[key], role };
      const payload: unknown = { ...event, actor: auditActorFromProfile(snapshot), subject: auditSubjectFromProfile(snapshot),
        target: { type: "AUTHENTICATION", id: snapshot.userId, name: snapshot.displayName, reference }, source: "APP", outcome: "BLOCKED",
        details: { ...event.details, request: { ip: "203.0.113.5", browser: "CHROME", platform: "WINDOWS" } } };
      validateAuditEvent(payload);
      const result = await writeAuditEvent(prisma, payload);
      written.push({ id: result.id, visible });
      const body = await getAuditLog(prisma, profiles.admin.userId, result.id);
      if (visible) expect(body?.event.details).toMatchObject({ request: { ip: "203.0.113.5", browser: "CHROME" } });
      else expect(body).toBeNull();
      expect((await detailRequest(result.id)).status).toBe(visible ? 200 : 404);
    }
    const selected = await list(`q=${reference}&action=${event.action}`);
    expect(selected.totalCount).toBe(2);
    expect(selected.items.map(({ id }) => id).sort()).toEqual(written.filter(({ visible }) => visible).map(({ id }) => id).sort());
    expect(selected.filterOptions.actors.map(({ id }) => id)).toEqual(expect.arrayContaining([profiles.admin.userId, profiles.employee.userId]));
    expect(selected.filterOptions.actors.map(({ id }) => id)).not.toContain(profiles.peer.userId);
    viewer = "owner";
    expect((await list(`q=${reference}`)).totalCount).toBe(6);
    // Historical Owner classification remains protected even from that same
    // account after transferring ownership and becoming an Admin.
    expect(await getAuditLog(prisma, profiles.formerOwner.userId, written[4].id)).toBeNull();
    await prisma.userProfile.update({ where: { userId: profiles.employee.userId }, data: { role: "ADMIN" } });
    expect(await getAuditLog(prisma, profiles.admin.userId, written[1].id)).toBeNull();
  });
});
