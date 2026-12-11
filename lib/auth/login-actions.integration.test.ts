import type { CookieOptions } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

type TestIdentity = { id: string; email: string; sessionId: string; method: string };
type Browser = { identity: TestIdentity | null; values: Map<string, string>; options: Map<string, CookieOptions> };
const fixture = await vi.hoisted(async () => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  return {
    context: new AsyncLocalStorage<Browser>(), sessions: new Map<string, TestIdentity>(),
    provider: { deliveryFailure: false, mismatchedCode: false, codeConsumed: false, verifyCalls: 0, sendCalls: 0, passwordFailure: 0, verificationFailure: 0, updateFailure: false,
      passwordCode: "", passwordThrows: false, verificationThrows: false, deliveryThrows: false, deliveryStatus: 0,
      appCookieFailure: false, providerCookieFailure: false, silentCookieFailure: false, sessionFailure: false, sessionThrows: false,
      signOutFailure: false, verificationReusesSession: false, verificationCode: "", installationHook: null as (() => Promise<void>) | null },
    auditWrite: vi.fn(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => {
  const browser = fixture.context.getStore()!;
  return {
    get: (name: string) => browser.values.has(name) ? { value: browser.values.get(name)! } : undefined,
    getAll: () => Array.from(browser.values, ([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: CookieOptions) => {
      if (value && ((name === "roofing-login" && fixture.provider.appCookieFailure) ||
          (name !== "roofing-login" && fixture.provider.providerCookieFailure))) throw new Error("private cookie failure");
      browser.values.set(name, value); browser.options.set(name, options);
    },
  };
} }));

vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.AUTH_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(url.pathname === "/roofing_login_review" || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Auth integration tests require an isolated local test database.");
  }
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { default: pg } = await import("pg");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 1 })) }) };
});

vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: fixture.auditWrite }));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://auth.supabase.invalid", publishableKey: "test-public-key" }) }));
vi.mock("@supabase/ssr", () => ({ createServerClient: (_url: string, _key: string, options: {
  cookies: { setAll: (values: { name: string; value: string; options: CookieOptions }[]) => Promise<void> },
}) => ({ auth: {
  getUser: async () => ({ data: { user: fixture.context.getStore()!.identity }, error: null }),
  getClaims: async () => ({ data: { claims: claims(fixture.context.getStore()!.identity) }, error: null }),
  setSession: async ({ access_token }: { access_token: string }) => {
    if (fixture.provider.installationHook) await fixture.provider.installationHook();
    if (fixture.provider.sessionThrows) throw new Error("private session failure");
    if (fixture.provider.sessionFailure) return { error: { message: "private session failure" } };
    fixture.context.getStore()!.identity = fixture.sessions.get(access_token)!;
    if (!fixture.provider.silentCookieFailure) {
      // Auth SDK callbacks can catch cookie errors and return nominal success.
      try { await options.cookies.setAll([{ name: "sb-test-auth-token", value: "test-provider-cookie", options: { path: "/" } }]); } catch { /* SDK callback boundary */ }
    }
    return { error: null };
  },
  signOut: async () => {
    if (fixture.provider.signOutFailure) return { error: { message: "private sign-out failure" } };
    fixture.context.getStore()!.identity = null;
    await options.cookies.setAll([{ name: "sb-test-auth-token", value: "", options: { path: "/", maxAge: 0 } }]);
    return { error: null };
  },
  updateUser: async () => {
    if (fixture.provider.updateFailure) return { error: { status: 502 } };
    await options.cookies.setAll([{ name: "sb-test-auth-token", value: "updated-provider-cookie", options: { path: "/" } }]);
    return { error: null };
  },
} }) }));

vi.mock("@/lib/auth/verify-password", async (importOriginal) => ({
  ...await importOriginal<typeof import("./verify-password")>(),
  verifyCurrentPassword: async (_id: string, _email: string, password: string) => ({ status: password === "Password-1!" ? "ACCEPTED" : "INVALID_CREDENTIALS" }),
}));

vi.mock("@/lib/supabase/isolated", () => ({ createIsolatedClient: () => {
  let identity: TestIdentity | null = null;
  return { auth: {
    getUser: async () => ({ data: { user: identity }, error: null }),
    getClaims: async () => ({ data: { claims: claims(identity) }, error: null }),
    signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
      if (fixture.provider.passwordThrows) throw new Error("private password provider failure");
      if (fixture.provider.passwordFailure || fixture.provider.passwordCode) return { error: { status: fixture.provider.passwordFailure, code: fixture.provider.passwordCode }, data: { user: null, session: null } };
      const account = accounts.find((candidate) => candidate.email === email);
      if (!account || password !== "Password-1!") return { error: { code: "invalid_credentials" }, data: { user: null, session: null } };
      identity = { ...account, sessionId: crypto.randomUUID(), method: "password" };
      return providerSession(identity);
    },
    signInWithOtp: async () => {
      fixture.provider.sendCalls += 1;
      fixture.provider.codeConsumed = false;
      if (fixture.provider.deliveryThrows) throw new Error("private delivery failure");
      return { error: fixture.provider.deliveryFailure || fixture.provider.deliveryStatus ? { status: fixture.provider.deliveryStatus || 502 } : null };
    },
    verifyOtp: async ({ email, token }: { email: string; token: string }) => {
      fixture.provider.verifyCalls += 1;
      if (fixture.provider.verificationThrows) throw new Error("private verification failure");
      if (fixture.provider.verificationFailure || fixture.provider.verificationCode) return { error: { status: fixture.provider.verificationFailure, code: fixture.provider.verificationCode }, data: { session: null } };
      const account = accounts.find((candidate) => candidate.email === email)!;
      if (token !== "123456" || fixture.provider.codeConsumed) return { error: { status: 403, code: "otp_expired" }, data: { session: null } };
      fixture.provider.codeConsumed = true;
      identity = { ...(fixture.provider.mismatchedCode ? accounts[2] : account),
        sessionId: fixture.provider.verificationReusesSession ? fixture.context.getStore()!.identity!.sessionId : crypto.randomUUID(), method: "otp" };
      return providerSession(identity);
    },
    signOut: async () => { identity = null; return { error: null }; },
  } };
} }));

import { prisma } from "@/lib/prisma";
import { POST as login } from "../../app/api/auth/login/route";
import { GET as details, POST as verify } from "../../app/api/auth/verify-code/route";
import { POST as resend } from "../../app/api/auth/resend-code/route";
import { POST as cancel } from "../../app/api/auth/cancel-login/route";
import { POST as logout } from "../../app/api/auth/logout/route";
import { POST as reset } from "../../app/api/auth/reset-password/route";
import { PATCH as changePassword } from "../../app/api/auth/password/route";
import { GET as disabledRedirect } from "../../app/auth/disabled/route";
import { getLoginState, createRecoverySession, hashLoginToken } from "./login-session";
import { requireApiUser, requirePageUser } from "./index";
import { createClient } from "@/lib/supabase/server";
const { writeAuditEvent: actualAuditWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
import { LOGIN_COOKIE, REMEMBERED_SESSION_MS, RESEND_MS, SESSION_MS, LOGIN_COOLDOWN_MS } from "./session-policy";
import { passwordLimitKey } from "./password-login-limit";

const accounts = [
  { id: "10000000-0000-4000-8000-000000000001", email: "admin@example.com", role: "ADMIN" as const },
  { id: "10000000-0000-4000-8000-000000000002", email: "owner@example.com", role: "OWNER" as const },
  { id: "10000000-0000-4000-8000-000000000003", email: "employee@example.com", role: "EMPLOYEE" as const },
];
function claims(identity: TestIdentity | null) {
  return identity ? { sub: identity.id, session_id: identity.sessionId,
    amr: [{ method: identity.method, timestamp: Math.floor(Date.now() / 1000) }] } : {};
}
function providerSession(identity: TestIdentity) {
  const access_token = `test-access-${identity.sessionId}`;
  fixture.sessions.set(access_token, identity);
  return { error: null, data: { user: identity, session: { access_token, refresh_token: "test-refresh" } } };
}
function browser(): Browser { return { identity: null, values: new Map(), options: new Map() }; }
function withBrowser<T>(target: Browser, action: () => Promise<T>) { return fixture.context.run(target, action); }
function request(path: string, body?: unknown, origin = "http://local") {
  return new Request(`http://local/api/auth/${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function signIn(target: Browser, account = accounts[0], rememberMe = false, next = "/pos") {
  return withBrowser(target, () => login(request("login", { email: account.email, password: "Password-1!", rememberMe, next })));
}
async function sessionFor(target: Browser) {
  return prisma.loginSession.findUniqueOrThrow({ where: { tokenHash: hashLoginToken(target.values.get(LOGIN_COOKIE)!) } });
}
async function removeCooldown(userId = accounts[0].id) {
  await prisma.loginVerificationLimit.update({ where: { userId }, data: { lastSendAttemptAt: new Date(Date.now() - RESEND_MS - 1000) } });
}
let previousLogIds: string[];
async function events(action?: string) {
  // Automatic revocation has independent Phase 6 coverage. Keep login outcome
  // assertions scoped to the routes while allowing explicit boundary lookups.
  return prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds },
    ...(action ? { action } : { action: { notIn: ["ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"] } }) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

describe.runIf(Boolean(process.env.AUTH_TEST_DATABASE_URL))("login sessions on isolated PostgreSQL", () => {
  beforeEach(async () => {
    vi.unstubAllEnvs();
    fixture.sessions.clear();
    Object.assign(fixture.provider, { deliveryFailure: false, mismatchedCode: false, codeConsumed: false, verifyCalls: 0, sendCalls: 0, passwordFailure: 0, verificationFailure: 0, updateFailure: false });
    Object.assign(fixture.provider, { passwordCode: "", passwordThrows: false, verificationThrows: false, deliveryThrows: false, deliveryStatus: 0,
      appCookieFailure: false, providerCookieFailure: false, silentCookieFailure: false, sessionFailure: false, sessionThrows: false,
      signOutFailure: false, verificationReusesSession: false, verificationCode: "", installationHook: null });
    fixture.auditWrite.mockReset();
    fixture.auditWrite.mockImplementation(actualAuditWrite);
    const ids = accounts.map((account) => account.id);
    await prisma.loginPasswordLimit.deleteMany({ where: { emailHash: { in: accounts.map((account) => passwordLimitKey(account.email)) } } });
    await prisma.loginSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginVerificationLimit.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userProfile.updateMany({ where: { role: "OWNER" }, data: { role: "ADMIN" } });
    for (const account of accounts) {
      await prisma.userProfile.upsert({ where: { userId: account.id },
        create: { userId: account.id, role: account.role }, update: { role: account.role, isActive: true, authSyncPending: false } });
      await prisma.userProfile.update({ where: { userId: account.id }, data: { authVersion: 0 } });
      await prisma.$executeRaw`INSERT INTO auth.users (id, email, encrypted_password) VALUES (${account.id}::uuid, ${account.email}, 'test-hash') ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, encrypted_password = EXCLUDED.encrypted_password`;
    }
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
  });
  afterAll(async () => {
    await prisma.userProfile.updateMany({ where: { userId: accounts[1].id }, data: { role: "ADMIN" } });
    await prisma.$disconnect();
    vi.unstubAllEnvs();
  });

  it("completes Employee login immediately with a browser-session cookie and fixed 12-hour expiry", async () => {
    const target = browser();
    const response = await signIn(target, accounts[2]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ destination: "/pos", verificationRequired: false });
    const session = await sessionFor(target);
    expect(session.verifiedAt).not.toBeNull();
    expect(session.expiresAt.getTime() - session.passwordVerifiedAt!.getTime()).toBe(SESSION_MS);
    expect(target.options.get(LOGIN_COOKIE)).not.toHaveProperty("expires");
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "complete" });
    expect(fixture.provider.sendCalls).toBe(0);
    expect(await events()).toMatchObject([
      { action: "PASSWORD_AUTHENTICATION", outcome: "SUCCESS", actorRole: "EMPLOYEE", subjectId: accounts[2].id,
        details: { purpose: "LOGIN", reasonCode: "ACCEPTED" } },
      { action: "LOGIN_COMPLETED", outcome: "SUCCESS", details: { verificationRequired: false } },
    ]);
  });

  it.each([0, 1])("requires both password and email code for administrator role %s", async (index) => {
    const target = browser();
    expect((await signIn(target, accounts[index])).status).toBe(200);
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "pending" });
    expect(await withBrowser(target, requireApiUser)).toMatchObject({ status: 403 });
    await expect(withBrowser(target, requirePageUser)).rejects.toMatchObject({ digest: expect.stringContaining("/verify-code") });
    const original = await sessionFor(target);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
    expect(await events("PASSWORD_AUTHENTICATION")).toMatchObject([{ outcome: "SUCCESS", details: { reasonCode: "VERIFICATION_REQUIRED" } }]);
    const response = await withBrowser(target, () => verify(request("verify-code", { code: "123456" })));
    expect(response.status).toBe(200);
    const completed = await sessionFor(target);
    expect(completed.supabaseSessionId).not.toBe(original.supabaseSessionId);
    expect(completed.tokenHash).not.toBe(original.tokenHash);
    expect(completed.expiresAt).toEqual(original.expiresAt);
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "complete" });
    expect(await events("LOGIN_COMPLETED")).toMatchObject([{ outcome: "SUCCESS", actorRole: accounts[index].role, details: { verificationRequired: true } }]);
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(401);
  });

  it("preserves a remembered 30-day deadline after verification and refresh", async () => {
    const target = browser();
    await signIn(target, accounts[0], true);
    const initial = await sessionFor(target);
    expect(initial.expiresAt.getTime() - initial.passwordVerifiedAt!.getTime()).toBe(REMEMBERED_SESSION_MS);
    expect(target.options.get(LOGIN_COOKIE)?.expires).toEqual(initial.expiresAt);
    await withBrowser(target, () => verify(request("verify-code", { code: "123456" })));
    expect(target.options.get(LOGIN_COOKIE)?.expires).toEqual(initial.expiresAt);
    expect((await sessionFor(target)).expiresAt).toEqual(initial.expiresAt);
    await prisma.loginSession.update({ where: { id: initial.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it.each(["12345", "1234567", "87654321", "abcdef", "12345a"])("rejects malformed code %s before contacting the six-digit OTP provider", async (code) => {
    const target = browser();
    await signIn(target);
    const response = await withBrowser(target, () => verify(request("verify-code", { code })));
    expect(response.status).toBe(400);
    expect(fixture.provider.verifyCalls).toBe(0);
    expect((await sessionFor(target)).verifiedAt).toBeNull();
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(1);
  });

  it.each([0, 1])("shows the full email only for the current password-authenticated challenge, role %s", async (index) => {
    const target = browser();
    const anonymous = await withBrowser(target, details);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).not.toHaveProperty("recipient");
    await signIn(target, accounts[index]);
    const pending = await withBrowser(target, details);
    expect(pending.status).toBe(200);
    expect(pending.headers.get("cache-control")).toBe("no-store");
    expect(await pending.json()).toMatchObject({ recipient: accounts[index].email });
  });

  it("rejects direct password/OTP sessions, forged cookies, and mismatched account/session bindings", async () => {
    const target = browser();
    target.identity = { ...accounts[0], sessionId: crypto.randomUUID(), method: "password" };
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    target.identity.method = "otp";
    target.values.set(LOGIN_COOKIE, "a".repeat(43));
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    await signIn(target);
    target.identity!.sessionId = crypto.randomUUID();
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    await signIn(target);
    target.identity = { ...accounts[2], sessionId: target.identity!.sessionId, method: "password" };
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("does not install another account's OTP session", async () => {
    const target = browser();
    await signIn(target);
    fixture.provider.mismatchedCode = true;
    const response = await withBrowser(target, () => verify(request("verify-code", { code: "123456" })));
    expect(response.status).toBe(400);
    expect((await sessionFor(target)).verifiedAt).toBeNull();
    expect(target.identity?.id).toBe(accounts[0].id);
  });

  it("serializes concurrent successful verification and installs only one completed session", async () => {
    const target = browser();
    await signIn(target);
    const responses = await Promise.all([
      withBrowser(target, () => verify(request("verify-code", { code: "123456" }))),
      withBrowser(target, () => verify(request("verify-code", { code: "123456" }))),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 401]);
    expect(fixture.provider.verifyCalls).toBe(1);
    expect(await prisma.loginSession.count({ where: { userId: accounts[0].id, verifiedAt: { not: null } } })).toBe(1);
    expect(await events("LOGIN_COMPLETED")).toHaveLength(1);
  });

  it("claims verification once even when the provider retains its session identity", async () => {
    const target = browser(); await signIn(target);
    fixture.provider.verificationReusesSession = true;
    const responses = await Promise.all([0, 1].map(() => withBrowser(target, () => verify(request("verify-code", { code: "123456" })))));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 401]);
    expect(fixture.provider.verifyCalls).toBe(1);
    expect(await events("LOGIN_COMPLETED")).toHaveLength(1);
  });

  it("enforces five failures across browsers and fresh logins without resetting the allowance", async () => {
    const first = browser(), second = browser();
    await signIn(first); await signIn(second);
    for (let attempt = 0; attempt < 5; attempt++) {
      const target = attempt % 2 ? second : first;
      const response = await withBrowser(target, () => verify(request("verify-code", { code: attempt === 0 ? "invalid" : "000000" })));
      expect(response.status).toBe(attempt === 4 ? 429 : 400);
    }
    expect((await signIn(browser())).status).toBe(429);
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(5);
    expect(await prisma.loginSession.count({ where: { userId: accounts[0].id, revokedAt: null } })).toBe(0);
    await prisma.loginVerificationLimit.update({ where: { userId: accounts[0].id }, data: { cooldownUntil: new Date(Date.now() - 1) } });
    expect((await signIn(browser())).status).toBe(200);
    expect(await withBrowser(first, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("retains the original deadline and failures across resend, and enforces a 60-second account cooldown", async () => {
    const target = browser();
    await signIn(target);
    await withBrowser(target, () => verify(request("verify-code", { code: "000000" })));
    const original = await sessionFor(target);
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(429);
    await removeCooldown();
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(200);
    expect((await sessionFor(target)).challengeExpiresAt).toEqual(original.challengeExpiresAt);
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(1);
  });

  it("blocks after five password failures across browsers without revoking an active session", async () => {
    const active = browser(); await signIn(active, accounts[2]);
    const activeSession = await sessionFor(active);
    const failed = () => withBrowser(browser(), () => login(request("login", { email: accounts[2].email.toUpperCase(), password: "wrong", rememberMe: false })));
    const responses = await Promise.all(Array.from({ length: 5 }, failed));
    expect(responses.map(({ status }) => status).sort()).toEqual([401, 401, 401, 401, 429]);
    const limit = await prisma.loginPasswordLimit.findUniqueOrThrow({ where: { emailHash: passwordLimitKey(accounts[2].email) } });
    expect(limit.failureTimes).toHaveLength(5);
    const blocked = await signIn(browser(), accounts[2]);
    expect(await blocked.json()).toMatchObject({ code: "PASSWORD_COOLDOWN", retryAt: limit.cooldownUntil!.getTime() });
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: activeSession.id } })).revokedAt).toBeNull();
    expect(await withBrowser(active, getLoginState)).toMatchObject({ status: "complete" });
    await prisma.loginPasswordLimit.update({ where: { emailHash: limit.emailHash }, data: { cooldownUntil: new Date(Date.now() - 1) } });
    expect((await failed()).status).toBe(401);
    expect((await prisma.loginPasswordLimit.findUniqueOrThrow({ where: { emailHash: limit.emailHash } })).failureTimes).toHaveLength(1);
    for (let index = 0; index < 4; index++) expect((await failed()).status).toBe(index === 3 ? 429 : 401);
    expect((await signIn(browser(), accounts[2])).status).toBe(429);
    await prisma.loginPasswordLimit.update({ where: { emailHash: limit.emailHash }, data: { cooldownUntil: new Date(Date.now() - 1) } });
    expect((await signIn(browser(), accounts[2])).status).toBe(200);
    expect((await prisma.loginPasswordLimit.findUniqueOrThrow({ where: { emailHash: limit.emailHash } })).failureTimes).toHaveLength(0);
  });

  it("keeps password-limit storage inaccessible to public Auth roles and grants only server counter operations", async () => {
    const [permissions] = await prisma.$queryRaw<{ rls: boolean; anon: boolean; authenticated: boolean; service: boolean; runtime: boolean }[]>`
      SELECT relrowsecurity AS rls,
        has_table_privilege('anon', 'public."LoginPasswordLimit"', 'SELECT,INSERT,UPDATE,DELETE') AS anon,
        has_table_privilege('authenticated', 'public."LoginPasswordLimit"', 'SELECT,INSERT,UPDATE,DELETE') AS authenticated,
        has_table_privilege('service_role', 'public."LoginPasswordLimit"', 'SELECT,INSERT,UPDATE,DELETE') AS service,
        has_table_privilege('roofing_app', 'public."LoginPasswordLimit"', 'SELECT,INSERT,UPDATE') AS runtime
      FROM pg_class WHERE oid = 'public."LoginPasswordLimit"'::regclass`;
    expect(permissions).toEqual({ rls: true, anon: false, authenticated: false, service: false, runtime: true });
  });

  it("excludes old password failures and provider throttling from the allowance", async () => {
    const emailHash = passwordLimitKey(accounts[0].email);
    await prisma.loginPasswordLimit.create({ data: { emailHash, failureTimes: Array.from({ length: 4 }, () => new Date(Date.now() - 16 * 60_000)) } });
    fixture.provider.passwordCode = "invalid_credentials";
    expect((await signIn(browser())).status).toBe(401);
    fixture.provider.passwordCode = "over_request_rate_limit";
    expect((await signIn(browser())).status).toBe(429);
    const limit = await prisma.loginPasswordLimit.findUniqueOrThrow({ where: { emailHash } });
    expect(limit.failureTimes).toHaveLength(1);
    expect(limit.cooldownUntil).toBeNull();
  });

  it("permits only two resends and preserves the deadline and code attempts", async () => {
    const target = browser(); await signIn(target);
    const original = await sessionFor(target);
    for (let index = 0; index < 2; index++) {
      await removeCooldown();
      expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(200);
    }
    await removeCooldown();
    const limited = await withBrowser(target, () => resend(request("resend-code")));
    expect(await limited.json()).toMatchObject({ code: "CHALLENGE_SEND_LIMIT", sendsRemaining: 0 });
    expect(fixture.provider.sendCalls).toBe(3);
    expect((await sessionFor(target)).challengeExpiresAt).toEqual(original.challengeExpiresAt);
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(200);
  });

  it("caps sending at five attempts across fresh sign-ins and restores it after the rolling window", async () => {
    for (let index = 0; index < 5; index++) {
      if (index) await removeCooldown();
      expect((await signIn(browser())).status).toBe(200);
    }
    await removeCooldown();
    const target = browser();
    expect(await (await signIn(target)).json()).toMatchObject({ delivery: { code: "ACCOUNT_SEND_LIMIT", delivered: false } });
    expect(fixture.provider.sendCalls).toBe(5);
    const limited = await withBrowser(target, () => resend(request("resend-code")));
    expect(await limited.json()).toMatchObject({ code: "ACCOUNT_SEND_LIMIT" });
    expect(fixture.provider.sendCalls).toBe(5);
    await prisma.loginVerificationLimit.update({ where: { userId: accounts[0].id }, data: { sendAttemptTimes: [new Date(Date.now() - 16 * 60_000)] } });
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(200);
  });

  it("keeps completed administrator sessions during verification cooldown and permits a fresh allowance afterward", async () => {
    const active = browser(); await signIn(active);
    expect((await withBrowser(active, () => verify(request("verify-code", { code: "123456" })))).status).toBe(200);
    const pending = browser(); await signIn(pending);
    for (let index = 0; index < 5; index++) await withBrowser(pending, () => verify(request("verify-code", { code: "000000" })));
    const limit = await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } });
    expect(limit.cooldownUntil!.getTime() - Date.now()).toBeGreaterThan(LOGIN_COOLDOWN_MS - 5_000);
    expect(await withBrowser(active, getLoginState)).toMatchObject({ status: "complete" });
    expect(await (await withBrowser(pending, details)).json()).toMatchObject({ code: "ATTEMPT_LIMIT", retryAt: limit.cooldownUntil!.getTime() });
    await prisma.loginVerificationLimit.update({ where: { userId: accounts[0].id }, data: { cooldownUntil: new Date(Date.now() - 1) } });
    await removeCooldown();
    const fresh = browser(); expect((await signIn(fresh)).status).toBe(200);
    expect(await (await withBrowser(fresh, () => verify(request("verify-code", { code: "000000" })))).json()).toMatchObject({ remainingAttempts: 4 });
    expect((await withBrowser(fresh, () => verify(request("verify-code", { code: "123456" })))).status).toBe(200);
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(0);
  });

  it("leaves access pending after delivery failure and supports reload and retry", async () => {
    const target = browser();
    fixture.provider.deliveryFailure = true;
    const response = await signIn(target);
    expect(await response.json()).toMatchObject({ delivery: { code: "DELIVERY_FAILED" }, destination: "/verify-code" });
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "pending" });
    expect(await (await withBrowser(target, details)).json()).toMatchObject({ deliveryFailed: true, recipient: accounts[0].email });
    fixture.provider.deliveryFailure = false; await removeCooldown();
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(200);
  });

  it("requires a new password login after the challenge expires", async () => {
    const target = browser(); await signIn(target);
    const session = await sessionFor(target);
    await prisma.loginSession.update({ where: { id: session.id }, data: { challengeExpiresAt: new Date(Date.now() - 1) } });
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(410);
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(410);
    expect(fixture.provider.verifyCalls).toBe(0);
  });

  it("cancels only the current pending login, preserving another browser's completed login", async () => {
    const first = browser(), second = browser();
    await signIn(first); await withBrowser(first, () => verify(request("verify-code", { code: "123456" })));
    await removeCooldown(); await signIn(second);
    expect((await withBrowser(second, () => cancel(request("cancel-login")))).status).toBe(200);
    expect(await withBrowser(first, getLoginState)).toMatchObject({ status: "complete" });
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("preserves global logout across multiple browsers", async () => {
    const first = browser(), second = browser();
    await signIn(first, accounts[2]); await signIn(second, accounts[2], true);
    expect((await withBrowser(first, () => logout(request("logout", {})))).status).toBe(200);
    expect(await withBrowser(first, getLoginState)).toMatchObject({ status: "anonymous" });
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "anonymous" });
    expect(first.values.get("sb-test-auth-token")).toBe("");
    expect(first.values.get(LOGIN_COOKIE)).toBe("");
    expect(first.options.get(LOGIN_COOKIE)?.maxAge).toBe(0);
    expect(await prisma.loginSession.count({ where: { userId: accounts[2].id, revokedAt: null } })).toBe(0);
  });

  it("revokes the application's cookie session even if the Supabase identity has expired", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    const session = await sessionFor(target);
    target.identity = null;
    expect((await withBrowser(target, () => logout(request("logout")))).status).toBe(200);
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).not.toBeNull();
    expect(target.options.get(LOGIN_COOKIE)?.maxAge).toBe(0);
  });

  it("keeps an active account signed in when navigating to the disabled-account handler", async () => {
    const first = browser(), second = browser();
    await signIn(first, accounts[2]); await signIn(second, accounts[2]);
    const response = await withBrowser(first, () => disabledRedirect(new NextRequest("http://localhost/auth/disabled", { headers: { Host: "127.0.0.1:4000" } })));
    expect(response.headers.get("location")).toBe("http://127.0.0.1:4000/");
    expect(await withBrowser(first, getLoginState)).toMatchObject({ status: "complete" });
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "complete" });
  });

  it("clears a confirmed disabled account and returns to the same browser host", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { isActive: false } });
    const response = await withBrowser(target, () => disabledRedirect(new NextRequest("http://localhost/auth/disabled", { headers: { Host: "127.0.0.1:4000" } })));
    expect(response.headers.get("location")).toBe("http://127.0.0.1:4000/login?disabled=1");
    expect(target.identity).toBeNull();
    expect(target.options.get(LOGIN_COOKIE)?.maxAge).toBe(0);
  });

  it("verifies the current password before invalidating every browser after password change", async () => {
    const first = browser(), second = browser();
    await signIn(first, accounts[2]); await signIn(second, accounts[2], true);
    const body = { currentPassword: "Wrong-password1!", password: "Changed-password2!", confirmPassword: "Changed-password2!" };
    expect((await withBrowser(first, () => changePassword(request("password", body)))).status).toBe(401);
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "complete" });
    body.currentPassword = "Password-1!";
    const response = await withBrowser(first, () => changePassword(request("password", body)));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ destination: "/login" });
    expect(first.identity).toBeNull();
    expect(first.options.get(LOGIN_COOKIE)?.maxAge).toBe(0);
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("keeps old logins invalid after a password update fails or has an uncertain outcome", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    fixture.provider.updateFailure = true;
    const response = await withBrowser(target, () => changePassword(request("password", { currentPassword: "Password-1!", password: "Changed-password2!", confirmPassword: "Changed-password2!" })));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "PROVIDER_OUTCOME_UNKNOWN", providerOutcome: "OUTCOME_UNKNOWN" });
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it.each([429, 503])("reports password provider failure %s without blaming the credentials", async (status) => {
    fixture.provider.passwordFailure = status;
    const response = await signIn(browser());
    expect(response.status).toBe(status);
    expect(await response.json()).not.toMatchObject({ error: "The email or password is incorrect." });
    expect(fixture.provider.sendCalls).toBe(0);
  });

  it.each([429, 503])("preserves code attempts and the pending login after verification provider failure %s", async (status) => {
    const target = browser();
    await signIn(target);
    const original = await sessionFor(target);
    fixture.provider.verificationFailure = status;
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await withBrowser(target, () => verify(request("verify-code", { code: "123456" })));
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code: status === 429 ? "VERIFICATION_THROTTLED" : "AUTH_UNAVAILABLE" });
    }
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(0);
    expect((await sessionFor(target)).revokedAt).toBeNull();
    expect((await sessionFor(target)).challengeExpiresAt).toEqual(original.challengeExpiresAt);
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "pending" });
    fixture.provider.verificationFailure = 0;
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(200);
  });

  it.each(["role", "deactivate", "email", "password"])("invalidates prior sessions after %s changes, including upstream changes", async (change) => {
    const target = browser(); await signIn(target, accounts[2]);
    const session = await sessionFor(target);
    if (change === "role") {
      await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { role: "ADMIN" } });
      await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { role: "EMPLOYEE" } });
    } else if (change === "deactivate") {
      await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { isActive: false } });
      await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { isActive: true } });
    } else if (change === "email") {
      await prisma.$executeRaw`UPDATE auth.users SET email = 'changed@example.com' WHERE id = ${accounts[2].id}::uuid`;
    } else {
      await prisma.$executeRaw`UPDATE auth.users SET encrypted_password = 'changed-hash' WHERE id = ${accounts[2].id}::uuid`;
    }
    expect((await prisma.loginSession.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).not.toBeNull();
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("compares the current Supabase email and active state during authorization", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    target.identity!.email = "changed@example.com";
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    target.identity!.email = accounts[2].email;
    await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { isActive: false } });
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "disabled" });
  });

  it("restricts recovery grants to password reset and consumes them once", async () => {
    const existing = browser(); await signIn(existing, accounts[2]);
    const recovery = browser(); recovery.identity = { ...accounts[2], sessionId: crypto.randomUUID(), method: "password" };
    expect(await withBrowser(recovery, async () => createRecoverySession(await createClient()))).toBe(false);
    recovery.identity.method = "recovery";
    expect(await withBrowser(recovery, async () => createRecoverySession(await createClient()))).toBe(true);
    expect(await withBrowser(recovery, requireApiUser)).toMatchObject({ status: 401 });
    const body = { password: "New-password2!", confirmPassword: "New-password2!" };
    expect((await withBrowser(recovery, () => reset(request("reset-password", body)))).status).toBe(200);
    expect(await withBrowser(existing, getLoginState)).toMatchObject({ status: "anonymous" });
    expect((await withBrowser(recovery, () => reset(request("reset-password", body)))).status).toBe(401);
  });

  it("rejects cross-origin auth mutations before contacting the provider", async () => {
    const target = browser();
    expect((await withBrowser(target, () => login(request("login", { email: accounts[0].email, password: "Password-1!", rememberMe: false }, "https://evil.test")))).status).toBe(403);
    expect(fixture.provider.sendCalls).toBe(0);
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" }, "https://evil.test")))).status).toBe(403);
    expect(await events()).toEqual([]);
  });

  it.each([
    ["invalid_credentials", 400, "FAILED", 401], ["user_banned", 403, "BLOCKED", 403],
    ["over_request_rate_limit", 400, "BLOCKED", 429], ["unexpected_failure", 400, "UNKNOWN", 503],
    ["invalid_credentials", 503, "UNKNOWN", 503],
  ] as const)("classifies password provider %s/%s without recording a login", async (code, status, outcome, expectedStatus) => {
    fixture.provider.passwordCode = code;
    fixture.provider.passwordFailure = status;
    expect((await signIn(browser())).status).toBe(expectedStatus);
    expect(await events()).toMatchObject([{ action: "PASSWORD_AUTHENTICATION", actorType: "UNAUTHENTICATED", subjectId: null, outcome }]);
    expect(await prisma.loginSession.count({ where: { userId: accounts[0].id } })).toBe(0);
  });

  it("records thrown password-provider failures as uncertain and uses a fixed response", async () => {
    fixture.provider.passwordThrows = true;
    const response = await signIn(browser());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private");
    expect(await events()).toMatchObject([{ outcome: "UNKNOWN", details: { reasonCode: "PROVIDER_UNAVAILABLE" } }]);
  });

  it.each(["isActive", "authSyncPending"] as const)("rejects application-unavailable accounts through %s", async (field) => {
    await prisma.userProfile.update({ where: { userId: accounts[2].id }, data: { [field]: field === "authSyncPending" } });
    expect((await signIn(browser(), accounts[2])).status).toBe(403);
    expect(await events()).toMatchObject([{ action: "PASSWORD_AUTHENTICATION", outcome: "BLOCKED", subjectId: accounts[2].id,
      subjectRole: "EMPLOYEE", details: { reasonCode: "ACCOUNT_DISABLED" } }]);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
  });

  it.each(["appCookieFailure", "providerCookieFailure", "silentCookieFailure", "sessionFailure", "sessionThrows"] as const)(
    "revokes Employee login and records no success after %s", async (failure) => {
      fixture.provider[failure] = true;
      const target = browser();
      expect((await signIn(target, accounts[2])).status).toBe(503);
      const [session] = await prisma.loginSession.findMany({ where: { userId: accounts[2].id } });
      expect(session.verifiedAt).toBeNull();
      expect(session.revokedAt).not.toBeNull();
      expect(target.values.get(LOGIN_COOKIE)).toBe("");
      expect(target.identity).toBeNull();
      expect(await events("LOGIN_COMPLETED")).toEqual([]);
      expect(await events("LOGIN_SESSION_FAILED")).toMatchObject([{ outcome: "FAILED" }]);
    },
  );

  it.each(["appCookieFailure", "providerCookieFailure", "silentCookieFailure", "sessionFailure", "sessionThrows"] as const)(
    "revokes code-accepted login and records no success after %s", async (failure) => {
      const target = browser();
      await signIn(target);
      fixture.provider[failure] = true;
      expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(503);
      const [session] = await prisma.loginSession.findMany({ where: { userId: accounts[0].id } });
      expect(session.verifiedAt).toBeNull();
      expect(session.revokedAt).not.toBeNull();
      expect(await events("LOGIN_CODE_VERIFIED")).toMatchObject([{ outcome: "SUCCESS", details: { reasonCode: "ACCEPTED" } }]);
      expect(await events("LOGIN_COMPLETED")).toEqual([]);
      expect(target.values.get(LOGIN_COOKIE)).toBe("");
    },
  );

  it.each([0, 2])("revokes a newly installed login when its success audit fails for role index %s", async (index) => {
    const target = browser();
    if (index === 0) await signIn(target);
    fixture.auditWrite.mockImplementation(async (db, event) => {
      if (event.action === "LOGIN_COMPLETED") throw new Error("private audit failure");
      return actualAuditWrite(db, event);
    });
    const response = index === 0 ? await withBrowser(target, () => verify(request("verify-code", { code: "123456" }))) : await signIn(target, accounts[2]);
    expect(response.status).toBe(503);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
    expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    expect(await prisma.loginSession.count({ where: { userId: accounts[index].id, revokedAt: null } })).toBe(0);
    expect(target.options.get("sb-test-auth-token")?.maxAge).toBe(0);
  });

  it("rolls back the success event if session finalization fails after the event insert", async () => {
    const target = browser();
    fixture.auditWrite.mockImplementation(async (db, event) => {
      const result = await actualAuditWrite(db, event);
      if (event.action === "LOGIN_COMPLETED") throw new Error("private finalization failure");
      return result;
    });
    expect((await signIn(target, accounts[2])).status).toBe(503);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
    expect(await prisma.loginSession.count({ where: { userId: accounts[2].id, verifiedAt: { not: null } } })).toBe(0);
  });

  it("rolls back login success if its session is revoked between the final check and guarded completion", async () => {
    const target = browser();
    fixture.auditWrite.mockImplementation(async (db, event) => {
      const result = await actualAuditWrite(db, event);
      if (event.action === "LOGIN_COMPLETED") {
        await db.$queryRaw`UPDATE public."LoginSession" SET "revokedAt" = CURRENT_TIMESTAMP WHERE "userId" = ${accounts[2].id}::uuid RETURNING id`;
      }
      return result;
    });
    expect((await signIn(target, accounts[2])).status).toBe(503);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
    expect(await prisma.loginSession.count({ where: { userId: accounts[2].id, revokedAt: null } })).toBe(0);
  });

  it.each([0, 2])("never authorizes or records success before session installation for role index %s", async (index) => {
    const target = browser();
    if (index === 0) await signIn(target);
    fixture.provider.installationHook = async () => {
      expect(await events("LOGIN_COMPLETED")).toEqual([]);
      expect(await prisma.loginSession.count({ where: { userId: accounts[index].id, verifiedAt: { not: null } } })).toBe(0);
      expect(await withBrowser(target, requireApiUser)).toHaveProperty("status");
    };
    const response = index === 0 ? await withBrowser(target, () => verify(request("verify-code", { code: "123456" }))) : await signIn(target, accounts[2]);
    expect(response.status).toBe(200);
    expect(await events("LOGIN_COMPLETED")).toHaveLength(1);
  });

  it("rechecks revocation after cookies install when logout races successful verification", async () => {
    const target = browser();
    await signIn(target);
    fixture.provider.installationHook = async () => {
      expect((await withBrowser(target, () => logout(request("logout")))).status).toBe(200);
    };
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(503);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
    expect(await prisma.loginSession.count({ where: { userId: accounts[0].id, revokedAt: null } })).toBe(0);
  });

  it("records one five-minute cooldown from the fifth failure and distinct later blocked submissions", async () => {
    const first = browser(), second = browser();
    await signIn(first); await signIn(second);
    await prisma.loginVerificationLimit.update({ where: { userId: accounts[0].id }, data: { failures: 1, failureWindowStart: new Date(Date.now() - 4 * 60_000) } });
    const before = await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } });
    const responses = await Promise.all(Array.from({ length: 5 }, (_, index) => withBrowser(index % 2 ? first : second,
      () => verify(request("verify-code", { code: "000000" })))));
    expect(responses.map(({ status }) => status).sort()).toEqual([400, 400, 400, 429, 429]);
    const after = await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } });
    expect(after.failureWindowStart).toEqual(before.failureWindowStart);
    expect(after.failures).toBe(5);
    expect(await events("LOGIN_VERIFICATION_LOCKED")).toMatchObject([{ details: {
      failures: 5, windowStartedAt: before.failureWindowStart.toISOString(), retryAt: after.cooldownUntil!.toISOString(),
    } }]);
    expect(after.cooldownUntil!.getTime() - Date.now()).toBeGreaterThan(LOGIN_COOLDOWN_MS - 5_000);
    expect((await events("LOGIN_CODE_VERIFIED")).filter(({ outcome }) => outcome === "FAILED")).toHaveLength(4);
    expect((await withBrowser(first, () => verify(request("verify-code", { code: "000000" })))).status).toBe(429);
    expect((await withBrowser(second, () => resend(request("resend-code")))).status).toBe(429);
    expect(await events("LOGIN_VERIFICATION_LOCKED")).toHaveLength(1);
    expect((await events("LOGIN_CODE_VERIFIED")).filter(({ outcome }) => outcome === "BLOCKED")).toHaveLength(2);
  });

  it("preserves the lockout and emits a fixed diagnostic when all attempt auditing fails", async () => {
    const target = browser();
    await signIn(target);
    fixture.auditWrite.mockRejectedValue(new Error("private audit outage"));
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (let index = 0; index < 5; index++) await withBrowser(target, () => verify(request("verify-code", { code: "000000" })));
      expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(5);
      expect(await prisma.loginSession.count({ where: { userId: accounts[0].id, revokedAt: null } })).toBe(0);
      expect(diagnostic.mock.calls.flat()).toContain("[audit] Security event could not be recorded.");
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain("private");
    } finally { diagnostic.mockRestore(); }
  });

  it.each([403, 429, 503])("records sending failure %s and retains cooldown without claiming completed login", async (status) => {
    fixture.provider.deliveryStatus = status;
    const target = browser();
    expect((await signIn(target)).status).toBe(200);
    expect(await events("LOGIN_CODE_SENT")).toMatchObject([{ outcome: status === 403 ? "FAILED" : status === 429 ? "BLOCKED" : "UNKNOWN" }]);
    expect((await withBrowser(target, () => resend(request("resend-code")))).status).toBe(429);
    expect(fixture.provider.sendCalls).toBe(1);
    expect(await events("LOGIN_COMPLETED")).toEqual([]);
  });

  it("audits a resend once per provider call and distinct cooldown rejections across browsers", async () => {
    const first = browser(), second = browser();
    await signIn(first); await signIn(second);
    await removeCooldown();
    const responses = await Promise.all([first, second].map((target) => withBrowser(target, () => resend(request("resend-code")))));
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 429]);
    expect(fixture.provider.sendCalls).toBe(2);
    expect((await events("LOGIN_CODE_SENT")).map(({ details }) => details)).toMatchObject([
      { resend: false, reasonCode: "SENT" }, { resend: false, reasonCode: "RESEND_COOLDOWN" },
      { resend: true }, { resend: true },
    ]);
  });

  it("preserves provider-outage uncertainty without consuming a code attempt", async () => {
    const target = browser(); await signIn(target);
    fixture.provider.verificationThrows = true;
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(503);
    expect(await events("LOGIN_CODE_VERIFIED")).toMatchObject([{ outcome: "UNKNOWN", details: { reasonCode: "PROVIDER_UNAVAILABLE" } }]);
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(0);
  });

  it.each(["otp_disabled", "unexpected_failure"])("does not misclassify %s as an incorrect code", async (code) => {
    const target = browser(); await signIn(target);
    fixture.provider.verificationCode = code;
    fixture.provider.verificationFailure = 400;
    expect((await withBrowser(target, () => verify(request("verify-code", { code: "123456" })))).status).toBe(503);
    expect(await events("LOGIN_CODE_VERIFIED")).toMatchObject([{ outcome: "UNKNOWN", details: { reasonCode: "PROVIDER_UNAVAILABLE" } }]);
    expect((await prisma.loginVerificationLimit.findUniqueOrThrow({ where: { userId: accounts[0].id } })).failures).toBe(0);
  });

  it("records cancellation once while preserving completed sessions and handles audit outage", async () => {
    const first = browser(), second = browser();
    await signIn(first); await withBrowser(first, () => verify(request("verify-code", { code: "123456" })));
    await removeCooldown(); await signIn(second);
    expect((await withBrowser(second, () => cancel(request("cancel-login")))).status).toBe(200);
    expect(await events("LOGIN_CANCELLED")).toMatchObject([{ outcome: "SUCCESS", subjectId: accounts[0].id }]);
    await withBrowser(second, () => cancel(request("cancel-login")));
    expect(await events("LOGIN_CANCELLED")).toHaveLength(1);
    await signIn(second);
    fixture.auditWrite.mockRejectedValue(new Error("private audit outage"));
    expect((await withBrowser(second, () => cancel(request("cancel-login")))).status).toBe(200);
    expect(await withBrowser(first, getLoginState)).toMatchObject({ status: "complete" });
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "anonymous" });
  });

  it("logs global logout only for the explicit action and preserves revocation through audit failure", async () => {
    const first = browser(), second = browser();
    await signIn(first, accounts[2]); await signIn(second, accounts[2]);
    await withBrowser(first, () => logout(request("logout")));
    expect(await events("LOGOUT_COMPLETED")).toMatchObject([{ actorRole: "EMPLOYEE", outcome: "SUCCESS", details: { scope: "ACCOUNT" } }]);
    await signIn(first, accounts[2]); await signIn(second, accounts[2]);
    fixture.auditWrite.mockRejectedValue(new Error("private audit outage"));
    expect((await withBrowser(first, () => logout(request("logout")))).status).toBe(200);
    expect(await withBrowser(second, getLoginState)).toMatchObject({ status: "anonymous" });
    expect(first.values.get("sb-test-auth-token")).toBe("");
    expect(first.values.get(LOGIN_COOKIE)).toBe("");
  });

  it("records provider logout uncertainty after revoking every application login and clears cookies", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    fixture.provider.signOutFailure = true;
    expect((await withBrowser(target, () => logout(request("logout")))).status).toBe(503);
    expect(await events("LOGOUT_COMPLETED")).toMatchObject([{ outcome: "UNKNOWN", details: { scope: "ACCOUNT", reasonCode: "PROVIDER_UNAVAILABLE" } }]);
    expect(target.values.get("sb-test-auth-token")).toBe("");
    expect(target.values.get(LOGIN_COOKIE)).toBe("");
    expect(await prisma.loginSession.count({ where: { userId: accounts[2].id, revokedAt: null } })).toBe(0);
  });

  it("still clears local cookies and the provider session when application revocation is unavailable", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    const failing = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("private database outage"));
    try {
      const response = await withBrowser(target, () => logout(request("logout")));
      expect(response.status).toBe(503);
      expect(JSON.stringify(await response.json())).not.toContain("has been revoked");
      expect(target.identity).toBeNull();
      expect(target.values.get(LOGIN_COOKIE)).toBe("");
      expect(target.values.get("sb-test-auth-token")).toBe("");
      expect(await events("LOGOUT_COMPLETED")).toMatchObject([{ outcome: "UNKNOWN" }]);
    } finally { failing.mockRestore(); }
  });

  it("keeps password reauthentication distinct from an application login", async () => {
    const target = browser(); await signIn(target, accounts[2]);
    const response = await withBrowser(target, () => changePassword(request("password", {
      currentPassword: "Password-1!", password: "Changed-password2!", confirmPassword: "Changed-password2!",
    })));
    expect(response.status).toBe(200);
    expect(await events("LOGIN_COMPLETED")).toHaveLength(1);
    expect((await events("PASSWORD_AUTHENTICATION")).map(({ details }) => details)).toMatchObject([
      { purpose: "LOGIN" }, { purpose: "CURRENT_PASSWORD", reasonCode: "ACCEPTED" },
    ]);
    expect(await events("LOGOUT_COMPLETED")).toEqual([]);
  });

  it("preserves genuine legacy Employee sessions without allowing a failed app session to fall back to legacy", async () => {
    // Date-only fake time keeps PostgreSQL/network timers running normally.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-02T08:00:00.200Z"));
    vi.stubEnv("AUTH_SESSION_ROLLOUT_AT", "2026-10-02T08:00:00.100Z");
    try {
      const target = browser();
      target.identity = { ...accounts[2], sessionId: crypto.randomUUID(), method: "password" };
      expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "legacy" });
      await prisma.loginSession.create({ data: {
        userId: accounts[2].id, supabaseSessionId: target.identity.sessionId, tokenHash: hashLoginToken("uninstalled-app-token"),
        authVersion: 0, role: "EMPLOYEE", email: accounts[2].email, passwordVerifiedAt: new Date(),
        verifiedAt: null, revokedAt: new Date(), expiresAt: new Date(Date.now() + SESSION_MS),
      } });
      expect(await withBrowser(target, getLoginState)).toMatchObject({ status: "anonymous" });
    } finally { vi.useRealTimers(); }
  });

  it("records sensitive API denial while leaving ordinary browsing and form validation quiet", async () => {
    const target = browser();
    await withBrowser(target, requireApiUser);
    expect(await events()).toEqual([]);
    expect((await withBrowser(target, () => changePassword(request("password", {})))).status).toBe(401);
    expect(await events("SECURITY_ACTION_DENIED")).toMatchObject([{ actorType: "UNAUTHENTICATED", outcome: "BLOCKED",
      details: { requestedAction: "CHANGE_PASSWORD", reasonCode: "UNAUTHENTICATED" } }]);
    await signIn(target);
    expect((await withBrowser(target, () => changePassword(request("password", {})))).status).toBe(403);
    expect((await events("SECURITY_ACTION_DENIED"))[1]).toMatchObject({ actorRole: "ADMIN", subjectId: accounts[0].id,
      details: { reasonCode: "VERIFICATION_REQUIRED" } });
    const count = (await events()).length;
    expect((await withBrowser(target, () => verify(request("verify-code", {})))).status).toBe(400);
    await withBrowser(target, details);
    expect(await events()).toHaveLength(count);
  });

  it("excludes passwords, OTPs, cookies, tokens, raw browser strings and provider exceptions from all events", async () => {
    const target = browser();
    await signIn(target);
    await withBrowser(target, () => verify(new Request("http://local/api/auth/verify-code", { method: "POST",
      headers: { Origin: "http://local", "Content-Type": "application/json", "User-Agent": "Chrome/100 Windows raw-secret", "X-Forwarded-For": "203.0.113.42" },
      body: JSON.stringify({ code: "123456" }) })));
    await withBrowser(target, () => logout(request("logout")));
    const encoded = JSON.stringify(await events());
    for (const secret of ["Password-1!", "123456", "test-access", "test-refresh", "test-provider-cookie", "raw-secret", "203.0.113.42", "private"]) expect(encoded).not.toContain(secret);
    expect(await events("LOGIN_COMPLETED")).toMatchObject([{ details: { request: { browser: "CHROME", platform: "WINDOWS" } } }]);
  });

  it.each(["anon", "authenticated"])("denies exposed-table access as the %s role", async (role) => {
    for (const table of ["LoginSession", "LoginVerificationLimit"]) {
      await expect(prisma.$transaction(async (tx) => {
        // Both strings come from this fixed test matrix, never request data.
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        await tx.$queryRawUnsafe(`SELECT * FROM public."${table}"`);
      })).rejects.toThrow(/permission denied/);
    }
  });
});
