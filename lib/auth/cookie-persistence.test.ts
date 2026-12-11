import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { loginSession: { findUnique: lookup } } }));
import { cookiePersistence, supabaseCookieOptions } from "./cookie-persistence";

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllEnvs());
describe("Supabase cookie refresh", () => {
  it("removes persistent defaults for an unchecked login", () => {
    const result = supabaseCookieOptions({ path: "/", maxAge: 400 * 86400, expires: new Date("2030-01-01") },
      { rememberMe: false, expiresAt: new Date("2026-10-02") });
    expect(result).not.toHaveProperty("maxAge");
    expect(result).not.toHaveProperty("expires");
  });
  it("retains the fixed remembered deadline rather than a new refresh lifetime", () => {
    const expiresAt = new Date("2026-10-31T00:00:00Z");
    vi.stubEnv("NODE_ENV", "production");
    const result = supabaseCookieOptions({ maxAge: 400 * 86400 }, { rememberMe: true, expiresAt });
    expect(result).toMatchObject({ expires: expiresAt, secure: true, sameSite: "lax" });
    expect(result).not.toHaveProperty("maxAge");
  });
  it("preserves cookie deletion during sign-out", () => expect(supabaseCookieOptions({ maxAge: 0, path: "/" },
    { rememberMe: true, expiresAt: new Date("2030-01-01") })).toEqual({ maxAge: 0, path: "/" }));
  it("never remembers missing, forged, expired, or revoked application sessions", async () => {
    expect(await cookiePersistence()).toBeUndefined();
    expect(await cookiePersistence("bad")).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    lookup.mockResolvedValue(null);
    expect(await cookiePersistence("a".repeat(43))).toBeUndefined();
    lookup.mockResolvedValue({ rememberMe: true, expiresAt: new Date("2000-01-01"), revokedAt: null });
    expect(await cookiePersistence("a".repeat(43))).toBeUndefined();
    lookup.mockResolvedValue({ rememberMe: true, expiresAt: new Date("2030-01-01"), revokedAt: new Date() });
    expect(await cookiePersistence("a".repeat(43))).toBeUndefined();
  });
});
