import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fixtures = vi.hoisted(() => ({
  state: vi.fn(), recordDenied: vi.fn(), runOperation: vi.fn(), failure: vi.fn(), cleanup: vi.fn(),
  claim: vi.fn(), profile: vi.fn(), updateProfile: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  $transaction: async (invoke: (tx: unknown) => Promise<unknown>) => invoke({
    userProfile: { findUnique: fixtures.profile, update: fixtures.updateProfile },
    loginSession: { updateMany: fixtures.claim },
  }),
} }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: fixtures.state, lockLoginAccount: vi.fn() }));
vi.mock("@/lib/auth/security-audit", () => ({ recordSecurityStateDenied: fixtures.recordDenied }));
vi.mock("@/lib/auth/credential-operations", () => ({
  clearCredentialSession: fixtures.cleanup, credentialFailure: fixtures.failure,
  credentialIntent: vi.fn(), runCredentialOperation: fixtures.runOperation,
}));
vi.mock("@/lib/auth/user-management", () => ({
  validRecord: (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value),
}));

import { POST } from "./route";

function request(password = "Example2!") {
  return new Request("http://local/api/auth/reset-password", {
    method: "POST", headers: { origin: "http://local", "Content-Type": "application/json" },
    body: JSON.stringify({ password, confirmPassword: password }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.state.mockResolvedValue({ status: "recovery", user: { id: "account" }, session: { id: "grant", authVersion: 0 } });
  fixtures.profile.mockResolvedValue({ isActive: true, authSyncPending: false, authVersion: 0 });
  fixtures.claim.mockResolvedValue({ count: 1 });
  fixtures.runOperation.mockResolvedValue({});
  fixtures.cleanup.mockResolvedValue(true);
  fixtures.failure.mockReturnValue(null);
});

it("asks for password correction without suggesting a new link or consuming recovery access", async () => {
  const response = await POST(request("short"));
  expect(response.status).toBe(400);
  expect(await response.json()).not.toHaveProperty("requestNewLink");
  expect(fixtures.state).not.toHaveBeenCalled();
  expect(fixtures.claim).not.toHaveBeenCalled();
  expect(fixtures.runOperation).not.toHaveBeenCalled();
});

it("offers a new link when recovery access is unavailable", async () => {
  fixtures.state.mockResolvedValue({ status: "anonymous" });
  const response = await POST(request());
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ requestNewLink: true });
  expect(fixtures.runOperation).not.toHaveBeenCalled();
});

it("preserves provider rejection details and offers a new link after the grant is consumed", async () => {
  fixtures.failure.mockReturnValue(Response.json({ error: "Password rejected", code: "PROVIDER_REJECTED" }, { status: 400 }));
  const response = await POST(request());
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Password rejected", code: "PROVIDER_REJECTED", requestNewLink: true });
  expect(fixtures.claim).toHaveBeenCalled();
  expect(fixtures.runOperation).toHaveBeenCalledOnce();
});
