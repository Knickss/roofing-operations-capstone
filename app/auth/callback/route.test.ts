import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const { createMutationClient, assertCookieWrites, exchangeCodeForSession, verifyOtp, createRecoverySession, clearLoginCookie } = vi.hoisted(() => ({
  createMutationClient: vi.fn(), assertCookieWrites: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn(),
  createRecoverySession: vi.fn(), clearLoginCookie: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createMutationClient }));
vi.mock("@/lib/auth/login-session", () => ({ createRecoverySession, clearLoginCookie }));

import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  createMutationClient.mockResolvedValue({ client: { auth: { exchangeCodeForSession, verifyOtp } }, assertCookieWrites });
  exchangeCodeForSession.mockResolvedValue({ data: { user: { id: "account-1", email: "changed@example.com" }, session: {} }, error: null });
  createRecoverySession.mockResolvedValue(true);
});

async function destination(query: Record<string, string>) {
  const url = new URL("http://localhost:4000/auth/callback");
  url.search = new URLSearchParams(query).toString();
  const response = await GET(new Request(url));
  return new URL(response.headers.get("location")!);
}

describe("email change confirmations", () => {
  it("keeps first-link acceptance pending without clearing the existing app login", async () => {
    verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: null });
    const redirect = await destination({ token_hash: "test-token", type: "email_change" });
    expect(redirect.pathname).toBe("/auth/email-change");
    expect(redirect.searchParams.get("status")).toBe("pending");
    expect(clearLoginCookie).not.toHaveBeenCalled();
    expect(createRecoverySession).not.toHaveBeenCalled();
    expect(assertCookieWrites).not.toHaveBeenCalled();
  });

  it("exchanges the final authentication code before showing completion", async () => {
    const redirect = await destination({ flow: "email-change", code: "test-code" });
    expect(exchangeCodeForSession).toHaveBeenCalledWith("test-code");
    expect(redirect.searchParams.get("status")).toBe("complete");
    expect(redirect.searchParams.has("code")).toBe(false);
  });

  it("offers session recovery when the link is opened in a browser without its verifier", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: new Error("Missing code verifier") });
    const redirect = await destination({ flow: "email-change", code: "test-code" });
    expect(redirect.pathname).toBe("/auth/email-change");
    expect(redirect.searchParams.get("status")).toBe("session-error");
  });

  it("does not present an expired link as a completed or pending change", async () => {
    const redirect = await destination({
      flow: "email-change",
      error: "access_denied",
      error_code: "otp_expired",
      next: "/reset-password",
    });
    expect(redirect.pathname).toBe("/auth/email-change");
    expect(redirect.searchParams.get("status")).toBe("invalid");
  });

  it("preserves the password recovery destination", async () => {
    const redirect = await destination({ code: "recovery-code", next: "/reset-password" });
    expect(exchangeCodeForSession).toHaveBeenCalledWith("recovery-code");
    expect(redirect.pathname).toBe("/reset-password");
  });

  it("keeps email confirmations on the result page even when next points to the dashboard", async () => {
    const redirect = await destination({ flow: "email-change", code: "test-code", next: "/" });
    expect(redirect.pathname).toBe("/auth/email-change");
    expect(redirect.searchParams.get("status")).toBe("complete");
  });

  it("shows an invalid result when token verification fails", async () => {
    verifyOtp.mockResolvedValue({ error: new Error("Token expired") });
    const redirect = await destination({ token_hash: "expired-token", type: "email_change" });
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "expired-token", type: "email_change" });
    expect(redirect.pathname).toBe("/auth/email-change");
    expect(redirect.searchParams.get("status")).toBe("invalid");
  });

  it("does not grant reset rights to a non-recovery PKCE session even with a forged destination", async () => {
    createRecoverySession.mockResolvedValue(false);
    const redirect = await destination({ code: "passwordless-code", next: "/reset-password" });
    expect(redirect.pathname).toBe("/auth/recovery");
    expect(redirect.searchParams.get("status")).toBe("invalid");
  });

  it("offers a new reset link after an expired recovery callback without forwarding provider details", async () => {
    verifyOtp.mockResolvedValue({ error: new Error("private provider detail") });
    const redirect = await destination({ token_hash: "expired-token", type: "recovery" });
    expect(redirect.pathname).toBe("/auth/recovery");
    expect(redirect.search).toBe("?status=invalid");
    expect(createRecoverySession).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("preserves an existing login when a recovery code is replayed", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: new Error("Code already used") });
    const redirect = await destination({ code: "used-code", next: "/reset-password" });
    expect(redirect.pathname).toBe("/auth/recovery");
    expect(redirect.searchParams.get("status")).toBe("invalid");
    expect(createRecoverySession).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("shows provider recovery errors without exchanging credentials or clearing an existing login", async () => {
    const redirect = await destination({ next: "/reset-password", error: "access_denied", error_code: "otp_expired" });
    expect(redirect.pathname).toBe("/auth/recovery");
    expect(createMutationClient).not.toHaveBeenCalled();
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("never routes passwordless callbacks to protected destinations", async () => {
    expect((await destination({ code: "otp-code", next: "/admin" })).pathname).toBe("/login");
    expect(createRecoverySession).not.toHaveBeenCalled();
  });

  it.each(["email", "magiclink"])("rejects old %s links without replacing or clearing the browser session", async (type) => {
    expect((await destination({ token_hash: "old-link", type, next: "/admin" })).pathname).toBe("/login");
    expect(createMutationClient).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
    expect(createRecoverySession).not.toHaveBeenCalled();
  });

  it("does not exchange a PKCE code explicitly marked as a magic link", async () => {
    expect((await destination({ code: "old-code", type: "magiclink" })).pathname).toBe("/login");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("creates a recovery-only grant after a validated recovery token", async () => {
    verifyOtp.mockResolvedValue({ data: { session: {} }, error: null });
    expect((await destination({ token_hash: "recovery-token", type: "recovery" })).pathname).toBe("/reset-password");
    expect(createRecoverySession).toHaveBeenCalledWith(expect.anything(), true);
  });

  it("clears the app cookie after a final callback while provider capture owns account invalidation", async () => {
    expect((await destination({ flow: "email-change", code: "code" })).pathname).toBe("/auth/email-change");
    expect(clearLoginCookie).toHaveBeenCalled();
  });

  it("does not complete a reply whose identity still has a pending new address", async () => {
    verifyOtp.mockResolvedValue({ data: { user: { id: "account-1", email: "old@example.com", new_email: "new@example.com" }, session: null }, error: null });
    expect((await destination({ token_hash: "partial", type: "email_change" })).searchParams.get("status")).toBe("pending");
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("accepts first-link PKCE guidance without consuming a token or granting a session", async () => {
    expect((await destination({ flow: "email-change", message: "Confirmation link accepted. Please proceed to confirm link sent to the other email" })).searchParams.get("status")).toBe("pending");
    expect(createMutationClient).not.toHaveBeenCalled();
    expect(clearLoginCookie).not.toHaveBeenCalled();
  });

  it("does not show email completion when callback cookie writes fail", async () => {
    assertCookieWrites.mockImplementation(() => { throw new Error("private cookie failure"); });
    expect((await destination({ flow: "email-change", code: "final" })).searchParams.get("status")).toBe("session-error");
  });

  it("does not issue a recovery grant when callback cookie writes fail", async () => {
    assertCookieWrites.mockImplementation(() => { throw new Error("private cookie failure"); });
    const response = await GET(new Request("http://localhost:4000/auth/callback?code=recovery&next=/reset-password"));
    const redirect = new URL(response.headers.get("location")!);
    expect(redirect.pathname).toBe("/auth/recovery");
    expect(redirect.searchParams.get("status")).toBe("unavailable");
    expect(createRecoverySession).not.toHaveBeenCalled();
  });
});
