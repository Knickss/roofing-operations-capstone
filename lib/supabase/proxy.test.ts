import type { CookieOptions } from "@supabase/ssr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const fixtures = vi.hoisted(() => ({ resolve: vi.fn(), persistence: vi.fn(),
  setCookies: null as null | ((cookies: { name: string; value: string; options: CookieOptions }[]) => Promise<void>),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/login-session", () => ({ resolveLoginState: fixtures.resolve }));
vi.mock("@/lib/auth/cookie-persistence", async (original) => ({
  ...await original<typeof import("@/lib/auth/cookie-persistence")>(), cookiePersistence: fixtures.persistence,
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: (_url: string, _key: string, options: { cookies: { setAll: NonNullable<typeof fixtures.setCookies> } }) => {
  fixtures.setCookies = options.cookies.setAll; return {};
} }));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://supabase.test", publishableKey: "test" }) }));
import { updateSession } from "./proxy";

beforeEach(() => { vi.resetAllMocks(); fixtures.resolve.mockResolvedValue({ status: "anonymous" }); });
async function visit(path: string) { return updateSession(new NextRequest(`http://local${path}`)); }

describe("session-aware proxy", () => {
  it("does not redirect an unverified Supabase login from the login page back to protected pages", async () => {
    expect((await visit("/login")).headers.get("location")).toBeNull();
    expect((await visit("/pos")).headers.get("location")).toBe("http://local/login?next=%2Fpos");
    expect((await visit("/")).headers.get("location")).toBe("http://local/login");
  });
  it("routes pending logins to verification while allowing that page to load", async () => {
    fixtures.resolve.mockResolvedValue({ status: "pending" });
    expect((await visit("/login")).headers.get("location")).toBe("http://local/verify-code");
    expect((await visit("/pos")).headers.get("location")).toBe("http://local/verify-code");
    expect((await visit("/verify-code")).headers.get("location")).toBeNull();
  });
  it("preserves only validated internal destinations for completed logins", async () => {
    fixtures.resolve.mockResolvedValue({ status: "complete", user: { user_metadata: {} }, session: { destination: "/pos" } });
    expect((await visit("/login?next=%2Faccount")).headers.get("location")).toBe("http://local/account");
    expect((await visit("/login?next=%2F%5Cevil.test")).headers.get("location")).toBe("http://local/");
  });
  it("uses account landing preferences for a completed login without a requested page", async () => {
    fixtures.resolve.mockResolvedValue({ status: "complete", user: { user_metadata: { roofing_preferences: { landingPage: "/estimator" } } }, session: null });
    expect((await visit("/login")).headers.get("location")).toBe("http://local/estimator");
    expect((await visit("/login?next=%2F")).headers.get("location")).toBe("http://local/");
    expect((await visit("/login?next=%2Fquotations%3Fview%3Ddrafts")).headers.get("location")).toBe("http://local/quotations?view=drafts");
  });
  it("keeps recovery and email confirmation callbacks public without granting protected access", async () => {
    expect((await visit("/auth/callback?type=recovery")).status).toBe(200);
    expect(fixtures.resolve).not.toHaveBeenCalled();
    fixtures.resolve.mockResolvedValue({ status: "recovery" });
    expect((await visit("/reset-password")).status).toBe(200);
    expect((await visit("/pos")).headers.get("location")).toBe("http://local/login?next=%2Fpos");
  });
  it("keeps the invalid recovery result and new-link request visible to authenticated users", async () => {
    fixtures.resolve.mockResolvedValue({ status: "complete", user: { user_metadata: {} }, session: { destination: "/pos" } });
    const result = await visit("/auth/recovery?status=invalid");
    expect(result.headers.get("location")).toBeNull();
    expect(fixtures.resolve).not.toHaveBeenCalled();
    expect((await visit("/forgot-password")).headers.get("location")).toBeNull();
    expect((await visit("/login")).headers.get("location")).toBe("http://local/pos");
  });
  it("retains refreshed Supabase cookies when redirecting a pending session", async () => {
    fixtures.resolve.mockImplementation(async () => {
      await fixtures.setCookies!([{ name: "sb-test-auth-token", value: "refreshed", options: { path: "/", maxAge: 400 * 86400 } }]);
      return { status: "pending" };
    });
    fixtures.persistence.mockResolvedValue({ rememberMe: false, expiresAt: new Date("2030-01-01") });
    const response = await visit("/login");
    expect(response.headers.get("location")).toBe("http://local/verify-code");
    expect(response.cookies.get("sb-test-auth-token")?.value).toBe("refreshed");
    expect(response.headers.get("set-cookie")).not.toMatch(/Max-Age|Expires/i);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("fails closed on database errors while keeping the login page available", async () => {
    fixtures.resolve.mockRejectedValue(new Error("Missing migration"));
    expect((await visit("/pos")).status).toBe(503);
    expect((await visit("/login")).status).toBe(200);
  });

  it("keeps all refreshed cookie chunks persistent until the original remembered deadline", async () => {
    const expiresAt = new Date("2026-11-01T00:47:01.642Z");
    fixtures.persistence.mockResolvedValue({ rememberMe: true, expiresAt });
    fixtures.resolve.mockImplementation(async () => {
      await fixtures.setCookies!([
        { name: "sb-test-auth-token.0", value: "first", options: { path: "/", maxAge: 400 * 86400 } },
        { name: "sb-test-auth-token.1", value: "second", options: { path: "/", maxAge: 400 * 86400 } },
      ]);
      return { status: "complete", user: { user_metadata: {} }, session: { destination: "/pos" } };
    });
    const response = await visit("/login");
    expect(response.headers.get("location")).toBe("http://local/pos");
    for (const name of ["sb-test-auth-token.0", "sb-test-auth-token.1"]) {
      expect(response.cookies.get(name)?.expires).toEqual(expiresAt);
      expect(response.cookies.get(name)?.maxAge).toBeUndefined();
    }
  });
});
