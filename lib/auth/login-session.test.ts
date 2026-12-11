import type { SupabaseClient } from "@supabase/supabase-js";
import type { LoginSession, UserProfile } from "@/lib/generated/prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHALLENGE_MS, REMEMBERED_SESSION_MS, SESSION_MS } from "./session-policy";

const fixtures = vi.hoisted(() => ({ profile: vi.fn(), session: vi.fn(), limit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  userProfile: { findUnique: fixtures.profile },
  loginSession: { findUnique: fixtures.session },
  loginVerificationLimit: { findUnique: fixtures.limit },
} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const signedInAt = new Date("2026-10-01T17:23:24Z");
const token = "a".repeat(43);
const user = { id: "account-1", email: "owner@example.com" };
const profile: UserProfile = {
  userId: user.id, displayName: null, role: "OWNER", isActive: true,
  authSyncPending: false, authVersion: 0, createdAt: signedInAt, updatedAt: signedInAt,
};
function session(rememberMe = true): LoginSession {
  return {
    id: "login-1", userId: user.id, supabaseSessionId: "provider-session-1", tokenHash: "stored-hash",
    purpose: "LOGIN", authVersion: 0, role: "OWNER", email: user.email, rememberMe, destination: "/",
    passwordVerifiedAt: signedInAt, verifiedAt: new Date(signedInAt.getTime() + 60_000),
    challengeExpiresAt: new Date(signedInAt.getTime() + CHALLENGE_MS), codeSentAt: signedInAt, codeSendAttempts: 1,
    expiresAt: new Date(signedInAt.getTime() + (rememberMe ? REMEMBERED_SESSION_MS : SESSION_MS)),
    revokedAt: null, createdAt: signedInAt,
  };
}
// This test double exposes only the two provider methods used by authorization.
const provider = { auth: {
  getUser: async () => ({ data: { user }, error: null }),
  getClaims: async () => ({ data: { claims: { sub: user.id, session_id: "provider-session-1" } }, error: null }),
} } as unknown as SupabaseClient;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(signedInAt.getTime() + 2 * 60_000));
  fixtures.profile.mockResolvedValue(profile);
  fixtures.session.mockResolvedValue(session());
  fixtures.limit.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe("remembered application session lifecycle", () => {
  it("authorizes an overnight remembered login after server modules restart", async () => {
    const original = await import("./login-session");
    expect(await original.resolveLoginState(provider, token)).toMatchObject({ status: "complete" });
    // Simulate a new process reading the same durable cookies/database record.
    vi.resetModules();
    vi.setSystemTime(new Date(signedInAt.getTime() + 36 * 60 * 60_000));
    const restarted = await import("./login-session");
    expect(await restarted.resolveLoginState(provider, token)).toMatchObject({ status: "complete" });
    const { cookiePersistence } = await import("./cookie-persistence");
    expect(await cookiePersistence(token)).toMatchObject({ rememberMe: true, expiresAt: session().expiresAt });
  });

  it("expires a remembered password login that never completed the email code", async () => {
    fixtures.session.mockResolvedValue({ ...session(), verifiedAt: null });
    const { resolveLoginState } = await import("./login-session");
    expect(await resolveLoginState(provider, token)).toMatchObject({ status: "pending" });
    vi.setSystemTime(new Date(signedInAt.getTime() + CHALLENGE_MS));
    expect(await resolveLoginState(provider, token)).toMatchObject({ status: "expired" });
  });

  it.each([false, true])("enforces the fixed deadline when rememberMe is %s", async (rememberMe) => {
    const stored = session(rememberMe);
    fixtures.session.mockResolvedValue(stored);
    const { resolveLoginState } = await import("./login-session");
    vi.setSystemTime(new Date(stored.expiresAt.getTime() - 1));
    expect(await resolveLoginState(provider, token)).toMatchObject({ status: "complete" });
    vi.setSystemTime(stored.expiresAt);
    expect(await resolveLoginState(provider, token)).toMatchObject({ status: "anonymous" });
  });

  it("does not complete a password challenge when a link creates a different Supabase session", async () => {
    fixtures.session.mockResolvedValue({ ...session(), verifiedAt: null, supabaseSessionId: "different-session" });
    const { resolveLoginState } = await import("./login-session");
    expect(await resolveLoginState(provider, token)).toMatchObject({ status: "anonymous" });
  });
});
