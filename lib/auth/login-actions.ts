import "server-only";
import { randomUUID } from "node:crypto";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { preferredLoginDestination } from "@/lib/user-preferences";
import type { LoginSession, Prisma, UserProfile } from "@/lib/generated/prisma/client";
import { CookieWriteError, createMutationClient } from "@/lib/supabase/server";
import { createIsolatedClient } from "@/lib/supabase/isolated";
import { authJson } from "@/lib/auth/http";
import { validRecord } from "@/lib/auth/user-management";
import { isAdministratorRole } from "@/lib/auth/policy";
import { checkLoginPassword } from "./password-login-limit";
import {
  clearLoginCookie, getLoginState, hashLoginToken, lockLoginAccount,
  newLoginToken, readIdentity, sessionMatches, writeLoginCookie,
} from "@/lib/auth/login-session";
import { bestEffortLoginEvent, recordLoginEvent, type SecuritySnapshot } from "./login-audit";
import type { AuditDetails } from "@/lib/audit/registry";
import {
  CHALLENGE_MS, CODE_LENGTH, LOGIN_COOKIE, MAX_CODE_FAILURES, REMEMBERED_SESSION_MS,
  RESEND_MS, SESSION_MS, LOGIN_COOLDOWN_MS, CODE_SEND_WINDOW_MS,
  MAX_ACCOUNT_CODE_SENDS, MAX_CHALLENGE_CODE_SENDS,
} from "@/lib/auth/session-policy";

const transactionOptions = { maxWait: 5_000, timeout: 30_000 };
type Delivery = { delivered: boolean; code: string; retryAt: number;
  sendsRemaining?: number;
  reasonCode: "SENT" | "RESEND_COOLDOWN" | "THROTTLED" | "PROVIDER_REJECTED" | "PROVIDER_UNAVAILABLE" };
type ChallengeError = "LOGIN_REQUIRED" | "CHALLENGE_EXPIRED" | "ATTEMPT_LIMIT" |
  "INCORRECT_CODE" | "AUTH_UNAVAILABLE" | "VERIFICATION_THROTTLED" | "ACCOUNT_DISABLED";
type ChallengeFailure = { error: ChallengeError; status: number; profile: UserProfile | null;
  remainingAttempts?: number; retryAt?: number; lockout?: AuditDetails<"LOGIN_VERIFICATION_LOCKED"> };

async function loadLimit(tx: Prisma.TransactionClient, userId: string, now: Date) {
  let limit = await tx.loginVerificationLimit.upsert({
    where: { userId }, create: { userId, failureWindowStart: now }, update: {},
  });
  if (limit.cooldownUntil ? limit.cooldownUntil <= now : limit.failureWindowStart.getTime() + CHALLENGE_MS <= now.getTime()) {
    limit = await tx.loginVerificationLimit.update({ where: { userId }, data: { failureWindowStart: now, failures: 0, cooldownUntil: null } });
  }
  // Honor a restriction created by the previous fixed-window implementation.
  if (!limit.cooldownUntil && limit.failures >= MAX_CODE_FAILURES) {
    limit = await tx.loginVerificationLimit.update({ where: { userId }, data: { cooldownUntil: new Date(now.getTime() + LOGIN_COOLDOWN_MS) } });
  }
  return limit;
}

function providerReason(error: { status?: number; code?: string }) {
  if (error.status === 429 || ["over_request_rate_limit", "over_email_send_rate_limit"].includes(error.code ?? "")) return "THROTTLED";
  if ((error.status ?? 0) >= 500) return "PROVIDER_UNAVAILABLE";
  return "PROVIDER_REJECTED";
}

async function sendCode(tx: Prisma.TransactionClient, session: LoginSession, now: Date): Promise<Delivery> {
  const limit = await loadLimit(tx, session.userId, now);
  const previousSends = session.codeSendAttempts || (session.codeSentAt ? 1 : 0);
  const sendsRemaining = Math.max(0, MAX_CHALLENGE_CODE_SENDS - previousSends);
  if (!sendsRemaining) return { delivered: false, code: "CHALLENGE_SEND_LIMIT", reasonCode: "THROTTLED", retryAt: 0, sendsRemaining: 0 };
  const sendAttemptTimes = limit.sendAttemptTimes.filter((time) => time.getTime() > now.getTime() - CODE_SEND_WINDOW_MS);
  if (sendAttemptTimes.length >= MAX_ACCOUNT_CODE_SENDS) return { delivered: false, code: "ACCOUNT_SEND_LIMIT", reasonCode: "THROTTLED",
    retryAt: sendAttemptTimes[0].getTime() + CODE_SEND_WINDOW_MS, sendsRemaining };
  const retryAt = limit.lastSendAttemptAt ? limit.lastSendAttemptAt.getTime() + RESEND_MS : 0;
  if (retryAt > now.getTime()) return { delivered: false, code: "RESEND_COOLDOWN", reasonCode: "RESEND_COOLDOWN", retryAt, sendsRemaining };
  // External failures still consume the account-wide cooldown. Audit failures
  // cannot roll back this protection after the provider request.
  await tx.loginVerificationLimit.update({ where: { userId: session.userId }, data: { lastSendAttemptAt: now, sendAttemptTimes: [...sendAttemptTimes, now] } });
  await tx.loginSession.update({ where: { id: session.id }, data: { codeSendAttempts: previousSends + 1 } });
  const result = await (async () => createIsolatedClient().auth.signInWithOtp({
    email: session.email, options: { shouldCreateUser: false },
  }))().catch(() => null);
  if (!result || result.error) {
    console.warn("[auth] Code delivery failed.");
    return { delivered: false, code: "DELIVERY_FAILED", reasonCode: result?.error ? providerReason(result.error) : "PROVIDER_UNAVAILABLE", retryAt: now.getTime() + RESEND_MS, sendsRemaining: sendsRemaining - 1 };
  }
  await tx.loginSession.update({ where: { id: session.id }, data: { codeSentAt: now } });
  // Acknowledgment does not prove mailbox delivery.
  return { delivered: true, code: "CODE_SENT", reasonCode: "SENT", retryAt: now.getTime() + RESEND_MS, sendsRemaining: sendsRemaining - 1 };
}

function deliveryOutcome(delivery: Delivery) {
  return delivery.delivered ? "SUCCESS" : delivery.reasonCode === "PROVIDER_UNAVAILABLE" ? "UNKNOWN" :
    delivery.reasonCode === "PROVIDER_REJECTED" ? "FAILED" : "BLOCKED";
}
function publicDelivery({ delivered, code, retryAt, sendsRemaining }: Delivery) { return { delivered, code, retryAt, sendsRemaining }; }

async function discardProviderSession(client: SupabaseClient) {
  try {
    if ((await client.auth.signOut({ scope: "local" })).error) console.error("[auth] Provider session cleanup unavailable.");
  }
  catch { console.error("[auth] Provider session cleanup unavailable."); }
}

async function installLogin(
  request: Request, session: LoginSession, token: string, providerSession: Session,
  isolated: SupabaseClient, profile: SecuritySnapshot, complete: boolean, correlationId: string,
) {
  let observed: Awaited<ReturnType<typeof createMutationClient>> | undefined;
  let reasonCode: "COOKIE_WRITE_FAILED" | "SESSION_INSTALL_FAILED" | "SESSION_INVALIDATED" = "COOKIE_WRITE_FAILED";
  try {
    // The database record is not authorized yet. Cookie writes happen outside
    // Prisma transactions, including the callback's resolved persistence policy.
    await writeLoginCookie(token, session);
    observed = await createMutationClient(session);
    reasonCode = "SESSION_INSTALL_FAILED";
    const installed = await observed.client.auth.setSession({
      access_token: providerSession.access_token, refresh_token: providerSession.refresh_token,
    });
    if (installed.error) throw new Error("Session installation failed.");
    observed.assertCookieWrites();
    const identity = await readIdentity(observed.client);
    if (!identity || identity.user.id !== session.userId || identity.sessionId !== session.supabaseSessionId ||
        identity.user.email?.toLowerCase() !== session.email.toLowerCase()) throw new Error("Session installation failed.");
    reasonCode = "SESSION_INSTALL_FAILED";
    await prisma.$transaction(async (tx) => {
      await lockLoginAccount(tx, session.userId);
      // Profile mutations use a different management lock. Protect this final
      // authorization snapshot from their invalidation triggers until commit.
      await tx.$queryRaw`SELECT "userId" FROM public."UserProfile" WHERE "userId" = ${session.userId}::uuid FOR SHARE`;
      const current = await tx.loginSession.findUnique({ where: { id: session.id } });
      const currentProfile = await tx.userProfile.findUnique({ where: { userId: session.userId } });
      const now = new Date();
      if (!current || !currentProfile?.isActive || currentProfile.authSyncPending || current.verifiedAt ||
          current.tokenHash !== hashLoginToken(token) || !sessionMatches(current, currentProfile, identity.user, identity.sessionId, now) ||
          (isAdministratorRole(current.role) && (!current.challengeExpiresAt || current.challengeExpiresAt <= now))) {
        reasonCode = "SESSION_INVALIDATED";
        throw new Error("Sign-in authorization changed.");
      }
      if (complete) {
        // Authorization and its success event commit together after installation.
        try {
          await recordLoginEvent(tx, currentProfile, { action: "LOGIN_COMPLETED", outcome: "SUCCESS",
            details: { verificationRequired: isAdministratorRole(current.role) } }, request, true, correlationId);
        } catch {
          console.error("[audit] Login success could not be recorded.");
          throw new Error("Login audit unavailable.");
        }
        const finalizedAt = new Date();
        const changed = await tx.loginSession.updateMany({ where: {
          id: current.id, tokenHash: hashLoginToken(token), purpose: "LOGIN", verifiedAt: null, revokedAt: null,
          expiresAt: { gt: finalizedAt },
          ...(isAdministratorRole(current.role) ? { challengeExpiresAt: { gt: finalizedAt } } : {}),
        }, data: { verifiedAt: finalizedAt } });
        if (changed.count !== 1) {
          reasonCode = "SESSION_INVALIDATED";
          throw new Error("Sign-in authorization changed.");
        }
      }
    }, transactionOptions);
    return true;
  } catch (error) {
    if (error instanceof CookieWriteError) reasonCode = "COOKIE_WRITE_FAILED";
    console.error("[auth] Sign-in session installation unavailable.");
    // Revocation remains independent of audit availability.
    try { await prisma.loginSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date() } }); }
    catch { console.error("[auth] Sign-in session revocation unavailable."); }
    await discardProviderSession(isolated);
    if (!observed) {
      try { observed = await createMutationClient(session); }
      catch { console.error("[auth] Authentication cookie cleanup unavailable."); }
    }
    if (observed) {
      await discardProviderSession(observed.client);
      try { observed.clearCookies(); } catch { console.error("[auth] Authentication cookie cleanup unavailable."); }
    }
    try { await clearLoginCookie(); } catch { console.error("[auth] Authentication cookie cleanup unavailable."); }
    await bestEffortLoginEvent(prisma, profile, { action: "LOGIN_SESSION_FAILED", outcome: "FAILED", details: { reasonCode } }, request, true, correlationId);
    return false;
  }
}

export async function passwordLogin(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  if (!validRecord(body) || Object.keys(body).some((key) => !["email", "password", "rememberMe", "next"].includes(key)) ||
      typeof body.email !== "string" || typeof body.password !== "string" || typeof body.rememberMe !== "boolean") {
    return authJson({ error: "Invalid sign-in request." }, { status: 400 });
  }
  const email = body.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /[\u0000-\u001f\u007f]/u.test(email) ||
      body.password.length === 0 || body.password.length > 1024) {
    return authJson({ error: "Enter a valid email and password." }, { status: 400 });
  }
  const correlationId = randomUUID();
  let isolated: SupabaseClient;
  try { isolated = createIsolatedClient(); }
  catch {
    await bestEffortLoginEvent(prisma, null, { action: "PASSWORD_AUTHENTICATION", outcome: "UNKNOWN",
      details: { purpose: "LOGIN", reasonCode: "PROVIDER_UNAVAILABLE" } }, request, false, correlationId);
    return authJson({ error: "Sign-in is temporarily unavailable. Please try again." }, { status: 503 });
  }
  const passwordCheck = await checkLoginPassword(isolated, email, body.password);
  const { response } = passwordCheck;
  if (passwordCheck.retryAt) {
    await bestEffortLoginEvent(prisma, null, { action: "PASSWORD_AUTHENTICATION", outcome: "BLOCKED",
      details: { purpose: "LOGIN", reasonCode: "THROTTLED" } }, request, false, correlationId);
    return authJson({ error: "Too many unsuccessful sign-in attempts. Please wait before trying again.",
      code: "PASSWORD_COOLDOWN", retryAt: passwordCheck.retryAt, serverNow: Date.now() }, { status: 429 });
  }
  const { data, error } = response ?? { data: null, error: null };
  if (!response || error || !data?.session || !data.user?.email) {
    const reasonCode = error?.status === 429 || error?.code === "over_request_rate_limit" ? "THROTTLED" :
      (error?.status ?? 0) >= 500 ? "PROVIDER_UNAVAILABLE" : error?.code === "user_banned" ? "ACCOUNT_DISABLED" :
        error?.code === "invalid_credentials" ? "INVALID_CREDENTIALS" : "PROVIDER_UNAVAILABLE";
    await bestEffortLoginEvent(prisma, null, { action: "PASSWORD_AUTHENTICATION",
      outcome: reasonCode === "PROVIDER_UNAVAILABLE" ? "UNKNOWN" : reasonCode === "INVALID_CREDENTIALS" ? "FAILED" : "BLOCKED",
      details: { purpose: "LOGIN", reasonCode } }, request, false, correlationId);
    if (data?.session) await discardProviderSession(isolated);
    return authJson({ remainingAttempts: passwordCheck.remainingAttempts, error: reasonCode === "THROTTLED" ? "Too many sign-in requests. Please wait and try again." :
      reasonCode === "PROVIDER_UNAVAILABLE" ? "Sign-in is temporarily unavailable. Please try again." :
        reasonCode === "ACCOUNT_DISABLED" ? "This account is deactivated. Contact your administrator for access." : "The email or password is incorrect." },
    { status: reasonCode === "THROTTLED" ? 429 : reasonCode === "PROVIDER_UNAVAILABLE" ? 503 : reasonCode === "ACCOUNT_DISABLED" ? 403 : 401 });
  }
  const identity = await readIdentity(isolated).catch(() => null);
  if (!identity || identity.user.id !== data.user.id || identity.user.email?.toLowerCase() !== email) {
    await discardProviderSession(isolated);
    await bestEffortLoginEvent(prisma, null, { action: "PASSWORD_AUTHENTICATION", outcome: "UNKNOWN",
      details: { purpose: "LOGIN", reasonCode: "PROVIDER_UNAVAILABLE" } }, request, false, correlationId);
    return authJson({ error: "Your account could not be verified. Please try again." }, { status: 503 });
  }
  const token = newLoginToken();
  const previousToken = (await cookies()).get(LOGIN_COOKIE)?.value;
  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      await lockLoginAccount(tx, identity.user.id);
      const profile = await tx.userProfile.findUnique({ where: { userId: identity.user.id } });
      if (!profile?.isActive || profile.authSyncPending) return { profile, error: "ACCOUNT_DISABLED" as const, status: 403 };
      const now = new Date();
      const needsCode = isAdministratorRole(profile.role);
      const limit = needsCode ? await loadLimit(tx, profile.userId, now) : null;
      if (limit?.cooldownUntil && limit.cooldownUntil > now) {
        return { profile, error: "ATTEMPT_LIMIT" as const, status: 429, retryAt: limit.cooldownUntil.getTime() };
      }
      if (previousToken) await tx.loginSession.updateMany({
        where: { tokenHash: hashLoginToken(previousToken), revokedAt: null }, data: { revokedAt: now },
      });
      const session = await tx.loginSession.create({ data: {
        userId: profile.userId, supabaseSessionId: identity.sessionId, tokenHash: hashLoginToken(token),
        authVersion: profile.authVersion, role: profile.role, email: data.user.email!,
        rememberMe: body.rememberMe as boolean, destination: preferredLoginDestination(body.next, data.user.user_metadata),
        passwordVerifiedAt: now, verifiedAt: null,
        challengeExpiresAt: needsCode ? new Date(now.getTime() + CHALLENGE_MS) : null,
        expiresAt: new Date(now.getTime() + (body.rememberMe ? REMEMBERED_SESSION_MS : SESSION_MS)),
      } });
      return { profile, session, delivery: needsCode ? await sendCode(tx, session, now) : null };
    }, transactionOptions);
  } catch {
    await discardProviderSession(isolated);
    throw new Error("Sign-in preparation unavailable.");
  }
  await bestEffortLoginEvent(prisma, result.profile, { action: "PASSWORD_AUTHENTICATION",
    outcome: result.error === "ACCOUNT_DISABLED" ? "BLOCKED" : "SUCCESS",
    details: { purpose: "LOGIN", reasonCode: result.error === "ACCOUNT_DISABLED" ? "ACCOUNT_DISABLED" :
      result.profile && isAdministratorRole(result.profile.role) ? "VERIFICATION_REQUIRED" : "ACCEPTED" } }, request, true, correlationId);
  if (result.error) {
    await discardProviderSession(isolated);
    if (result.error === "ATTEMPT_LIMIT") await bestEffortLoginEvent(prisma, result.profile,
      { action: "LOGIN_CODE_VERIFIED", outcome: "BLOCKED", details: { reasonCode: "ATTEMPT_LIMIT" } }, request, true, correlationId);
    return authJson({ error: result.error === "ATTEMPT_LIMIT" ? "Too many incorrect codes. Please wait before signing in again." :
      "This account is unavailable. Contact your administrator.", code: result.error === "ATTEMPT_LIMIT" ? "ATTEMPT_LIMIT" : undefined,
      retryAt: result.retryAt, serverNow: Date.now() }, { status: result.status });
  }
  if (result.delivery) await bestEffortLoginEvent(prisma, result.profile, { action: "LOGIN_CODE_SENT", outcome: deliveryOutcome(result.delivery),
    details: { resend: false, reasonCode: result.delivery.reasonCode } }, request, true, correlationId);
  if (!await installLogin(request, result.session, token, data.session, isolated, result.profile, !result.delivery, correlationId)) {
    return authJson({ error: "Your sign-in session could not be saved. Please sign in again." }, { status: 503 });
  }
  return authJson({ destination: result.delivery ? "/verify-code" : result.session.destination,
    verificationRequired: Boolean(result.delivery), delivery: result.delivery ? publicDelivery(result.delivery) : null });
}

export function pendingError(status: string, retryAt?: number) {
  if (status === "expired") return authJson({ error: "Your code has expired. Sign in again to get a new code.", code: "CHALLENGE_EXPIRED" }, { status: 410 });
  if (status === "attempts") return authJson({ error: "Too many incorrect codes. Sign in again after the cooldown ends.", code: "ATTEMPT_LIMIT", retryAt, serverNow: Date.now() }, { status: 429 });
  return authJson({ error: "Please sign in again.", code: "LOGIN_REQUIRED" }, { status: 401 });
}

async function recordChallengeFailure(profile: SecuritySnapshot | null, action: "verify" | "resend", error: ChallengeError,
  request: Request, correlationId: string, remainingAttempts?: number, authenticated = true) {
  const reasonCode = error === "INCORRECT_CODE" ? "INVALID_CODE" : error === "AUTH_UNAVAILABLE" ? "PROVIDER_UNAVAILABLE" :
    error === "VERIFICATION_THROTTLED" ? "THROTTLED" : error;
  const outcome = error === "AUTH_UNAVAILABLE" ? "UNKNOWN" : error === "INCORRECT_CODE" ? "FAILED" : "BLOCKED";
  await bestEffortLoginEvent(prisma, profile, action === "verify" ?
    { action: "LOGIN_CODE_VERIFIED", outcome, details: { reasonCode, ...(remainingAttempts === undefined ? {} : { remainingAttempts }) } } :
    { action: "LOGIN_CODE_SENT", outcome, details: { resend: true, reasonCode: reasonCode === "INVALID_CODE" ? "LOGIN_REQUIRED" : reasonCode } },
  request, authenticated, correlationId);
}

export async function challengeAction(request: Request, action: "verify" | "resend") {
  const state = await getLoginState();
  const correlationId = randomUUID();
  if (state.status !== "pending") {
    const blocked = "profile" in state ? null : await blockedChallenge();
    const reason = blocked?.reason ?? (state.status === "expired" ? "CHALLENGE_EXPIRED" : state.status === "attempts" ? "ATTEMPT_LIMIT" :
      state.status === "disabled" ? "ACCOUNT_DISABLED" : "LOGIN_REQUIRED");
    await recordChallengeFailure("profile" in state ? state.profile : blocked?.profile ?? null, action, reason, request, correlationId, undefined, "profile" in state);
    return pendingError(reason === "ATTEMPT_LIMIT" ? "attempts" : reason === "CHALLENGE_EXPIRED" ? "expired" : state.status,
      blocked?.retryAt ?? (state.status === "attempts" ? state.retryAt : undefined));
  }
  let code = "";
  if (action === "verify") {
    const body: unknown = await request.json().catch(() => null);
    if (!validRecord(body) || Object.keys(body).some((key) => key !== "code") || typeof body.code !== "string") {
      return authJson({ error: "Enter the verification code." }, { status: 400 });
    }
    code = body.code.trim();
  }
  const newToken = newLoginToken();
  const result = await prisma.$transaction(async (tx) => {
    await lockLoginAccount(tx, state.user.id);
    const session = await tx.loginSession.findUnique({ where: { id: state.session.id } });
    const profile = await tx.userProfile.findUnique({ where: { userId: state.user.id } });
    const now = new Date();
    const fail = (error: ChallengeError, status: number): ChallengeFailure => ({ error, status, profile });
    if (!profile?.isActive || profile.authSyncPending) return fail("ACCOUNT_DISABLED", 403);
    const limit = await loadLimit(tx, state.user.id, now);
    if (limit.cooldownUntil && limit.cooldownUntil > now) return { ...fail("ATTEMPT_LIMIT", 429), retryAt: limit.cooldownUntil.getTime() };
    if (!session || session.verifiedAt || session.tokenHash !== state.session.tokenHash ||
        !sessionMatches(session, profile, state.user, state.session.supabaseSessionId, now)) return fail("LOGIN_REQUIRED", 401);
    if (!session.challengeExpiresAt || session.challengeExpiresAt <= now) return fail("CHALLENGE_EXPIRED", 410);
    if (action === "resend") return { profile, delivery: await sendCode(tx, session, now) };
    let isolated: SupabaseClient;
    try { isolated = createIsolatedClient(); } catch { return fail("AUTH_UNAVAILABLE", 503); }
    // Supplied malformed codes consume an attempt; missing fields do not.
    const verification = new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)
      ? await isolated.auth.verifyOtp({ email: session.email, token: code, type: "email" }).catch(() => null) : undefined;
    if (verification === null) return fail("AUTH_UNAVAILABLE", 503);
    if (verification?.error) {
      const reason = providerReason(verification.error);
      if (reason === "THROTTLED") return fail("VERIFICATION_THROTTLED", 429);
      if (reason === "PROVIDER_UNAVAILABLE" || !["otp_expired", "invalid_credentials"].includes(verification.error.code ?? "")) return fail("AUTH_UNAVAILABLE", 503);
    }
    if (verification && !verification.error && !verification.data.session) return fail("AUTH_UNAVAILABLE", 503);
    const identity = verification && !verification.error && verification.data.session ? await readIdentity(isolated).catch(() => null) : null;
    if (verification && !verification.error && verification.data.session && !identity) {
      await discardProviderSession(isolated);
      return fail("AUTH_UNAVAILABLE", 503);
    }
    if (!identity || identity.user.id !== session.userId || identity.user.email?.toLowerCase() !== session.email.toLowerCase()) {
      if (verification?.data.session) await discardProviderSession(isolated);
      const failures = limit.failures + 1;
      const failedAt = new Date();
      const cooldownUntil = failures >= MAX_CODE_FAILURES ? new Date(failedAt.getTime() + LOGIN_COOLDOWN_MS) : null;
      await tx.loginVerificationLimit.update({ where: { userId: session.userId }, data: { failures, cooldownUntil,
        ...(limit.failures === 0 ? { failureWindowStart: failedAt } : {}) } });
      if (failures >= MAX_CODE_FAILURES) await tx.loginSession.updateMany({
        where: { userId: session.userId, purpose: "LOGIN", verifiedAt: null, revokedAt: null }, data: { revokedAt: now },
      });
      return { profile, error: failures >= MAX_CODE_FAILURES ? "ATTEMPT_LIMIT" as const : "INCORRECT_CODE" as const,
        status: failures >= MAX_CODE_FAILURES ? 429 : 400, remainingAttempts: MAX_CODE_FAILURES - failures, retryAt: cooldownUntil?.getTime(),
        lockout: failures === MAX_CODE_FAILURES ? { failures, windowStartedAt: limit.failureWindowStart.toISOString(),
          retryAt: cooldownUntil!.toISOString() } : undefined };
    }
    const completedAt = new Date();
    const currentProfile = await tx.userProfile.findUnique({ where: { userId: session.userId } });
    if (!currentProfile?.isActive || currentProfile.authSyncPending || currentProfile.authVersion !== session.authVersion ||
        currentProfile.role !== session.role || session.challengeExpiresAt <= completedAt) {
      await discardProviderSession(isolated);
      return fail("CHALLENGE_EXPIRED", 410);
    }
    const claimed = await tx.loginSession.update({ where: { id: session.id }, data: {
      supabaseSessionId: identity.sessionId, tokenHash: hashLoginToken(newToken),
    } });
    await tx.loginVerificationLimit.update({ where: { userId: session.userId }, data: { failures: 0, cooldownUntil: null, failureWindowStart: completedAt } });
    // Claim the challenge by rotating its binding under the account lock.
    // verifiedAt remains null until cookies and the success audit commit.
    return { profile, session: claimed, supabaseSession: verification!.data.session!, isolated };
  }, transactionOptions);
  if ("error" in result) {
    await recordChallengeFailure(result.profile, action, result.remainingAttempts === undefined ? result.error : "INCORRECT_CODE", request, correlationId, result.remainingAttempts);
    if (result.lockout) await bestEffortLoginEvent(prisma, result.profile,
      { action: "LOGIN_VERIFICATION_LOCKED", outcome: "BLOCKED", details: result.lockout }, request, true, correlationId);
    const messages: Record<ChallengeError, string> = {
      INCORRECT_CODE: "That code is incorrect or has already been used. Try again.",
      CHALLENGE_EXPIRED: "Your code has expired. Sign in again to get a new code.",
      ATTEMPT_LIMIT: "Too many incorrect codes. Wait for the attempt limit to clear, then sign in again.",
      LOGIN_REQUIRED: "Please sign in again.", AUTH_UNAVAILABLE: "Verification is temporarily unavailable. Please try again.",
      ACCOUNT_DISABLED: "This account is unavailable. Contact your administrator.",
      VERIFICATION_THROTTLED: "Too many verification requests. Please wait and try again. Your code attempts have not been used.",
    };
    return authJson({ error: messages[result.error], code: result.error, remainingAttempts: result.remainingAttempts,
      retryAt: result.retryAt, serverNow: Date.now() }, { status: result.status });
  }
  if ("delivery" in result && result.delivery) {
    const delivery = result.delivery;
    await bestEffortLoginEvent(prisma, result.profile, { action: "LOGIN_CODE_SENT", outcome: deliveryOutcome(delivery),
      details: { resend: true, reasonCode: delivery.reasonCode } }, request, true, correlationId);
    return authJson({ ...publicDelivery(delivery), error: delivery.delivered ? undefined : delivery.code === "RESEND_COOLDOWN" ?
      "Please wait before requesting another code." : delivery.code === "CHALLENGE_SEND_LIMIT" ?
      "You have requested the maximum number of codes for this sign-in. Use the latest code or start a new sign-in." : delivery.code === "ACCOUNT_SEND_LIMIT" ?
      "Too many code requests. Wait for the countdown before requesting another code." : "We could not send your code. Try Resend when the countdown ends.", serverNow: Date.now() },
    { status: delivery.delivered ? 200 : delivery.code === "DELIVERY_FAILED" ? 502 : 429 });
  }
  await bestEffortLoginEvent(prisma, result.profile, { action: "LOGIN_CODE_VERIFIED", outcome: "SUCCESS", details: { reasonCode: "ACCEPTED" } }, request, true, correlationId);
  if (!await installLogin(request, result.session, newToken, result.supabaseSession, result.isolated, result.profile, true, correlationId)) {
    return authJson({ error: "Your session could not be saved. Please sign in again." }, { status: 503 });
  }
  return authJson({ destination: result.session.destination });
}

async function blockedChallenge(): Promise<{ profile: UserProfile | null; reason: ChallengeError; retryAt?: number } | null> {
  const token = (await cookies()).get(LOGIN_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const session = await prisma.loginSession.findUnique({ where: { tokenHash: hashLoginToken(token) } });
  if (!session || session.purpose !== "LOGIN" || session.verifiedAt) return null;
  const profile = await prisma.userProfile.findUnique({ where: { userId: session.userId } });
  const limit = await prisma.loginVerificationLimit.findUnique({ where: { userId: session.userId } });
  const reason = limit?.cooldownUntil && limit.cooldownUntil.getTime() > Date.now() ? "ATTEMPT_LIMIT" :
    session.challengeExpiresAt && session.challengeExpiresAt <= new Date() ? "CHALLENGE_EXPIRED" : "LOGIN_REQUIRED";
  return { profile, reason, retryAt: reason === "ATTEMPT_LIMIT" ? limit?.cooldownUntil?.getTime() : undefined };
}

export async function challengeDetails() {
  const state = await getLoginState();
  if (state.status === "complete" || state.status === "legacy") return authJson({ destination: state.session?.destination ?? "/" });
  if (state.status !== "pending") {
    const blocked = await blockedChallenge();
    return pendingError(blocked?.reason === "ATTEMPT_LIMIT" ? "attempts" : state.status, blocked?.retryAt);
  }
  const limit = await prisma.loginVerificationLimit.findUnique({ where: { userId: state.user.id } });
  const now = Date.now();
  const times = (limit?.sendAttemptTimes ?? []).filter((time) => time.getTime() > now - CODE_SEND_WINDOW_MS);
  const retryAt = Math.max(limit?.lastSendAttemptAt ? limit.lastSendAttemptAt.getTime() + RESEND_MS : 0,
    times.length >= MAX_ACCOUNT_CODE_SENDS ? times[0].getTime() + CODE_SEND_WINDOW_MS : 0);
  const activeFailures = limit && limit.failureWindowStart.getTime() + CHALLENGE_MS > now ? limit.failures : 0;
  return authJson({ recipient: state.session.email, expiresAt: state.session.challengeExpiresAt!.getTime(), retryAt,
    remainingAttempts: Math.max(0, MAX_CODE_FAILURES - activeFailures), sendsRemaining: Math.max(0, MAX_CHALLENGE_CODE_SENDS - (state.session.codeSendAttempts || (state.session.codeSentAt ? 1 : 0))),
    serverNow: now, deliveryFailed: !state.session.codeSentAt });
}

export async function cancelPendingLogin(request?: Request) {
  const state = await getLoginState();
  const token = (await cookies()).get(LOGIN_COOKIE)?.value;
  let cancelledProfile: UserProfile | null = null;
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const candidate = await prisma.loginSession.findUnique({ where: { tokenHash: hashLoginToken(token) } });
    if (candidate?.purpose === "LOGIN" && !candidate.verifiedAt && !candidate.revokedAt) {
      cancelledProfile = await prisma.$transaction(async (tx) => {
        await lockLoginAccount(tx, candidate.userId);
        const changed = await tx.loginSession.updateMany({
          where: { id: candidate.id, tokenHash: hashLoginToken(token), purpose: "LOGIN", verifiedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
        });
        return changed.count ? tx.userProfile.findUnique({ where: { userId: candidate.userId } }) : null;
      });
    }
  }
  if (state.status !== "complete" && state.status !== "legacy") {
    try {
      const observed = await createMutationClient();
      await discardProviderSession(observed.client);
      observed.clearCookies();
    } catch { console.error("[auth] Pending sign-in cookie cleanup unavailable."); }
    await clearLoginCookie();
  }
  if (cancelledProfile) await bestEffortLoginEvent(prisma, cancelledProfile,
    { action: "LOGIN_CANCELLED", outcome: "SUCCESS", details: {} }, request);
  return authJson({ success: true });
}
