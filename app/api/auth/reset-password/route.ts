import { prisma } from "@/lib/prisma";
import { authJson, authMutation } from "@/lib/auth/http";
import { getLoginState, lockLoginAccount } from "@/lib/auth/login-session";
import { isStrongPassword } from "@/lib/auth/policy";
import { validRecord } from "@/lib/auth/user-management";
import { clearCredentialSession, credentialFailure, credentialIntent, runCredentialOperation, type CredentialResult } from "@/lib/auth/credential-operations";
import { recordSecurityStateDenied } from "@/lib/auth/security-audit";

export async function POST(request: Request) {
  return authMutation(request, async () => {
    const body: unknown = await request.json().catch(() => null);
    if (!validRecord(body) || Object.keys(body).some((key) => !["password", "confirmPassword"].includes(key)) ||
        typeof body.password !== "string" || body.password.length > 1024 || !isStrongPassword(body.password) || body.confirmPassword !== body.password) {
      return authJson({ error: "Use matching passwords with at least 8 characters, a letter, number, and symbol." }, { status: 400 });
    }
    const password = body.password;
    const state = await getLoginState();
    if (state.status !== "recovery") {
      await recordSecurityStateDenied(state, "CHANGE_PASSWORD", request);
      return authJson({ error: "This recovery link is invalid or has expired. Request a new recovery email.", requestNewLink: true }, { status: 401 });
    }
    // Consume the recovery grant and invalidate all logins before the provider
    // mutation. This remains safe if the external request succeeds then times out.
    const claimed = await prisma.$transaction(async (tx) => {
      await lockLoginAccount(tx, state.user.id);
      const profile = await tx.userProfile.findUnique({ where: { userId: state.user.id } });
      if (!profile?.isActive || profile.authSyncPending || profile.authVersion !== state.session.authVersion) return null;
      const claim = await tx.loginSession.updateMany({
        where: { id: state.session.id, revokedAt: null, expiresAt: { gt: new Date() }, purpose: "RECOVERY" },
        data: { revokedAt: new Date() },
      });
      if (claim.count !== 1) return null;
      await tx.userProfile.update({ where: { userId: state.user.id }, data: { authVersion: { increment: 1 } } });
      await tx.loginSession.updateMany({ where: { userId: state.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      return profile;
    });
    if (!claimed) {
      await recordSecurityStateDenied(state, "CHANGE_PASSWORD", request);
      return authJson({ error: "This recovery link has already been used. Request another recovery email.", requestNewLink: true }, { status: 401 });
    }
    let operation: CredentialResult | undefined;
    try {
      operation = await runCredentialOperation(credentialIntent("PASSWORD_RESET", claimed, request),
        (client) => client.auth.updateUser({ password }));
      const cleaned = await clearCredentialSession(operation);
      const failure = credentialFailure(operation, "password update", cleaned);
      if (!failure) return authJson({ success: true });
      const result: unknown = await failure.json();
      // Provider work consumes the grant even if the password update fails.
      return authJson({ ...(validRecord(result) ? result : {}), requestNewLink: true }, { status: failure.status });
    } catch {
      await clearCredentialSession(operation);
      console.error("[auth] Password reset request unavailable.");
      return authJson({ error: "The password reset request could not be started. Request a new recovery email.", requestNewLink: true }, { status: 503 });
    }
  });
}
