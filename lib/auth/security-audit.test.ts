import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "./index";

const fixture = vi.hoisted(() => ({ authorize: vi.fn(), state: vi.fn(), password: vi.fn(), write: vi.fn(), db: {} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: fixture.authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: fixture.state }));
vi.mock("@/lib/auth/verify-password", async (original) => ({ ...await original<typeof import("./verify-password")>(), verifyCurrentPassword: fixture.password }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: fixture.write }));
vi.mock("@/lib/prisma", () => ({ prisma: fixture.db }));
import { recordSecurityStateDenied, requireSecurityActor, securityDeniedResponse, verifySecurityPassword } from "./security-audit";
import { securityRequestContext } from "./login-audit";
import { auditActorFromProfile, validateAuditEvent } from "@/lib/audit/contract";

const profile = { userId: "71000000-0000-4000-8000-000000000001", displayName: "Verified Person", role: "EMPLOYEE" as const };
const user: AuthenticatedUser = { id: profile.userId, email: "person@example.com", displayName: profile.displayName,
  role: profile.role, isActive: true, createdAt: new Date(), updatedAt: new Date() };
beforeEach(() => {
  vi.resetAllMocks();
  fixture.write.mockImplementation(async (_db, event) => { validateAuditEvent(event); return { id: "event", inserted: true }; });
  fixture.state.mockResolvedValue({ status: "anonymous" });
  fixture.authorize.mockResolvedValue(user);
});
afterEach(() => vi.unstubAllEnvs());

describe("sensitive API denial classification", () => {
  it.each(["anonymous", "pending", "disabled"])("records %s using only trusted state", async (status) => {
    fixture.authorize.mockResolvedValue(Response.json({ error: "Denied" }, { status: status === "anonymous" ? 401 : 403 }));
    fixture.state.mockResolvedValue(status === "anonymous" ? { status } : { status, profile });
    const result = await requireSecurityActor(undefined, "CHANGE_EMAIL");
    expect(result).toHaveProperty("status", status === "anonymous" ? 401 : 403);
    expect(fixture.write).toHaveBeenCalledOnce();
    expect(fixture.write.mock.calls[0][1]).toMatchObject({ outcome: "BLOCKED",
      actor: { type: status === "anonymous" ? "UNAUTHENTICATED" : "USER" },
      details: { requestedAction: "CHANGE_EMAIL", reasonCode: status === "anonymous" ? "UNAUTHENTICATED" : status === "pending" ? "VERIFICATION_REQUIRED" : "ACCOUNT_DISABLED" } });
  });

  it("distinguishes insufficient role from missing authentication", async () => {
    expect(await requireSecurityActor("ADMIN", "ADJUST_STOCK")).toHaveProperty("status", 403);
    expect(fixture.write.mock.calls[0][1]).toMatchObject({ actor: { role: "EMPLOYEE" }, subject: { id: user.id },
      details: { requestedAction: "ADJUST_STOCK", reasonCode: "INSUFFICIENT_PERMISSION" } });
  });

  it("does not log allowed access or an unavailable authentication service as a denial", async () => {
    expect(await requireSecurityActor(undefined, "CHANGE_EMAIL")).toEqual(user);
    const unavailable = Response.json({ error: "Unavailable" }, { status: 503 });
    fixture.authorize.mockResolvedValue(unavailable);
    expect(await requireSecurityActor(undefined, "CHANGE_EMAIL")).toBe(unavailable);
    expect(fixture.write).not.toHaveBeenCalled();
  });

  it("classifies missing sensitive authorization for a signed-in user as permission denial", async () => {
    await recordSecurityStateDenied({ status: "legacy", profile: { ...profile, isActive: true, authSyncPending: false, authVersion: 0,
      createdAt: new Date(), updatedAt: new Date() }, user: { id: user.id, aud: "authenticated", app_metadata: {}, user_metadata: {},
        created_at: new Date().toISOString(), email: user.email }, session: null }, "CHANGE_PASSWORD");
    expect(fixture.write.mock.calls[0][1]).toMatchObject({ actor: { type: "USER" }, details: { reasonCode: "INSUFFICIENT_PERMISSION" } });
  });

  it("keeps denials enforced and emits a secret-free diagnostic through an audit outage", async () => {
    fixture.write.mockRejectedValue(new Error("private audit exception"));
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await securityDeniedResponse(auditActorFromProfile(profile), "EXPORT", "Denied")).toHaveProperty("status", 403);
      expect(diagnostic).toHaveBeenCalledWith("[audit] Security denial could not be recorded.");
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain("private");
    } finally { diagnostic.mockRestore(); }
  });

  it.each([
    ["ACCEPTED", "SUCCESS", null], ["INVALID_CREDENTIALS", "FAILED", 401],
    ["THROTTLED", "BLOCKED", 429], ["ACCOUNT_DISABLED", "BLOCKED", 403], ["PROVIDER_UNAVAILABLE", "UNKNOWN", 503],
  ] as const)("separates %s reauthentication from login", async (status, outcome, responseStatus) => {
    fixture.password.mockResolvedValue({ status });
    const result = await verifySecurityPassword(user, "private password");
    if (responseStatus) expect(result).toHaveProperty("status", responseStatus); else expect(result).toBeNull();
    expect(fixture.write).toHaveBeenCalledOnce();
    expect(fixture.write.mock.calls[0][1]).toMatchObject({ action: "PASSWORD_AUTHENTICATION", outcome,
      details: { purpose: "CURRENT_PASSWORD", reasonCode: status }, actor: { id: user.id }, subject: { id: user.id } });
    expect(JSON.stringify(fixture.write.mock.calls)).not.toContain("private password");
  });

  it("refuses an accepted reauthentication if it cannot be audited", async () => {
    fixture.password.mockResolvedValue({ status: "ACCEPTED" });
    fixture.write.mockRejectedValue(new Error("private audit exception"));
    expect(await verifySecurityPassword(user, "private password")).toHaveProperty("status", 503);
  });
});

describe("sanitized request evidence", () => {
  it("omits untrusted IP headers on local and self-hosted servers", () => {
    vi.stubEnv("VERCEL", "");
    expect(securityRequestContext(new Request("https://app.test", { headers: {
      "X-Forwarded-For": "203.0.113.5", "X-Real-IP": "203.0.113.5", "X-Vercel-Forwarded-For": "203.0.113.5",
    } }))).toEqual({});
  });

  it.each(["203.0.113.5", "2001:db8::1"])("uses valid Vercel ingress IP %s", (ip) => {
    vi.stubEnv("VERCEL", "1");
    expect(securityRequestContext(new Request("https://app.test", { headers: { "X-Vercel-Forwarded-For": ip } }))).toEqual({ ip });
  });

  it.each(["203.0.113.5, 203.0.113.6", "private token", "x".repeat(100)])("omits invalid/multiple IP evidence %s", (ip) => {
    vi.stubEnv("VERCEL", "1");
    expect(securityRequestContext(new Request("https://app.test", { headers: { "X-Vercel-Forwarded-For": ip } }))).toEqual({});
  });

  it.each([
    ["Edg/100 Chrome/100 Windows NT 10", "EDGE", "WINDOWS"], ["Chrome/100 Android", "CHROME", "ANDROID"],
    ["FxiOS/100 iPhone Safari/100", "FIREFOX", "IOS"], ["Safari/100 Mac OS X", "SAFARI", "MACOS"],
    ["Firefox/100 Linux", "FIREFOX", "LINUX"], ["unknown private-secret", "OTHER", "OTHER"],
  ])("records only bounded browser/platform categories for %s", (ua, browser, platform) => {
    expect(securityRequestContext(new Request("https://app.test", { headers: { "User-Agent": ua } }))).toEqual({ browser, platform });
  });

  it("bounds and removes controls from browser information without copying arbitrary text", () => {
    const context = securityRequestContext(new Request("https://app.test", { headers: { "User-Agent": "Chrome/100 Windows\t" + "secret".repeat(1000) } }));
    expect(context).toEqual({ browser: "CHROME", platform: "WINDOWS" });
    expect(securityRequestContext()).toEqual({});
  });
});
