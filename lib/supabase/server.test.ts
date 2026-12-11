import type { CookieOptions } from "@supabase/ssr";
import { beforeEach, describe, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({
  set: vi.fn(), lifetime: vi.fn(), values: new Map<string, string>(),
  options: null as null | { cookies: { setAll: (values: { name: string; value: string; options: CookieOptions }[]) => Promise<void> } },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: fixture.set,
  get: (name: string) => ({ value: fixture.values.get(name) }),
  getAll: () => Array.from(fixture.values, ([name, value]) => ({ name, value })),
}) }));
vi.mock("@/lib/auth/cookie-persistence", async (original) => ({ ...await original<typeof import("@/lib/auth/cookie-persistence")>(), cookiePersistence: fixture.lifetime }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://auth.supabase.invalid", publishableKey: "test-public-key" }) }));
vi.mock("@supabase/ssr", () => ({ createServerClient: (_url: string, _key: string, options: NonNullable<typeof fixture.options>) => { fixture.options = options; return {}; } }));
import { CookieWriteError, createClient, createMutationClient } from "./server";

beforeEach(() => { vi.resetAllMocks(); fixture.values.clear(); fixture.options = null; });
describe("observable mutation cookie writes", () => {
  it("keeps Server Component read clients compatible with unwritable cookies", async () => {
    fixture.set.mockImplementation(() => { throw new Error("private cookie exception"); });
    await createClient();
    await expect(fixture.options!.cookies.setAll([{ name: "sb-test-auth-token", value: "secret", options: {} }])).resolves.toBeUndefined();
  });

  it("rejects nominal installation without cookie writes", async () => {
    const observed = await createMutationClient({ rememberMe: false, expiresAt: new Date("2030-01-01") });
    expect(() => observed.assertCookieWrites()).toThrow(CookieWriteError);
    expect(fixture.lifetime).not.toHaveBeenCalled();
  });

  it("observes partial cookie failure even when the provider swallowed the error", async () => {
    const observed = await createMutationClient({ rememberMe: false, expiresAt: new Date("2030-01-01") });
    fixture.set.mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw new Error("private cookie exception"); });
    await expect(fixture.options!.cookies.setAll([
      { name: "sb-test-auth-token.0", value: "first chunk", options: {} },
      { name: "sb-test-auth-token.1", value: "second chunk", options: {} },
    ])).rejects.toThrow("Authentication cookies could not be saved.");
    expect(() => observed.assertCookieWrites()).toThrow(CookieWriteError);
    observed.clearCookies();
    expect(fixture.set).toHaveBeenCalledWith("sb-test-auth-token.0", "", expect.objectContaining({ maxAge: 0 }));
    expect(fixture.set).toHaveBeenCalledWith("sb-test-auth-token.1", "", expect.objectContaining({ maxAge: 0 }));
  });

  it("resolves persistence once before callbacks and clears original and newly written provider cookies", async () => {
    fixture.values.set("sb-test-auth-token.0", "old secret");
    fixture.values.set("unrelated", "keep");
    fixture.lifetime.mockResolvedValue({ rememberMe: true, expiresAt: new Date("2030-01-01") });
    const observed = await createMutationClient();
    expect(fixture.lifetime).toHaveBeenCalledOnce();
    await fixture.options!.cookies.setAll([{ name: "sb-test-auth-token", value: "new secret", options: { maxAge: 400 * 86400 } }]);
    observed.assertCookieWrites();
    expect(fixture.lifetime).toHaveBeenCalledOnce();
    expect(fixture.set).toHaveBeenCalledWith("sb-test-auth-token", "new secret", expect.objectContaining({ expires: new Date("2030-01-01") }));
    observed.clearCookies();
    expect(fixture.set).toHaveBeenCalledWith("sb-test-auth-token.0", "", expect.objectContaining({ maxAge: 0 }));
    expect(fixture.set).not.toHaveBeenCalledWith("unrelated", expect.anything(), expect.anything());
  });
});
