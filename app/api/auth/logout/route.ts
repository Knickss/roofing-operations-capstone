import { authJson, authMutation } from "@/lib/auth/http";
import { cookies } from "next/headers";
import { clearLoginCookie, hashLoginToken, lockLoginAccount, readIdentity } from "@/lib/auth/login-session";
import { LOGIN_COOKIE } from "@/lib/auth/session-policy";
import { bestEffortLoginEvent } from "@/lib/auth/login-audit";
import { createMutationClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import type { SecuritySnapshot } from "@/lib/auth/login-audit";

export async function POST(request: Request) {
  return authMutation(request, async () => {
    let observed: Awaited<ReturnType<typeof createMutationClient>> | undefined;
    try { observed = await createMutationClient(); } catch { /* App revocation still proceeds. */ }
    const identity = observed ? await readIdentity(observed.client).catch(() => null) : null;
    const token = (await cookies()).get(LOGIN_COOKIE)?.value;
    let profile: SecuritySnapshot | null = null;
    let revocationFailed = false;
    try {
      const current = !identity && token && /^[A-Za-z0-9_-]{43}$/.test(token)
        ? await prisma.loginSession.findUnique({ where: { tokenHash: hashLoginToken(token) } }) : null;
      const userId = identity?.user.id ?? current?.userId;
      profile = userId ? await prisma.$transaction(async (tx) => {
        await lockLoginAccount(tx, userId);
        const snapshot = await tx.userProfile.findUnique({ where: { userId } });
        if (identity && snapshot) {
          await tx.userProfile.update({ where: { userId }, data: { authVersion: { increment: 1 } } });
          await tx.loginSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
        } else if (current) {
          await tx.loginSession.updateMany({ where: { id: current.id, revokedAt: null }, data: { revokedAt: new Date() } });
        }
        return snapshot;
      }) : null;
    } catch {
      revocationFailed = true;
      console.error("[auth] Application logout revocation unavailable.");
    }
    let providerFailed = !observed;
    let cookieFailed = false;
    if (observed) {
      try { providerFailed = Boolean((await observed.client.auth.signOut()).error); }
      catch { providerFailed = true; }
      try { observed.clearCookies(); } catch { cookieFailed = true; }
    }
    try { await clearLoginCookie(); } catch { cookieFailed = true; }
    await bestEffortLoginEvent(prisma, profile, { action: "LOGOUT_COMPLETED",
      outcome: providerFailed || revocationFailed ? "UNKNOWN" : cookieFailed ? "FAILED" : "SUCCESS",
      details: { scope: identity ? "ACCOUNT" : "CURRENT", ...(providerFailed ? { reasonCode: "PROVIDER_UNAVAILABLE" as const } :
        cookieFailed ? { reasonCode: "COOKIE_WRITE_FAILED" as const } : {}) } }, request, Boolean(identity));
    if (revocationFailed || providerFailed || cookieFailed) return authJson({ error: revocationFailed
      ? "Sign-out could not finish. Close this browser and try again."
      : "Application access has been revoked, but sign-out cleanup could not finish. Close this browser and sign in again." }, { status: 503 });
    return authJson({ success: true });
  });
}
