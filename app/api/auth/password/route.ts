import { authJson as json, authMutation } from "@/lib/auth/http";
import { lockLoginAccount } from "@/lib/auth/login-session";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { isStrongPassword } from "@/lib/auth/policy";
import { lockUserManagement, validRecord } from "@/lib/auth/user-management";
import { requireSecurityActor, verifySecurityPassword } from "@/lib/auth/security-audit";
import { clearCredentialSession, credentialFailure, credentialIntent, runCredentialOperation, type CredentialResult } from "@/lib/auth/credential-operations";

export async function PATCH(request: Request) {
  return authMutation(request, () => changePassword(request));
}

async function changePassword(request: Request) {
  const user = await requireSecurityActor(undefined, "CHANGE_PASSWORD", request);
  if (isAuthError(user)) return user;

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) {
    return json({ error: "Invalid password change request." }, { status: 400 });
  }
  const allowedFields = new Set(["currentPassword", "password", "confirmPassword"]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return json(
      { error: "Unsupported password change fields were supplied." },
      { status: 400 },
    );
  }
  const currentPassword =
    typeof rawBody.currentPassword === "string" ? rawBody.currentPassword : "";
  const password = typeof rawBody.password === "string" ? rawBody.password : "";
  if (password.length > 1024 || !isStrongPassword(password)) {
    return json(
      { error: "Use at least 8 characters with a letter, number, and symbol." },
      { status: 400 },
    );
  }
  if (rawBody.confirmPassword !== password) {
    return json({ error: "The passwords do not match." }, { status: 400 });
  }
  if (!currentPassword || currentPassword.length > 1024) {
    return json({ error: "Enter your current password." }, { status: 400 });
  }
  const passwordFailure = await verifySecurityPassword(user, currentPassword, request);
  if (passwordFailure) return passwordFailure;

  let operation: CredentialResult | undefined;
  try {
    const profile = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      await lockLoginAccount(tx, user.id);
      const profile = await tx.userProfile.findUnique({ where: { userId: user.id } });
      if (!profile || !profile.isActive || profile.authSyncPending) {
        return null;
      }
      // Commit invalidation before HTTP, including uncertain provider outcomes.
      await tx.userProfile.update({ where: { userId: user.id }, data: { authVersion: { increment: 1 } } });
      await tx.loginSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
      return profile;
    });
    if (!profile) {
      return json({ error: "This account is deactivated. Contact your administrator." }, { status: 403 });
    }
    operation = await runCredentialOperation(credentialIntent("PASSWORD_CHANGE", profile, request),
      (client) => client.auth.updateUser({ password }));
    const cleaned = await clearCredentialSession(operation);
    const failure = credentialFailure(operation, "password update", cleaned);
    if (failure) return failure;
    return json({ success: true, destination: "/login" });
  } catch {
    await clearCredentialSession(operation);
    console.error("[auth] Password change request unavailable.");
    return json({ error: "The password change request could not be started. Sign in again before trying another change." }, { status: 503 });
  }
}
