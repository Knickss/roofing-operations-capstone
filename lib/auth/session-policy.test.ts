import { afterEach, describe, expect, it, vi } from "vitest";
import { internalDestination, legacyEmployeeAllowed, loginCookieOptions, SESSION_MS } from "./session-policy";

afterEach(() => vi.unstubAllEnvs());
describe("session policy", () => {
  it.each(["https://evil.test", "//evil.test", "/\\evil.test", "/\nevil.test", "/api/auth/login", "/auth/callback", "/login", "/verify-code", "/../login", null])("rejects unsafe or auth destinations %s", (value) => {
    expect(internalDestination(value)).toBe("/");
  });
  it("preserves internal query parameters", () => expect(internalDestination("/pos/history?from=2026-09-01#sale")).toBe("/pos/history?from=2026-09-01#sale"));
  it("uses a browser-session cookie unless explicitly remembered", () => {
    const deadline = new Date("2026-10-31T00:00:00Z");
    expect(loginCookieOptions(false, deadline)).not.toHaveProperty("expires");
    expect(loginCookieOptions(false, deadline)).not.toHaveProperty("maxAge");
    expect(loginCookieOptions(true, deadline)).toMatchObject({ expires: deadline, httpOnly: true, sameSite: "lax", path: "/" });
    vi.stubEnv("NODE_ENV", "production");
    expect(loginCookieOptions(false, deadline).secure).toBe(true);
  });
  it("allows only unchanged pre-rollout Employee password sessions within both deadlines", () => {
    const rollout = new Date("2026-10-01T00:00:00Z");
    vi.stubEnv("AUTH_SESSION_ROLLOUT_AT", rollout.toISOString());
    const claims = { amr: [{ method: "password", timestamp: rollout.getTime() / 1000 - 3600 }] };
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, claims, rollout)).toBe(true);
    expect(legacyEmployeeAllowed("ADMIN", 0, claims, rollout)).toBe(false);
    expect(legacyEmployeeAllowed("OWNER", 0, claims, rollout)).toBe(false);
    expect(legacyEmployeeAllowed("EMPLOYEE", 1, claims, rollout)).toBe(false);
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, { amr: [{ method: "otp", timestamp: 1 }] }, rollout)).toBe(false);
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, { amr: [{ method: "password", timestamp: rollout.getTime() / 1000 }] }, rollout)).toBe(false);
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, claims, new Date(rollout.getTime() + SESSION_MS))).toBe(false);
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, claims, new Date(rollout.getTime() + 11 * 3600000))).toBe(false);
    vi.stubEnv("AUTH_SESSION_ROLLOUT_AT", "");
    expect(legacyEmployeeAllowed("EMPLOYEE", 0, claims, rollout)).toBe(false);
  });
});
