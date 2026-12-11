import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentPasswordResult } from "./verify-password";

type Browser = { values: Map<string, string>; cookieFailure: "" | "WRITE" | "SESSION_WRITE" | "CLEAR" };
type Code = { userId: string; challenge: string; method: string; used: boolean };
type Token = { userId: string; stage: "partial" | "final" | "recovery"; used: boolean };
const fixture = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return { context: new AsyncLocalStorage<Browser>(), codes: new Map<string, Code>(), tokens: new Map<string, Token>(),
    mode: "", passwordStatus: "ACCEPTED" as CurrentPasswordResult["status"], timeoutMs: 10_000,
    calls: [] as { path: string; method: string }[], dispatchSeen: false, lastCode: "", lastRedirect: "", pool: null as pg.Pool | null };
});
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => {
  const browser = fixture.context.getStore()!;
  return {
    get: (name: string) => browser.values.has(name) ? { value: browser.values.get(name)! } : undefined,
    getAll: () => Array.from(browser.values, ([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      if (browser.cookieFailure === "WRITE" && value && name !== "roofing-login" ||
          browser.cookieFailure === "SESSION_WRITE" && value && /-auth-token(?:\.\d+)?$/.test(name) || browser.cookieFailure === "CLEAR" && !value) {
        throw new Error("private cookie exception");
      }
      browser.values.set(name, value);
    },
  };
} }));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://phase7.supabase.invalid", publishableKey: "phase7-public-key" }) }));
vi.mock("@/lib/auth/verify-password", async (original) => ({
  ...await original<typeof import("./verify-password")>(), verifyCurrentPassword: async () => ({ status: fixture.passwordStatus }),
}));
vi.mock("@/lib/auth/provider-operations", async (original) => {
  const actual = await original<typeof import("./provider-operations")>();
  return { ...actual, runProviderOperation: (...args: Parameters<typeof actual.runProviderOperation>) =>
    actual.runProviderOperation(args[0], args[1], args[2], fixture.timeoutMs) };
});
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.CREDENTIAL_FLOW_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const target = new URL(connectionString);
  if (target.hostname !== "127.0.0.1" ||
      !(/^\/roofing_credential_review_[a-f0-9]{8}$/.test(target.pathname) || process.env.CI === "true" && target.pathname === "/ci")) {
    throw new Error("Credential flow tests require an isolated loopback database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 1 })) }) };
});

import { prisma } from "@/lib/prisma";
import { POST as forgot } from "../../app/api/auth/forgot-password/route";
import { POST as reset } from "../../app/api/auth/reset-password/route";
import { PATCH as changePassword } from "../../app/api/auth/password/route";
import { PATCH as changeEmail } from "../../app/api/auth/email/route";
import { GET as callback } from "../../app/auth/callback/route";
import { createMutationClient } from "@/lib/supabase/server";
import { getLoginState, newLoginToken, hashLoginToken, writeLoginCookie } from "./login-session";
import { requireApiUser } from "./index";

const newPassword = "Phase7-new-password2!";
const passwordBody = { password: newPassword, confirmPassword: newPassword, currentPassword: "Phase7-current-password1!" };
const request = (path: string, body: unknown, origin = "http://local", method = "POST") => new Request(`http://local/api/auth/${path}`, {
  method, headers: { origin, "content-type": "application/json", "user-agent": "Chrome/100 Windows" }, body: JSON.stringify(body),
});
const browser = (): Browser => ({ values: new Map(), cookieFailure: "" });
const inBrowser = <T>(target: Browser, work: () => T) => fixture.context.run(target, work);
const json = (body: unknown, status = 200) => Response.json(body, { status });
let profile: Awaited<ReturnType<typeof account>>;
let eventIds: string[];
let operationIds: string[];

async function account() {
  const userId = randomUUID();
  await prisma.$executeRaw`INSERT INTO auth.users (id, email, encrypted_password) VALUES (${userId}::uuid, ${userId + "@example.invalid"}, 'synthetic-old-storage')`;
  return prisma.userProfile.create({ data: { userId, displayName: "Credential Employee", role: "EMPLOYEE" } });
}
async function user(userId: string) {
  const { rows } = await fixture.pool!.query<{ email: string; email_change: string | null }>("SELECT email, email_change FROM auth.users WHERE id=$1", [userId]);
  return { id: userId, email: rows[0].email, new_email: rows[0].email_change ?? undefined,
    aud: "authenticated", role: "authenticated", created_at: new Date().toISOString(), app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {} };
}
async function session(userId: string, method = "password", sid = randomUUID()) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const access = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: userId, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600,
    iat: Math.floor(Date.now() / 1000), session_id: sid, amr: [{ method, timestamp: Math.floor(Date.now() / 1000) }] })}.synthetic-signature`;
  return { access_token: access, refresh_token: "private-phase7-refresh-token", token_type: "bearer", expires_in: 3600, user: await user(userId) };
}
async function installed(target: Browser, purpose: "LOGIN" | "RECOVERY" = "LOGIN") {
  return inBrowser(target, async () => {
    const sid = randomUUID();
    const providerSession = await session(profile.userId, purpose === "RECOVERY" ? "recovery" : "password", sid);
    const mutation = await createMutationClient();
    expect((await mutation.client.auth.setSession(providerSession)).error).toBeNull();
    const token = newLoginToken();
    const grant = await prisma.loginSession.create({ data: {
      userId: profile.userId, authVersion: profile.authVersion, role: profile.role, email: providerSession.user.email,
      supabaseSessionId: sid, tokenHash: hashLoginToken(token), purpose, expiresAt: new Date(Date.now() + 600_000),
      passwordVerifiedAt: purpose === "LOGIN" ? new Date() : null, verifiedAt: purpose === "LOGIN" ? new Date() : null,
    } });
    await writeLoginCookie(token, grant);
    return grant;
  });
}
async function native(client: pg.PoolClient, userId: string, action: string) {
  await client.query("INSERT INTO auth.audit_log_entries (id, payload, created_at) VALUES ($1, $2::json, NOW())", [randomUUID(), JSON.stringify({ actor_id: userId, action, log_type: "user" })]);
}
async function providerTransaction(work: (client: pg.PoolClient) => Promise<void>) {
  const client = await fixture.pool!.connect();
  try { await client.query("BEGIN"); await client.query("SET LOCAL statement_timeout='2s'"); await work(client); await client.query("COMMIT"); }
  catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
function pending(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    if (signal?.aborted) reject(new Error("private aborted provider call"));
    else signal?.addEventListener("abort", () => reject(new Error("private aborted provider call")), { once: true });
  });
}

// Actual installed Supabase JS/SSR implement PKCE, SDK processing and cookies.
// Only HTTP is replaced. Provider writes use a second real PostgreSQL connection
// so holding the application's single connection/locks would fail this suite.
const providerFetch: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://phase7.supabase.invalid") throw new Error("Unexpected test network target.");
  const method = (init?.method ?? "GET").toUpperCase();
  fixture.calls.push({ path: url.pathname, method });
  const raw: unknown = init?.body ? JSON.parse(String(init.body)) : {};
  const body = raw as Record<string, string>;
  const headers = new Headers(init?.headers);
  const token = headers.get("authorization")?.replace(/^Bearer /, "");
  const userId = token?.includes(".") ? JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).sub as string : undefined;
  if (url.pathname === "/auth/v1/logout") return fixture.mode === "LOGOUT_FAILURE" ? json({ code: "unexpected_failure" }, 503) : json({});
  if (url.pathname === "/auth/v1/user" && method === "GET") return userId ? json(await user(userId)) : json({ code: "bad_jwt" }, 401);
  if (url.pathname === "/auth/v1/token") {
    const code = fixture.codes.get(body.auth_code);
    if (!code || code.used || code.challenge !== createHash("sha256").update(body.code_verifier ?? "").digest("base64url")) return json({ code: "bad_code_verifier" }, 400);
    code.used = true;
    return json(await session(code.userId, code.method));
  }
  if (url.pathname === "/auth/v1/verify") {
    const selected = fixture.tokens.get(body.token_hash);
    if (!selected || selected.used) return json({ code: "otp_expired" }, 403);
    selected.used = true;
    if (selected.stage === "partial") {
      await fixture.pool!.query("UPDATE auth.users SET email_change_confirm_status=1 WHERE id=$1", [selected.userId]);
      return json({ msg: "Confirmation link accepted. Please proceed to confirm link sent to the other email", code: "200" });
    }
    if (selected.stage === "final") await fixture.pool!.query("UPDATE auth.users SET email=email_change, email_change='', email_change_confirm_status=0 WHERE id=$1", [selected.userId]);
    return json(await session(selected.userId, selected.stage === "recovery" ? "recovery" : "email_change"));
  }
  const { rows: markers } = await fixture.pool!.query(`SELECT o.kind FROM public."ProviderOperationObservation" o
    JOIN public."ProviderOperation" p ON p.id=o."operationId" WHERE NOT(p.id=ANY($1::uuid[]))`, [operationIds]);
  fixture.dispatchSeen = markers.some((row) => row.kind === "DISPATCH_STARTED");
  expect(fixture.dispatchSeen).toBe(true);
  if (fixture.mode === "REJECTED") return json({ code: "weak_password", message: "private provider exception" }, 422);
  if (fixture.mode === "THROTTLED") return json({ code: "over_request_rate_limit" }, 429);
  if (fixture.mode === "EMAIL_EXISTS") return json({ code: "email_exists" }, 422);
  if (fixture.mode === "UNAVAILABLE") return json({ code: "unexpected_failure", message: "private provider exception" }, 503);
  if (fixture.mode === "TIMEOUT_BEFORE") return pending(init?.signal);
  if (url.pathname === "/auth/v1/recover") {
    fixture.lastRedirect = url.searchParams.get("redirect_to") ?? "";
    const { rows } = await fixture.pool!.query<{ id: string }>("SELECT id FROM auth.users WHERE email=$1", [body.email]);
    if (rows[0]) {
      await providerTransaction((client) => native(client, rows[0].id, "user_recovery_requested"));
      fixture.lastCode = randomUUID();
      fixture.codes.set(fixture.lastCode, { userId: rows[0].id, method: "recovery", challenge: body.code_challenge, used: false });
    }
    return json({});
  }
  if (url.pathname === "/auth/v1/user" && method === "PUT" && userId) {
    if (body.password) await providerTransaction(async (client) => {
      if (fixture.mode === "CANONICAL_FAILURE") await client.query("SELECT set_config('roofing.phase7.fault', 'PASSWORD_CHANGED', true)");
      await native(client, userId, "user_updated_password");
      await client.query("UPDATE auth.users SET encrypted_password=$1 WHERE id=$2", [createHash("sha256").update(body.password).digest("hex"), userId]);
    }).catch(() => { throw new Error("private provider transaction failure"); });
    else {
      await fixture.pool!.query("UPDATE auth.users SET email_change=$1, email_change_confirm_status=0 WHERE id=$2", [body.email, userId]);
      fixture.lastCode = randomUUID();
      fixture.codes.set(fixture.lastCode, { userId, method: "email_change", challenge: body.code_challenge, used: false });
    }
    if (fixture.mode === "TIMEOUT_AFTER") return pending(init?.signal);
    if (fixture.mode === "MALFORMED_AFTER") return new Response("invalid-json", { status: 200 });
    return json({ user: await user(userId) });
  }
  throw new Error("Unhandled test provider endpoint.");
};

async function operations() { return prisma.providerOperation.findMany({ where: { id: { notIn: operationIds } }, include: { observations: { orderBy: { createdAt: "asc" } } } }); }
async function events(action?: string) { return prisma.accountChangeLog.findMany({ where: { id: { notIn: eventIds }, ...(action ? { action } : {}) } }); }
const passwordCalls = () => fixture.calls.filter((call) => call.path === "/auth/v1/user" && call.method === "PUT");
const emailRequest = async () => request("email", { email: "new@example.invalid", confirmationEmail: "new@example.invalid", currentPassword: passwordBody.currentPassword,
  confirmed: true, expectedUpdatedAt: profile.updatedAt.toISOString() }, "http://local", "PATCH");

describe.runIf(Boolean(process.env.CREDENTIAL_FLOW_TEST_DATABASE_URL))("Phase 7 credential flows on isolated PostgreSQL", () => {
  beforeAll(async () => {
    fixture.pool = new pg.Pool({ connectionString: process.env.CREDENTIAL_FLOW_TEST_DATABASE_URL, max: 4 });
    await prisma.$executeRawUnsafe(`CREATE FUNCTION public.roofing_phase7_fault() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF COALESCE(to_jsonb(NEW)->>'action', to_jsonb(NEW)->>'kind') = current_setting('roofing.phase7.fault', true) THEN
        RAISE EXCEPTION 'Simulated persistence failure.'; END IF; RETURN NEW; END $$`);
    for (const table of ["ProviderOperation", "ProviderOperationObservation", "AccountChangeLog"]) {
      await prisma.$executeRawUnsafe(`CREATE TRIGGER phase7_fault BEFORE INSERT ON public."${table}" FOR EACH ROW EXECUTE FUNCTION public.roofing_phase7_fault()`);
    }
  });
  beforeEach(async () => {
    fixture.calls = []; fixture.codes.clear(); fixture.tokens.clear(); fixture.mode = ""; fixture.lastRedirect = "";
    fixture.passwordStatus = "ACCEPTED"; fixture.timeoutMs = 10_000; fixture.dispatchSeen = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", providerFetch);
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', '', false)`;
    profile = await account();
    eventIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map((row) => row.id);
    operationIds = (await prisma.providerOperation.findMany({ select: { id: true } })).map((row) => row.id);
  });
  afterEach(async () => { await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', '', false)`; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  afterAll(async () => {
    for (const table of ["ProviderOperation", "ProviderOperationObservation", "AccountChangeLog"]) await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS phase7_fault ON public."${table}"`);
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS public.roofing_phase7_fault()");
    await prisma.$disconnect(); await fixture.pool?.end();
  });

  it("keeps valid recovery responses identical for known, missing, disabled, rejected, unavailable and timed-out identities", async () => {
    const replies = [];
    for (const [email, mode] of [[profile.userId + "@example.invalid", ""], ["missing@example.invalid", ""], [profile.userId + "@example.invalid", "REJECTED"],
      [profile.userId + "@example.invalid", "UNAVAILABLE"], [profile.userId + "@example.invalid", "TIMEOUT_BEFORE"]]) {
      fixture.mode = mode; fixture.timeoutMs = 100;
      const response = await inBrowser(browser(), () => forgot(request("forgot-password", { email })));
      replies.push({ status: response.status, body: await response.json(), cache: response.headers.get("cache-control") });
    }
    await prisma.userProfile.update({ where: { userId: profile.userId }, data: { isActive: false } });
    fixture.mode = "";
    const disabled = await inBrowser(browser(), () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    replies.push({ status: disabled.status, body: await disabled.json(), cache: disabled.headers.get("cache-control") });
    for (const reply of replies) expect(reply).toEqual(replies[0]);
    expect(replies[0]).toMatchObject({ status: 202, cache: "no-store" });
    expect(JSON.stringify(replies)).not.toContain("operationId");
    expect((await operations()).map((row) => row.subjectId)).toEqual(Array(6).fill(null));
    expect(await events("PASSWORD_RESET")).toHaveLength(0);
  });

  it.each([null, { email: "bad" }, { email: "x".repeat(255) + "@example.invalid" }, { email: "ok@example.invalid", actorId: "forged" }])("validates recovery input %s before journal/provider work", async (body) => {
    expect((await inBrowser(browser(), () => forgot(request("forgot-password", body)))).status).toBe(400);
    expect(await operations()).toHaveLength(0); expect(fixture.calls).toHaveLength(0);
  });

  it("rejects cross-origin recovery and preserves the trusted callback origin", async () => {
    expect((await inBrowser(browser(), () => forgot(request("forgot-password", { email: "ok@example.invalid" }, "https://evil.invalid")))).status).toBe(403);
    expect(fixture.calls).toHaveLength(0);
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://evil.invalid");
    const target = browser();
    await inBrowser(target, () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    expect(Array.from(target.values.keys()).some((name) => name.includes("code-verifier"))).toBe(true);
    expect(new URL(fixture.lastRedirect).origin).toBe("http://local");
    expect(new URL(fixture.lastRedirect).pathname).toBe("/auth/callback");
    expect(new URL(fixture.lastRedirect).searchParams.get("next")).toBe("/reset-password");
    vi.unstubAllEnvs();
  });

  it("preserves real SSR PKCE from recovery submission to a one-use reset and rejects both callback and grant replay", async () => {
    const target = browser();
    const original = browser(); await installed(original);
    await inBrowser(target, () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    const code = fixture.lastCode;
    const confirmed = await inBrowser(target, () => callback(new Request(`http://local/auth/callback?code=${code}&next=/reset-password`)));
    expect(new URL(confirmed.headers.get("location")!).pathname).toBe("/reset-password");
    expect(await inBrowser(target, getLoginState)).toMatchObject({ status: "recovery" });
    expect((await inBrowser(target, requireApiUser)) instanceof Response).toBe(true);
    expect((await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })))).status).toBe(200);
    expect(await inBrowser(original, getLoginState)).toMatchObject({ status: "anonymous" });
    expect((await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })))).status).toBe(401);
    expect(new URL((await inBrowser(target, () => callback(new Request(`http://local/auth/callback?code=${code}&next=/reset-password`)))).headers.get("location")!).pathname).toBe("/auth/recovery");
    expect(passwordCalls()).toHaveLength(1);
    expect((await operations()).map((row) => row.action)).toEqual(["RECOVERY_REQUEST", "PASSWORD_RESET"]);
    expect(await events("RECOVERY_REQUESTED")).toHaveLength(1);
    expect(await events("PASSWORD_CHANGED")).toHaveLength(1);
    expect(await events("PASSWORD_RESET")).toHaveLength(0);
  });

  it("rejects a recovery code in another browser without its PKCE verifier", async () => {
    const target = browser();
    await inBrowser(target, () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    const response = await inBrowser(browser(), () => callback(new Request(`http://local/auth/callback?code=${fixture.lastCode}&next=/reset-password`)));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/auth/recovery");
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, purpose: "RECOVERY" } })).toBe(0);
  });

  it("requires actual recovery authentication even with a forged reset destination", async () => {
    const target = browser();
    await inBrowser(target, () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    fixture.codes.get(fixture.lastCode)!.method = "password";
    const response = await inBrowser(target, () => callback(new Request(`http://local/auth/callback?code=${fixture.lastCode}&next=/reset-password`)));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/auth/recovery");
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, purpose: "RECOVERY" } })).toBe(0);
  });

  it("denies reset requests from normal app logins before journaling or provider mutations", async () => {
    const target = browser(); await installed(target);
    expect((await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })))).status).toBe(401);
    expect(await operations()).toHaveLength(0); expect(passwordCalls()).toHaveLength(0);
    expect(await events("SECURITY_ACTION_DENIED")).toHaveLength(1);
  });

  it("allows exactly one concurrent reset dispatch and invalidates every existing app login", async () => {
    const target = browser(); await installed(target, "RECOVERY");
    const replies = await Promise.all([1, 2].map(() => inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })))));
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 401]);
    expect(passwordCalls()).toHaveLength(1); expect(await operations()).toHaveLength(1);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it.each([["INVALID_CREDENTIALS", 401, "FAILED"], ["THROTTLED", 429, "BLOCKED"], ["PROVIDER_UNAVAILABLE", 503, "UNKNOWN"], ["ACCOUNT_DISABLED", 403, "BLOCKED"]] as const)("records %s current-password confirmations accurately for password and email changes", async (status, httpStatus, outcome) => {
    const target = browser(); await installed(target); fixture.passwordStatus = status;
    expect((await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")))).status).toBe(httpStatus);
    expect((await inBrowser(target, async () => changeEmail(await emailRequest()))).status).toBe(httpStatus);
    expect(await operations()).toHaveLength(0); expect(passwordCalls()).toHaveLength(0);
    expect(await events("PASSWORD_AUTHENTICATION")).toMatchObject([
      { outcome, details: { purpose: "CURRENT_PASSWORD", reasonCode: status } }, { outcome, details: { purpose: "CURRENT_PASSWORD", reasonCode: status } },
    ]);
    expect(await events("LOGIN_COMPLETED")).toHaveLength(0);
  });

  it("journals an acknowledged self-service password request and emits exactly one provider-origin canonical change", async () => {
    const target = browser(); await installed(target);
    expect((await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")))).status).toBe(200);
    expect(await operations()).toMatchObject([{ action: "PASSWORD_CHANGE", actorType: "USER", actorName: profile.displayName,
      subjectRole: "EMPLOYEE", observations: [{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_ACKNOWLEDGED" }] }]);
    expect(await events("PASSWORD_CHANGED")).toMatchObject([{ eventVersion: 1, source: "SUPABASE", actorType: "SYSTEM", actorName: "System / Supabase" }]);
    expect(await events("CREDENTIAL_STORAGE_CHANGED")).toHaveLength(0);
    expect(await inBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("stops credential mutations when accepted current-password auditing cannot commit", async () => {
    const target = browser(); await installed(target);
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', 'PASSWORD_AUTHENTICATION', false)`;
    expect((await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")))).status).toBe(503);
    expect(await operations()).toHaveLength(0); expect(passwordCalls()).toHaveLength(0);
  });

  it.each(["TIMEOUT_BEFORE", "TIMEOUT_AFTER", "UNAVAILABLE", "CANONICAL_FAILURE"])("retains uncertainty and consumed recovery rights for %s", async (mode) => {
    const target = browser(); const grant = await installed(target, "RECOVERY");
    fixture.mode = mode; fixture.timeoutMs = 100;
    const response = await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })));
    expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ providerOutcome: "OUTCOME_UNKNOWN" });
    expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }, { kind: "OUTCOME_UNKNOWN" }] }]);
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: grant.id } })).revokedAt).not.toBeNull();
    expect(await events("PASSWORD_CHANGED")).toHaveLength(mode === "TIMEOUT_AFTER" ? 1 : 0);
    expect((await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })))).status).toBe(401);
    expect(passwordCalls()).toHaveLength(1);
  });

  it.each(["WRITE", "CLEAR"] as const)("preserves accepted provider/canonical results after %s cookie failure", async (failure) => {
    const target = browser(); await installed(target); target.cookieFailure = failure;
    const response = await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")));
    expect(response.status).toBe(502); expect(await response.json()).toMatchObject({ code: "PROVIDER_ACCEPTED_PROCESSING_INCOMPLETE", providerOutcome: "PROVIDER_ACKNOWLEDGED" });
    expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_ACKNOWLEDGED" }] }]);
    expect(await events("PASSWORD_CHANGED")).toHaveLength(1);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it.each(["MALFORMED_AFTER", "LOGOUT_FAILURE"])("does not turn an accepted mutation into rejection after %s processing failure", async (mode) => {
    const target = browser(); await installed(target); fixture.mode = mode;
    const response = await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")));
    expect(response.status).toBe(502); expect(await response.json()).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED" });
    expect(await events("PASSWORD_CHANGED")).toHaveLength(1);
  });

  it.each(["PASSWORD_CHANGE", "DISPATCH_STARTED"])("does not contact Supabase when %s journal persistence fails", async (fault) => {
    const target = browser(); await installed(target);
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', ${fault}, false)`;
    expect((await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")))).status).toBe(503);
    expect(passwordCalls()).toHaveLength(0); expect(await events("PASSWORD_CHANGED")).toHaveLength(0);
  });

  it("retains canonical completion and an inspectable in-flight journal if saving acknowledgment fails", async () => {
    const target = browser(); await installed(target);
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', 'PROVIDER_ACKNOWLEDGED', false)`;
    const response = await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")));
    expect(response.status).toBe(502); expect(await response.json()).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED" });
    expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }] }]);
    expect(await events("PASSWORD_CHANGED")).toHaveLength(1);
  });

  it("records rejection without a canonical completed password event", async () => {
    const target = browser(); await installed(target, "RECOVERY"); fixture.mode = "REJECTED";
    const response = await inBrowser(target, () => reset(request("reset-password", { password: newPassword, confirmPassword: newPassword })));
    expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ providerOutcome: "PROVIDER_REJECTED" });
    expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_REJECTED" }] }]);
    expect(await events("PASSWORD_CHANGED")).toHaveLength(0);
  });

  it.each([["THROTTLED", 429], ["EMAIL_EXISTS", 409]] as const)("preserves %s email rejection responses without completing a change", async (mode, status) => {
    const target = browser(); await installed(target); fixture.mode = mode;
    const response = await inBrowser(target, async () => changeEmail(await emailRequest()));
    expect(response.status).toBe(status); expect(await response.json()).toMatchObject({ providerOutcome: "PROVIDER_REJECTED" });
    expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_REJECTED" }] }]);
    expect(await events("EMAIL_CHANGED")).toHaveLength(0);
  });

  it("keeps email requests and first-link acceptance separate from final provider transitions", async () => {
    const target = browser(); await installed(target);
    const first = await emailRequest();
    expect((await inBrowser(target, () => changeEmail(first))).status).toBe(200);
    expect(await operations()).toMatchObject([{ action: "EMAIL_CHANGE_REQUEST", observations: [{ kind: "DISPATCH_STARTED" }, { kind: "PROVIDER_ACKNOWLEDGED" }] }]);
    expect(await events("EMAIL_CHANGE_REQUESTED")).toHaveLength(0); expect(await events("EMAIL_CHANGED")).toHaveLength(0);
    fixture.tokens.set("first-email-link", { userId: profile.userId, stage: "partial", used: false });
    const pendingResponse = await inBrowser(target, () => callback(new Request("http://local/auth/callback?token_hash=first-email-link&type=email_change")));
    expect(new URL(pendingResponse.headers.get("location")!).searchParams.get("status")).toBe("pending");
    expect(await inBrowser(target, getLoginState)).toMatchObject({ status: "complete" });
    expect(await events("EMAIL_CHANGED")).toHaveLength(0);
    fixture.tokens.set("final-email-link", { userId: profile.userId, stage: "final", used: false });
    const final = await inBrowser(target, () => callback(new Request("http://local/auth/callback?token_hash=final-email-link&type=email_change")));
    expect(new URL(final.headers.get("location")!).searchParams.get("status")).toBe("complete");
    expect(await events("EMAIL_CHANGED")).toMatchObject([{ source: "SUPABASE", actorType: "SYSTEM" }]);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it("dispatches one concurrent email request for a profile version and rejects stale repeats", async () => {
    const target = browser(); await installed(target);
    const replies = await Promise.all([1, 2].map(() => inBrowser(target, async () => changeEmail(await emailRequest()))));
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]); expect(passwordCalls()).toHaveLength(1);
  });

  it("preserves email PKCE across first-link guidance and final confirmation without callback replay", async () => {
    const target = browser(); await installed(target);
    await inBrowser(target, async () => changeEmail(await emailRequest()));
    const code = fixture.lastCode;
    const partial = await inBrowser(target, () => callback(new Request("http://local/auth/callback?flow=email-change&message=" + encodeURIComponent("Confirmation link accepted. Please proceed to confirm link sent to the other email"))));
    expect(new URL(partial.headers.get("location")!).searchParams.get("status")).toBe("pending");
    expect(await events("EMAIL_CHANGED")).toHaveLength(0);
    await fixture.pool!.query("UPDATE auth.users SET email=email_change, email_change='' WHERE id=$1", [profile.userId]);
    const complete = await inBrowser(target, () => callback(new Request(`http://local/auth/callback?flow=email-change&code=${code}`)));
    expect(new URL(complete.headers.get("location")!).searchParams.get("status")).toBe("complete");
    const replay = await inBrowser(target, () => callback(new Request(`http://local/auth/callback?flow=email-change&code=${code}`)));
    expect(new URL(replay.headers.get("location")!).searchParams.get("status")).toBe("session-error");
    expect(await events("EMAIL_CHANGED")).toHaveLength(1);
  });

  it.each(["TIMEOUT_BEFORE", "TIMEOUT_AFTER"])("retains %s email uncertainty without a completed address change", async (mode) => {
    const target = browser(); await installed(target); fixture.mode = mode; fixture.timeoutMs = 100;
    const response = await inBrowser(target, async () => changeEmail(await emailRequest()));
    expect(response.status).toBe(503); expect(await response.json()).toMatchObject({ providerOutcome: "OUTCOME_UNKNOWN" });
    expect(await events("EMAIL_CHANGED")).toHaveLength(0);
    expect(await operations()).toMatchObject([{ action: "EMAIL_CHANGE_REQUEST", observations: [{ kind: "DISPATCH_STARTED" }, { kind: "OUTCOME_UNKNOWN" }] }]);
    expect((await inBrowser(target, async () => changeEmail(await emailRequest()))).status).toBe(409);
    expect(passwordCalls()).toHaveLength(1);
  });

  it("does not show completed email confirmation after the provider changes it but callback cookies fail", async () => {
    const target = browser(); await installed(target);
    await inBrowser(target, async () => changeEmail(await emailRequest())); target.cookieFailure = "SESSION_WRITE";
    fixture.tokens.set("final-with-failed-cookies", { userId: profile.userId, stage: "final", used: false });
    const response = await inBrowser(target, () => callback(new Request("http://local/auth/callback?token_hash=final-with-failed-cookies&type=email_change")));
    expect(new URL(response.headers.get("location")!).searchParams.get("status")).toBe("session-error");
    expect(await events("EMAIL_CHANGED")).toHaveLength(1);
    expect(await prisma.loginSession.count({ where: { userId: profile.userId, revokedAt: null } })).toBe(0);
  });

  it("reports accepted email requests truthfully when result recording or cookie processing fails", async () => {
    const target = browser(); await installed(target); target.cookieFailure = "SESSION_WRITE";
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', 'PROVIDER_ACKNOWLEDGED', false)`;
    const response = await inBrowser(target, async () => changeEmail(await emailRequest()));
    expect(response.status).toBe(502); expect(await response.json()).toMatchObject({ providerOutcome: "PROVIDER_ACKNOWLEDGED" });
    expect(await events("EMAIL_CHANGED")).toHaveLength(0); expect(await operations()).toMatchObject([{ observations: [{ kind: "DISPATCH_STARTED" }] }]);
  });

  it("keeps recovery responses generic when intent persistence or PKCE cookies fail", async () => {
    const target = browser(); target.cookieFailure = "WRITE";
    const response = await inBrowser(target, () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    expect(response.status).toBe(202);
    await prisma.$queryRaw`SELECT set_config('roofing.phase7.fault', 'RECOVERY_REQUEST', false)`;
    const failed = await inBrowser(browser(), () => forgot(request("forgot-password", { email: profile.userId + "@example.invalid" })));
    expect(await failed.json()).toEqual(await response.json()); expect(failed.status).toBe(202);
  });

  it("excludes credentials, tokens, addresses, raw provider bodies and exceptions from new audit/journal records", async () => {
    const target = browser(); await installed(target);
    await inBrowser(target, () => changePassword(request("password", passwordBody, "http://local", "PATCH")));
    const encoded = JSON.stringify({ events: await events(), operations: await operations() });
    for (const secret of [newPassword, createHash("sha256").update(newPassword).digest("hex"), passwordBody.currentPassword, "private-phase7-refresh-token", profile.userId + "@example.invalid", "private provider exception", "synthetic-old-storage"]) expect(encoded).not.toContain(secret);
  });
});
