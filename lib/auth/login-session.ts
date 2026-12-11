import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import type { LoginSession, Prisma, UserProfile } from "@/lib/generated/prisma/client";
import { createClient } from "@/lib/supabase/server";
import {
  CHALLENGE_MS, LOGIN_COOKIE, authenticationTime,
  legacyEmployeeAllowed, loginCookieOptions, type IdentityClaims,
} from "@/lib/auth/session-policy";

export function hashLoginToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newLoginToken() { return randomBytes(32).toString("base64url"); }

export async function lockLoginAccount(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 20731001))`;
}

export async function readIdentity(supabase: SupabaseClient) {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.email) return null;
  const { data, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || data?.claims.sub !== user.id ||
      typeof data.claims.session_id !== "string") return null;
  return { user, claims: data.claims as IdentityClaims, sessionId: data.claims.session_id };
}

export type LoginState =
  | { status: "anonymous" }
  | { status: "disabled"; user: User; profile: UserProfile }
  | { status: "complete" | "legacy"; user: User; profile: UserProfile; session: LoginSession | null }
  | { status: "pending" | "recovery"; user: User; profile: UserProfile; session: LoginSession }
  | { status: "expired" | "attempts"; retryAt?: number };

export function sessionMatches(
  session: LoginSession, profile: UserProfile, user: User, sessionId: string, now: Date,
) {
  return session.userId === user.id && session.supabaseSessionId === sessionId &&
    session.authVersion === profile.authVersion && session.role === profile.role &&
    session.email.toLowerCase() === user.email?.toLowerCase() &&
    !session.revokedAt && session.expiresAt > now;
}

export async function resolveLoginState(supabase: SupabaseClient, token?: string): Promise<LoginState> {
  const identity = await readIdentity(supabase);
  if (!identity) return { status: "anonymous" };
  const { user, sessionId, claims } = identity;
  // Never fall back if the new schema is missing. Database errors deny access.
  const profile = await prisma.userProfile.findUnique({ where: { userId: user.id } });
  if (!profile) return { status: "anonymous" };
  if (!profile.isActive) return { status: "disabled", user, profile };
  if (profile.authSyncPending) return { status: "anonymous" };
  const now = new Date();
  if (!token) {
    // Read the table even for legacy sessions, so a missing migration fails closed.
    const installed = await prisma.loginSession.count({ where: { userId: user.id, supabaseSessionId: sessionId } });
    // A failed/revoked/new app login must never become a legacy Employee login
    // just because cleanup removed its app cookie while provider cookies remain.
    if (installed) return { status: "anonymous" };
    return legacyEmployeeAllowed(profile.role, profile.authVersion, claims, now)
      ? { status: "legacy", user, profile, session: null } : { status: "anonymous" };
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { status: "anonymous" };
  const session = await prisma.loginSession.findUnique({ where: { tokenHash: hashLoginToken(token) } });
  if (!session || !sessionMatches(session, profile, user, sessionId, now)) return { status: "anonymous" };
  if (session.purpose === "RECOVERY") return { status: "recovery", user, profile, session };
  if (!session.passwordVerifiedAt) return { status: "anonymous" };
  if (session.verifiedAt) return { status: "complete", user, profile, session };
  if (!session.challengeExpiresAt || session.challengeExpiresAt <= now) return { status: "expired" };
  const limit = await prisma.loginVerificationLimit.findUnique({ where: { userId: user.id } });
  if (limit?.cooldownUntil && limit.cooldownUntil > now) {
    return { status: "attempts", retryAt: limit.cooldownUntil.getTime() };
  }
  return { status: "pending", user, profile, session };
}

export async function getLoginState() {
  const supabase = await createClient();
  const token = (await cookies()).get(LOGIN_COOKIE)?.value;
  return resolveLoginState(supabase, token);
}

export async function writeLoginCookie(token: string, session: Pick<LoginSession, "rememberMe" | "expiresAt">) {
  (await cookies()).set(LOGIN_COOKIE, token, loginCookieOptions(session.rememberMe, session.expiresAt));
}

export async function clearLoginCookie() {
  (await cookies()).set(LOGIN_COOKIE, "", { ...loginCookieOptions(false, new Date()), maxAge: 0 });
}

export async function revokeCurrentLoginSession() {
  const token = (await cookies()).get(LOGIN_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  await prisma.loginSession.updateMany({
    where: { tokenHash: hashLoginToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAccountSessions(userId: string) {
  return prisma.$transaction(async (tx) => {
    await lockLoginAccount(tx, userId);
    await tx.userProfile.update({ where: { userId }, data: { authVersion: { increment: 1 } } });
    await tx.loginSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  });
}

export async function createRecoverySession(supabase: SupabaseClient, explicitlyVerifiedRecovery = false) {
  const identity = await readIdentity(supabase);
  if (!identity || (!explicitlyVerifiedRecovery && !authenticationTime(identity.claims, "recovery"))) return false;
  const profile = await prisma.userProfile.findUnique({ where: { userId: identity.user.id } });
  if (!profile?.isActive || profile.authSyncPending) return false;
  const token = newLoginToken();
  const session = await prisma.loginSession.create({ data: {
    userId: profile.userId, authVersion: profile.authVersion, role: profile.role,
    supabaseSessionId: identity.sessionId, email: identity.user.email!,
    tokenHash: hashLoginToken(token), purpose: "RECOVERY", expiresAt: new Date(Date.now() + CHALLENGE_MS),
  } });
  await writeLoginCookie(token, session);
  return true;
}
