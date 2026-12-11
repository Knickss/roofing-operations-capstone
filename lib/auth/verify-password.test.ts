import { beforeEach, describe, expect, it, vi } from "vitest";

const { signIn, createClient } = vi.hoisted(() => ({ signIn: vi.fn(), createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/config", () => ({ getSupabasePublicConfig: () => ({ url: "https://test.supabase.co", publishableKey: "public-key" }) }));

import { currentPasswordFailure, verifyCurrentPassword } from "./verify-password";

beforeEach(() => {
  vi.resetAllMocks();
  createClient.mockReturnValue({ auth: { signInWithPassword: signIn } });
});

describe("current-password verification", () => {
  it("requires the password to authenticate the exact signed-in user", async () => {
    signIn.mockResolvedValue({ data: { user: { id: "actor" } }, error: null });
    expect(await verifyCurrentPassword("actor", "actor@example.com", "password")).toEqual({ status: "ACCEPTED" });
    expect(createClient).toHaveBeenCalledWith("https://test.supabase.co", "public-key", {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    expect(signIn).toHaveBeenCalledWith({ email: "actor@example.com", password: "password" });
  });
  it("rejects a valid password belonging to a different identity", async () => {
    signIn.mockResolvedValue({ data: { user: { id: "other-user" } }, error: null });
    expect(await verifyCurrentPassword("actor", "actor@example.com", "password")).toEqual({ status: "INVALID_CREDENTIALS" });
  });
  it("rejects invalid credentials", async () => {
    signIn.mockResolvedValue({ data: { user: null }, error: { code: "invalid_credentials", status: 400 } });
    expect(await verifyCurrentPassword("actor", "actor@example.com", "wrong-password")).toEqual({ status: "INVALID_CREDENTIALS" });
  });
  it.each([
    [{ status: 429 }, "THROTTLED", 429],
    [{ code: "over_request_rate_limit", status: 400 }, "THROTTLED", 429],
    [{ code: "user_banned", status: 400 }, "ACCOUNT_DISABLED", 403],
    [{ status: 500, message: "secret provider payload" }, "PROVIDER_UNAVAILABLE", 503],
    [{ status: 400, code: "unexpected_provider_error" }, "PROVIDER_UNAVAILABLE", 503],
    [{ status: 400, message: "Invalid credentials" }, "PROVIDER_UNAVAILABLE", 503],
  ])("classifies provider evidence %j without trusting error text", async (error, status, httpStatus) => {
    signIn.mockResolvedValue({ data: { user: null }, error });
    const result = await verifyCurrentPassword("actor", "actor@example.com", "secret-password");
    expect(result).toEqual({ status });
    expect(currentPasswordFailure(result)?.status).toBe(httpStatus);
    expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("classifies thrown transport and configuration failures as unavailable", async () => {
    signIn.mockRejectedValue(new Error("secret password/request body"));
    expect(await verifyCurrentPassword("actor", "actor@example.com", "password")).toEqual({ status: "PROVIDER_UNAVAILABLE" });
    createClient.mockImplementation(() => { throw new Error("secret key"); });
    expect(await verifyCurrentPassword("actor", "actor@example.com", "password")).toEqual({ status: "PROVIDER_UNAVAILABLE" });
  });
  it("maps acceptance and bad credentials to distinct responses", () => {
    expect(currentPasswordFailure({ status: "ACCEPTED" })).toBeNull();
    expect(currentPasswordFailure({ status: "INVALID_CREDENTIALS" })).toEqual({ status: 401, error: "Your current password is incorrect." });
  });
  it("does not classify an incomplete provider reply as a wrong-password attempt", async () => {
    signIn.mockResolvedValue({ data: { user: null }, error: null });
    expect(await verifyCurrentPassword("actor", "actor@example.com", "password")).toEqual({ status: "PROVIDER_UNAVAILABLE" });
  });
});
