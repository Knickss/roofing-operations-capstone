import { beforeEach, describe, expect, it, vi } from "vitest";
const { state } = vi.hoisted(() => ({ state: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: state }));

import { getCurrentUser, getCurrentUserPreferences, requireAdminPage, requireApiUser, requirePageUser } from "./index";
import { GET as getAccount } from "../../app/api/auth/me/route";

const user = { id: "account-1", email: "account@example.com" };
const profile = { displayName: "Account", role: "OWNER", isActive: true,
  createdAt: new Date(), updatedAt: new Date() };
beforeEach(() => { vi.resetAllMocks(); });

describe("shared application authorization", () => {
  it("allows a completed Owner to open administrative pages", async () => {
    state.mockResolvedValue({ status: "complete", user, profile });
    expect(await requireAdminPage()).toMatchObject({ role: "OWNER" });
    expect((await getAccount()).headers.get("cache-control")).toBe("no-store");
  });
  it("redirects pending logins and denies protected APIs", async () => {
    state.mockResolvedValue({ status: "pending", user, profile });
    expect(await getCurrentUser()).toBeNull();
    await expect(requirePageUser()).rejects.toMatchObject({ digest: expect.stringContaining("/verify-code") });
    const response = await requireApiUser();
    expect(response).toBeInstanceOf(Response);
    if (response instanceof Response) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "VERIFICATION_REQUIRED" });
    }
  });
  it.each(["anonymous", "expired", "attempts", "recovery"])("requires login for %s sessions", async (status) => {
    state.mockResolvedValue({ status });
    expect((await getAccount()).status).toBe(401);
    await expect(requirePageUser()).rejects.toMatchObject({ digest: expect.stringContaining("/login") });
  });
  it("blocks deactivated accounts", async () => {
    state.mockResolvedValue({ status: "disabled", user, profile: { ...profile, isActive: false } });
    expect((await getAccount()).status).toBe(403);
    await expect(requirePageUser()).rejects.toMatchObject({ digest: expect.stringContaining("/auth/disabled") });
  });
  it("does not grant administrator access to completed Employee logins", async () => {
    state.mockResolvedValue({ status: "complete", user, profile: { ...profile, role: "EMPLOYEE" } });
    expect(await requireApiUser("ADMIN")).toMatchObject({ status: 403 });
  });
  it("loads personal defaults from the provider while keeping role authorization in the profile", async () => {
    state.mockResolvedValue({ status: "complete", user: { ...user, user_metadata: { role: "OWNER", roofing_preferences: { appearance: "dark", quotationsDefaultTab: "sold" } } }, profile: { ...profile, role: "EMPLOYEE" } });
    expect(await getCurrentUserPreferences()).toMatchObject({ appearance: "dark", quotationsDefaultTab: "sold" });
    expect(await requireApiUser("ADMIN")).toMatchObject({ status: 403 });
  });
  it("fails closed on missing migration or database failures", async () => {
    state.mockRejectedValue(new Error("Missing session table"));
    expect((await getAccount()).status).toBe(503);
    await expect(requirePageUser()).rejects.toThrow("Missing session table");
  });
});
