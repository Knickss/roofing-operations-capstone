import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type ProviderOperationAction, type UserRole } from "@/lib/generated/prisma/client";
import { hasRequiredRole } from "./policy";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor } from "@/lib/audit/contract";

const fixture = vi.hoisted(() => ({ authorize: vi.fn(), state: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: fixture.authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: fixture.state }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.PROVIDER_OPERATION_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const target = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(target.hostname) ||
      !(target.pathname === "/roofing_provider_review" || /^\/roofing_provider_review_[a-f0-9]{8}$/.test(target.pathname) || (process.env.CI === "true" && target.pathname === "/ci"))) {
    throw new Error("Provider operation tests require an isolated local journal or CI database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { default: pg } = await import("pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 1 })) }) };
});

import { prisma } from "@/lib/prisma";
import { PROVIDER_OPERATION_ACTIONS, PROVIDER_OPERATION_CONTRACT, type ProviderOperationIntent } from "./provider-operation-contract";
import {
  getProviderOperation, invokeProviderOperation, listProviderOperations, parseProviderOperationQuery,
  prepareProviderOperation, reviewInterruptedProviderOperation, runProviderOperation, type ProviderOperationDatabase,
} from "./provider-operations";
import { writeAuditEvent } from "@/lib/audit/write";
import { GET as listRoute } from "../../app/api/admin/provider-operations/route";
import { GET as detailRoute } from "../../app/api/admin/provider-operations/[id]/route";
import { POST as recoveryRoute } from "../../app/api/admin/provider-operations/[id]/recover/route";

const profiles = {
  owner: { userId: randomUUID(), displayName: "Journal Owner", role: "OWNER" as UserRole },
  admin: { userId: randomUUID(), displayName: "Journal Admin", role: "ADMIN" as UserRole },
  employee: { userId: randomUUID(), displayName: "Journal Employee", role: "EMPLOYEE" as UserRole },
};
const intent = (action: ProviderOperationAction = "PASSWORD_CHANGE"): ProviderOperationIntent => ({
  action, actor: auditActorFromProfile(profiles.employee), subject: auditSubjectFromProfile(profiles.employee),
  source: "APP", context: { browser: "CHROME", platform: "WINDOWS", ip: "203.0.113.1" },
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (body: unknown = { decision: "MARK_UNCERTAIN" }, origin = "http://local") => new Request("http://local/api/admin/provider-operations", {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
});
const inspect = (id: string) => getProviderOperation(prisma, profiles.owner.userId, id);
const resultKinds = ["PROVIDER_ACKNOWLEDGED", "PROVIDER_REJECTED", "OUTCOME_UNKNOWN"];
async function directIntent(value: ProviderOperationIntent) {
  return prisma.providerOperation.create({ data: {
    action: value.action, actorType: value.actor.type, actorId: value.actor.id, actorName: value.actor.name, actorRole: value.actor.role,
    subjectId: value.subject?.id, subjectName: value.subject?.name, subjectRole: value.subject?.role,
    source: value.source, context: value.context,
  } });
}
function faultDatabase(at: number, afterWrite = false): ProviderOperationDatabase {
  let calls = 0;
  return { async $transaction(work, options) {
    calls += 1;
    if (calls === at && !afterWrite) throw new Error("private database connection failure");
    return prisma.$transaction(async (tx) => {
      const result = await work(tx);
      if (calls === at) throw new Error("private post-insert failure");
      return result;
    }, options);
  } };
}

async function freshClient() {
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { default: pg } = await import("pg");
  return new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: process.env.PROVIDER_OPERATION_TEST_DATABASE_URL, max: 1 })) });
}

describe.runIf(Boolean(process.env.PROVIDER_OPERATION_TEST_DATABASE_URL))("provider operation journal on isolated PostgreSQL", () => {
  beforeAll(async () => {
    // CI's earlier suites may leave one Owner. This guarded disposable DB owns
    // all these synthetic fixtures; retained audit/journal rows are never reset.
    await prisma.userProfile.updateMany({ where: { role: "OWNER" }, data: { role: "EMPLOYEE" } });
    for (const profile of Object.values(profiles)) await prisma.userProfile.create({ data: profile });
  });
  beforeEach(async () => {
    vi.resetAllMocks();
    for (const profile of Object.values(profiles)) await prisma.userProfile.update({ where: { userId: profile.userId }, data: {
      displayName: profile.displayName, role: profile.role, isActive: true, authSyncPending: false,
    } });
    fixture.authorize.mockImplementation(async (requiredRole?: UserRole) => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: profiles.owner.userId } });
      return hasRequiredRole(profile.role, requiredRole) ? { id: profile.userId, ...profile } : Response.json({ error: "Denied" }, { status: 403, headers: { "Cache-Control": "no-store" } });
    });
    fixture.state.mockResolvedValue({ status: "anonymous" });
  });
  afterAll(async () => { await prisma.$disconnect(); });

  it("keeps the installed intent contract identical to TypeScript", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_provider_operation_contract() AS contract`;
    expect(row.contract).toEqual(PROVIDER_OPERATION_CONTRACT);
  });

  it.each(PROVIDER_OPERATION_ACTIONS)("commits %s intent and dispatch before invoking HTTP without a transaction/connection deadlock", async (action) => {
    const originalCount = await prisma.accountChangeLog.count();
    const response = await runProviderOperation(prisma, intent(action), async () => {
      // Uses the actual ONE-connection runtime pool. The HTTP boundary must not
      // hold a transaction or call into cookies while owning that connection.
      const row = await prisma.providerOperation.findFirstOrThrow({ where: { action }, orderBy: { createdAt: "desc" }, include: { observations: true } });
      expect(row.observations.map((item) => item.kind)).toEqual(["DISPATCH_STARTED"]);
      expect(row.actorId).toBe(profiles.employee.userId);
      return { error: null, data: { password: "private-provider-data", user_metadata: { role: "OWNER" } } };
    });
    expect(response).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED", journalRecorded: true });
    expect(await inspect(response.operationId)).toMatchObject({ state: "PROVIDER_ACKNOWLEDGED", completedChange: "NOT_ESTABLISHED" });
    expect(await prisma.accountChangeLog.count()).toBe(originalCount);
  });

  it("records unidentified recovery and explicit system resets without inventing a human", async () => {
    const recovery = await runProviderOperation(prisma, { ...intent("RECOVERY_REQUEST"), actor: unauthenticatedAuditActor(), subject: null }, async () => ({ error: null }));
    const reset = await runProviderOperation(prisma, { ...intent("PASSWORD_RESET"), actor: systemAuditActor("system:bootstrap-admin", "System / Account bootstrap"), source: "CLI" }, async () => ({ error: null }));
    expect(await inspect(recovery.operationId)).toMatchObject({ actor: { type: "UNAUTHENTICATED" }, subject: null });
    expect(await inspect(reset.operationId)).toMatchObject({ actor: { type: "SYSTEM", role: null }, source: "CLI" });
  });

  it.each([false, true])("never contacts the provider if intent persistence fails (after insert: %s)", async (afterWrite) => {
    const count = await prisma.providerOperation.count();
    const provider = vi.fn(async () => ({ error: null }));
    await expect(runProviderOperation(faultDatabase(1, afterWrite), intent(), provider)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    expect(await prisma.providerOperation.count()).toBe(count);
  });

  it("keeps committed intent when dispatch-marker persistence fails, without sending HTTP", async () => {
    const count = await prisma.providerOperation.count();
    const provider = vi.fn(async () => ({ error: null }));
    await expect(runProviderOperation(faultDatabase(2, true), intent(), provider)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    expect(await prisma.providerOperation.count()).toBe(count + 1);
    const row = await prisma.providerOperation.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    expect(await inspect(row.id)).toMatchObject({ state: "PREPARED", unfinished: true });
  });

  it.each([false, true])("preserves acknowledged HTTP outcomes when result persistence fails (after insert: %s)", async (afterWrite) => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const provider = vi.fn(async () => ({ error: null }));
      const result = await runProviderOperation(faultDatabase(3, afterWrite), intent(), provider);
      expect(result).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED", journalRecorded: false });
      expect(provider).toHaveBeenCalledOnce();
      expect(await inspect(result.operationId)).toMatchObject({ state: "IN_FLIGHT", unfinished: true, completedChange: "NOT_ESTABLISHED" });
      expect(diagnostic.mock.calls).toEqual([["[audit] Provider operation result could not be recorded."]]);
    } finally { diagnostic.mockRestore(); }
  });

  it("reports uncertainty with a fixed secret-free diagnostic and keeps the journal unresolved", async () => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const invoke = vi.fn(async () => { throw new Error("private-provider-token password cookie"); });
      const result = await runProviderOperation(prisma, intent(), invoke);
      expect(result).toMatchObject({ providerOutcome: "OUTCOME_UNKNOWN", journalRecorded: true });
      expect(invoke).toHaveBeenCalledOnce();
      expect(await inspect(result.operationId)).toMatchObject({ state: "OUTCOME_UNKNOWN", unfinished: true, completedChange: "NOT_ESTABLISHED" });
      expect(diagnostic.mock.calls).toEqual([["[audit] Provider operation outcome is unknown; inspect the operation journal."]]);
      expect(JSON.stringify(diagnostic.mock.calls)).not.toMatch(/private-provider-token|password|cookie/);
    } finally { diagnostic.mockRestore(); }
  });

  it("retains PREPARED and interrupted IN_FLIGHT records across a fresh client and permits explicit uncertainty review", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    await prisma.providerOperationObservation.create({ data: { operationId: id, kind: "DISPATCH_STARTED" } });
    const restarted = await freshClient();
    try { expect(await getProviderOperation(restarted, profiles.owner.userId, id)).toMatchObject({ state: "IN_FLIGHT" }); }
    finally { await restarted.$disconnect(); }
    expect(await reviewInterruptedProviderOperation(prisma, profiles.owner.userId, id)).toMatchObject({ state: "OUTCOME_UNKNOWN", unfinished: true });
    const provider = vi.fn(async () => ({ error: null }));
    await expect(invokeProviderOperation(prisma, id, provider)).rejects.toMatchObject({ code: "ALREADY_DISPATCHED" });
    expect(provider).not.toHaveBeenCalled();
  });

  it("leaves timed-out requests uncertain even if the provider completes afterward", async () => {
    let complete!: (response: unknown) => void;
    let signal: AbortSignal | undefined;
    const provider = vi.fn((input: AbortSignal) => { signal = input; return new Promise<unknown>((resolve) => { complete = resolve; }); });
    const result = await runProviderOperation(prisma, intent(), provider, 5);
    expect(result.providerOutcome).toBe("OUTCOME_UNKNOWN");
    expect(signal?.aborted).toBe(true);
    complete({ error: null });
    await Promise.resolve();
    expect(await inspect(result.operationId)).toMatchObject({ state: "OUTCOME_UNKNOWN", observations: expect.arrayContaining([
      expect.objectContaining({ kind: "OUTCOME_UNKNOWN", reasonCode: "TIMEOUT" }),
    ]) });
    expect(provider).toHaveBeenCalledOnce();
    await expect(invokeProviderOperation(prisma, result.operationId, provider)).rejects.toThrow();
    expect(provider).toHaveBeenCalledOnce();
  });

  it("records TIMEOUT when aborting the call also rejects its promise", async () => {
    const result = await runProviderOperation(prisma, intent(), (signal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("private abort failure")));
    }), 5);
    expect((await inspect(result.operationId))?.observations.at(-1)?.reasonCode).toBe("TIMEOUT");
  });

  it.each([
    [{ error: { code: "weak_password", status: 422, message: "private-password" } }, "PROVIDER_REJECTED", "PROVIDER_REJECTED"],
    [{ error: { code: "email_exists", status: 400 } }, "PROVIDER_REJECTED", "PROVIDER_REJECTED"],
    [{ error: { status: 429 } }, "PROVIDER_REJECTED", "THROTTLED"],
    [{ error: { code: "over_email_send_rate_limit" } }, "PROVIDER_REJECTED", "THROTTLED"],
    [{ error: { status: 503, code: "weak_password" } }, "OUTCOME_UNKNOWN", "PROVIDER_UNAVAILABLE"],
    [{ error: { status: 408 } }, "OUTCOME_UNKNOWN", "TIMEOUT"],
    [{ error: { status: 400, code: "unrecognized_code", message: "private-exception" } }, "OUTCOME_UNKNOWN", "UNRECOGNIZED_RESPONSE"],
    [{ error: { status: "503", code: "weak_password" } }, "OUTCOME_UNKNOWN", "UNRECOGNIZED_RESPONSE"],
    [{ error: { status: NaN, code: "weak_password" } }, "OUTCOME_UNKNOWN", "UNRECOGNIZED_RESPONSE"],
    [null, "OUTCOME_UNKNOWN", "UNRECOGNIZED_RESPONSE"],
    [{ data: { user: { id: profiles.employee.userId } } }, "OUTCOME_UNKNOWN", "UNRECOGNIZED_RESPONSE"],
  ])("distinguishes provider response %# without storing raw data", async (response, kind, reason) => {
    const result = await runProviderOperation(prisma, intent(), async () => response);
    const record = await inspect(result.operationId);
    expect(record).toMatchObject({ state: kind, completedChange: "NOT_ESTABLISHED" });
    expect(record?.observations.find((item) => resultKinds.includes(item.kind))).toMatchObject({ reasonCode: reason });
    expect(JSON.stringify(record)).not.toMatch(/private-password|private-exception|weak_password|unrecognized_code/);
  });

  it.each(["synchronous", "asynchronous"])("captures %s provider interruption as unknown without exception text", async (kind) => {
    const result = await runProviderOperation(prisma, intent(), kind === "synchronous" ? () => { throw new Error("private-provider-exception"); } : async () => { throw new Error("private-provider-exception"); });
    expect(result.providerOutcome).toBe("OUTCOME_UNKNOWN");
    expect(JSON.stringify(await inspect(result.operationId))).not.toContain("private-provider-exception");
  });

  it("allows exactly one concurrent dispatch for the same durable intent", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    const provider = vi.fn(async () => ({ error: null }));
    const attempts = await Promise.allSettled([invokeProviderOperation(prisma, id, provider), invokeProviderOperation(prisma, id, provider)]);
    expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(provider).toHaveBeenCalledOnce();
    expect((await inspect(id))?.observations).toHaveLength(2);
  });

  it("guards simultaneous dispatch across independent runtime connections in PostgreSQL", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    const clients = await Promise.all([freshClient(), freshClient()]);
    const provider = vi.fn(async () => ({ error: null }));
    try {
      const attempts = await Promise.allSettled(clients.map((client) => invokeProviderOperation(client, id, provider)));
      expect(attempts.filter((item) => item.status === "fulfilled")).toHaveLength(1);
      expect(provider).toHaveBeenCalledOnce();
      expect((await inspect(id))?.observations).toHaveLength(2);
    } finally { await Promise.all(clients.map((client) => client.$disconnect())); }
  });

  it("serializes concurrent administrative review and keeps the original reviewer snapshot", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    const clients = await Promise.all([freshClient(), freshClient(), freshClient()]);
    try { await Promise.all(clients.map((client) => reviewInterruptedProviderOperation(client, profiles.owner.userId, id))); }
    finally { await Promise.all(clients.map((client) => client.$disconnect())); }
    await prisma.userProfile.update({ where: { userId: profiles.owner.userId }, data: { displayName: "Changed Owner name" } });
    const record = await inspect(id);
    expect(record?.observations).toHaveLength(1);
    expect(record?.observations[0]).toMatchObject({ reviewer: { name: "Journal Owner", role: "OWNER" }, kind: "INTERRUPTION_REVIEWED" });
    expect(record?.actor).toMatchObject({ name: "Journal Employee", role: "EMPLOYEE" });
    await expect(invokeProviderOperation(prisma, id, vi.fn())).rejects.toMatchObject({ code: "ALREADY_DISPATCHED" });
  });

  it("records a real late response after an in-flight review without losing the review or inferring completion", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    let respond!: (response: unknown) => void;
    let began!: () => void;
    const started = new Promise<void>((resolve) => { began = resolve; });
    const running = invokeProviderOperation(prisma, id, () => { began(); return new Promise((resolve) => { respond = resolve; }); });
    await started;
    await reviewInterruptedProviderOperation(prisma, profiles.owner.userId, id);
    respond({ error: null });
    expect(await running).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED" });
    const record = await inspect(id);
    expect(record).toMatchObject({ state: "PROVIDER_ACKNOWLEDGED", completedChange: "NOT_ESTABLISHED" });
    expect(record?.observations.map((item) => item.kind)).toEqual(["DISPATCH_STARTED", "INTERRUPTION_REVIEWED", "PROVIDER_ACKNOWLEDGED"]);
  });

  it("refuses review of an acknowledged/rejected operation", async () => {
    for (const response of [{ error: null }, { error: { code: "weak_password" } }]) {
      const result = await runProviderOperation(prisma, intent(), async () => response);
      await expect(reviewInterruptedProviderOperation(prisma, profiles.owner.userId, result.operationId)).rejects.toMatchObject({ code: "SETTLED" });
    }
  });

  it("does not settle or attribute a timed-out operation using nearby provider activity for the same account", async () => {
    const result = await runProviderOperation(prisma, intent(), async () => new Promise(() => {}), 5);
    const sourceId = randomUUID();
    await prisma.providerTransactionReference.create({ data: { source: "AUTH_AUDIT_ENTRY", sourceId } });
    await writeAuditEvent(prisma, { action: "PASSWORD_CHANGED", actor: systemAuditActor("system:supabase", "System / Supabase"),
      subject: auditSubjectFromProfile(profiles.employee), target: { type: "ACCOUNT", id: profiles.employee.userId, name: null, reference: null },
      source: "SUPABASE", outcome: "SUCCESS", details: { changed: true } });
    expect(await inspect(result.operationId)).toMatchObject({ state: "OUTCOME_UNKNOWN", completedChange: "NOT_ESTABLISHED", actor: { id: profiles.employee.userId } });
  });

  it.each(["password", "otp", "token", "cookie", "requestBody", "providerException"])("rejects secret field %s in TypeScript and direct SQL", async (field) => {
    const invalid = { ...intent(), context: { ...intent().context, [field]: "private-value" } };
    const provider = vi.fn();
    await expect(runProviderOperation(prisma, invalid, provider)).rejects.toThrow();
    await expect(directIntent(invalid)).rejects.toThrow("Invalid provider operation payload");
    expect(provider).not.toHaveBeenCalled();
  });

  it("rejects invalid identity/source/IP and out-of-order or contradictory SQL observations", async () => {
    for (const value of [
      { ...intent(), actor: { ...intent().actor, id: "invalid-identity" } },
      { ...intent(), context: { ip: "127.1" } },
      { ...intent(), subject: null },
    ]) await expect(directIntent(value as ProviderOperationIntent)).rejects.toThrow();
    const id = await prepareProviderOperation(prisma, intent());
    await expect(prisma.providerOperationObservation.create({ data: { operationId: id, kind: "PROVIDER_ACKNOWLEDGED" } })).rejects.toThrow();
    await prisma.providerOperationObservation.create({ data: { operationId: id, kind: "DISPATCH_STARTED" } });
    await expect(prisma.providerOperationObservation.create({ data: { operationId: id, kind: "PROVIDER_ACKNOWLEDGED", reasonCode: "TIMEOUT" } })).rejects.toThrow();
    await prisma.providerOperationObservation.create({ data: { operationId: id, kind: "PROVIDER_REJECTED", reasonCode: "PROVIDER_REJECTED" } });
    await expect(prisma.providerOperationObservation.create({ data: { operationId: id, kind: "OUTCOME_UNKNOWN", reasonCode: "TIMEOUT" } })).rejects.toThrow();
  });

  it("retains intent snapshots after profile changes/removal", async () => {
    const removed = await prisma.userProfile.create({ data: { userId: randomUUID(), displayName: "Removed account", role: "EMPLOYEE" } });
    const id = await prepareProviderOperation(prisma, { ...intent(), actor: auditActorFromProfile(removed), subject: auditSubjectFromProfile(removed) });
    await prisma.userProfile.update({ where: { userId: removed.userId }, data: { displayName: "Later name", role: "ADMIN" } });
    // This disposable account has no dependent domain data or audit FK. The
    // guarded test database needs no shared-data backup/recovery operation.
    await prisma.userProfile.delete({ where: { userId: removed.userId } });
    expect(await inspect(id)).toMatchObject({ actor: { name: "Removed account", role: "EMPLOYEE" }, subject: { name: "Removed account", role: "EMPLOYEE" } });
  });

  it.each(["admin", "employee"] as const)("denies %s all journal reads/counts/details and recovery in the service", async (key) => {
    const id = await prepareProviderOperation(prisma, intent());
    const viewer = profiles[key].userId;
    await expect(listProviderOperations(prisma, viewer, parseProviderOperationQuery(new URLSearchParams()))).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(getProviderOperation(prisma, viewer, id)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(reviewInterruptedProviderOperation(prisma, viewer, id)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect((await inspect(id))?.observations).toHaveLength(0);
  });

  it.each(["disabled", "pending", "demoted"])("rechecks a %s Owner despite a stale authenticated response", async (condition) => {
    const id = await prepareProviderOperation(prisma, intent());
    fixture.authorize.mockResolvedValue({ id: profiles.owner.userId, role: "OWNER", displayName: "Stale Owner" });
    await prisma.userProfile.update({ where: { userId: profiles.owner.userId }, data:
      condition === "disabled" ? { role: "ADMIN", isActive: false } : condition === "pending" ? { authSyncPending: true } : { role: "ADMIN" } });
    const list = await listRoute(new Request("http://local/api/admin/provider-operations"));
    const detail = await detailRoute(new Request("http://local"), params(id));
    const recover = await recoveryRoute(request(), params(id));
    for (const response of [list, detail, recover]) {
      expect(response.status).toBe(403);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(await prisma.providerOperationObservation.count({ where: { operationId: id } })).toBe(0);
  });

  it("requires completed app authentication for every route and preserves no-store responses", async () => {
    for (const status of [401, 403]) {
      fixture.authorize.mockResolvedValue(Response.json({ error: "Denied" }, { status, headers: { "Cache-Control": "no-store" } }));
      const id = randomUUID();
      for (const response of [await listRoute(new Request("http://local")), await detailRoute(new Request("http://local"), params(id)), await recoveryRoute(request(), params(id))]) {
        expect(response.status).toBe(status);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
      }
    }
  });

  it("exposes paginated Owner-only inspection and a same-origin explicit uncertainty review", async () => {
    const id = await prepareProviderOperation(prisma, intent("EMAIL_CHANGE_REQUEST"));
    const list = await listRoute(new Request("http://local/api/admin/provider-operations?action=EMAIL_CHANGE_REQUEST&pageSize=1"));
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ pageSize: 1, items: [expect.objectContaining({ id, state: "PREPARED" })] });
    const detail = await detailRoute(new Request("http://local"), params(id));
    expect(await detail.json()).toMatchObject({ operation: { id, completedChange: "NOT_ESTABLISHED" } });
    const denied = await recoveryRoute(request(undefined, "https://untrusted.invalid"), params(id));
    expect(denied.status).toBe(403);
    const recovery = await recoveryRoute(request(), params(id));
    expect(recovery.status).toBe(200);
    expect(await recovery.json()).toMatchObject({ operation: { state: "OUTCOME_UNKNOWN", unfinished: true } });
    for (const response of [list, detail, denied, recovery]) expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("excludes acknowledged/rejected responses from unfinished inspection and counts, retaining unknowns", async () => {
    const before = await listProviderOperations(prisma, profiles.owner.userId, { scope: "UNFINISHED", page: 1, pageSize: 50 });
    for (const response of [{ error: null }, { error: { code: "weak_password" } }, { error: { status: 503 } }]) {
      await runProviderOperation(prisma, intent(), async () => response);
    }
    const after = await listProviderOperations(prisma, profiles.owner.userId, { scope: "UNFINISHED", page: 1, pageSize: 50 });
    expect(after.totalCount).toBe(before.totalCount + 1);
    expect(after.items.every((item) => item.unfinished)).toBe(true);
  });

  it.each([{ decision: "RETRY" }, { decision: "SUCCESS" }, { decision: "MARK_UNCERTAIN", password: "private-value" }, null])("rejects unsafe recovery body %#", async (body) => {
    const id = await prepareProviderOperation(prisma, intent());
    const response = await recoveryRoute(request(body), params(id));
    expect(response.status).toBe(400);
    expect((await inspect(id))?.state).toBe("PREPARED");
  });

  it("treats malformed/missing IDs alike and validates query inputs with fixed messages", async () => {
    const missing = await detailRoute(new Request("http://local"), params(randomUUID()));
    const invalid = await detailRoute(new Request("http://local"), params("private-invalid-id"));
    expect(missing.status).toBe(404);
    expect(await invalid.json()).toEqual(await missing.json());
    const response = await listRoute(new Request("http://local?password=private-value"));
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).not.toContain("private-value");
  });

  it("blocks browser roles, retains RLS after accidental grants, and permits restricted server append/read", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    for (const role of ["anon", "authenticated"]) {
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.providerOperation.findUnique({ where: { id } });
      })).rejects.toThrow();
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`GRANT SELECT, INSERT ON public."ProviderOperation", public."ProviderOperationObservation", public."ProviderTransactionReference" TO ${role}`);
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        expect(await tx.providerOperation.count()).toBe(0);
        expect(await tx.providerOperationObservation.count()).toBe(0);
        expect(await tx.providerTransactionReference.count()).toBe(0);
        await tx.providerOperationObservation.create({ data: { operationId: id, kind: "DISPATCH_STARTED" } });
      })).rejects.toThrow(); // whole transaction rolls back its accidental grants
    }
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE service_role`;
      expect(await tx.providerOperation.findUnique({ where: { id } })).not.toBeNull();
      await tx.providerOperationObservation.create({ data: { operationId: id, kind: "DISPATCH_STARTED" } });
    });
  });

  it("protects transaction references from app writes, even after an accidental server INSERT grant", async () => {
    const sourceId = randomUUID();
    for (const grant of [false, true]) {
      await expect(prisma.$transaction(async (tx) => {
        if (grant) await tx.$executeRaw`GRANT INSERT ON public."ProviderTransactionReference" TO service_role`;
        await tx.$executeRaw`SET LOCAL ROLE service_role`;
        await tx.providerTransactionReference.create({ data: { source: "AUTH_AUDIT_ENTRY", sourceId } });
      })).rejects.toThrow();
    }
    const record = await prisma.$transaction(async (tx) => {
      const [nativeTx] = await tx.$queryRaw<{ id: string }[]>`SELECT pg_current_xact_id()::text AS id`;
      const row = await tx.providerTransactionReference.create({ data: { source: "AUTH_AUDIT_ENTRY", sourceId } });
      expect(row.providerTransactionId).toBe(nativeTx.id);
      return row;
    });
    await expect(prisma.providerTransactionReference.create({ data: { source: "AUTH_AUDIT_ENTRY", sourceId } })).rejects.toThrow();
    await expect(prisma.providerTransactionReference.create({ data: { source: "AUTH_USER_CHANGE", sourceId: randomUUID(), providerTransactionId: record.providerTransactionId } })).rejects.toThrow("originate in this transaction");
  });

  it("records a privileged replay transaction without inventing the original provider transaction", async () => {
    const row = await prisma.providerTransactionReference.create({ data: { source: "AUTH_AUDIT_ENTRY", sourceId: randomUUID(), capture: "ADMIN_REPLAY" } });
    expect(row.providerTransactionId).toBeNull();
    expect(row.captureTransactionId).toMatch(/^[1-9][0-9]*$/);
    await expect(prisma.providerTransactionReference.create({ data: {
      source: "AUTH_AUDIT_ENTRY", sourceId: randomUUID(), capture: "ADMIN_REPLAY", providerTransactionId: row.captureTransactionId,
    } })).rejects.toThrow("cannot invent an original");
    await expect(prisma.providerTransactionReference.create({ data: {
      source: "AUTH_AUDIT_ENTRY", sourceId: randomUUID(), captureTransactionId: row.captureTransactionId,
    } })).rejects.toThrow("originate in this transaction");
  });

  it("rejects UPDATE, DELETE, and TRUNCATE for all journal tables", async () => {
    const id = await prepareProviderOperation(prisma, intent());
    const observation = await prisma.providerOperationObservation.create({ data: { operationId: id, kind: "DISPATCH_STARTED" } });
    const reference = await prisma.providerTransactionReference.create({ data: { source: "AUTH_USER_CHANGE", sourceId: randomUUID() } });
    for (const [table, rowId] of [["ProviderOperation", id], ["ProviderOperationObservation", observation.id], ["ProviderTransactionReference", reference.id]]) {
      for (const sql of [`UPDATE public."${table}" SET "createdAt" = NOW() WHERE id = $1::uuid`, `DELETE FROM public."${table}" WHERE id = $1::uuid`]) {
        await expect(prisma.$executeRawUnsafe(sql, rowId)).rejects.toThrow("append-only");
      }
      // FK dependencies are explicitly included in the disposable transaction;
      // protections fire before any rows can be removed, including via CASCADE.
      await expect(prisma.$executeRawUnsafe(`TRUNCATE public."${table}" CASCADE`)).rejects.toThrow("append-only");
    }
  });

  it("uses database UTC statement timestamps rather than caller-supplied or session-zone times", async () => {
    const row = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Manila'`;
      return tx.providerTransactionReference.create({ data: { source: "AUTH_USER_CHANGE", sourceId: randomUUID(), createdAt: new Date("2000-01-01") } });
    });
    expect(Math.abs(row.createdAt.getTime() - Date.now())).toBeLessThan(5000);
  });
});
