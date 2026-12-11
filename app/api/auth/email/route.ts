import { authJson as json, authMutation, requestOrigin } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { lockUserManagement, validRecord } from "@/lib/auth/user-management";
import { requireSecurityActor, verifySecurityPassword } from "@/lib/auth/security-audit";
import { credentialFailure, credentialIntent, runCredentialOperation } from "@/lib/auth/credential-operations";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function PATCH(request: Request) {
  return authMutation(request, () => changeEmail(request));
}

async function changeEmail(request: Request) {
  const user = await requireSecurityActor(undefined, "CHANGE_EMAIL", request);
  if (isAuthError(user)) return user;

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) {
    return json({ error: "Invalid email change request." }, { status: 400 });
  }
  const allowedFields = new Set([
    "email",
    "confirmationEmail",
    "currentPassword",
    "confirmed",
    "expectedUpdatedAt",
  ]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return json(
      { error: "Unsupported email change fields were supplied." },
      { status: 400 },
    );
  }
  const email = typeof rawBody.email === "string" ? rawBody.email.trim().toLowerCase() : "";
  const confirmationEmail =
    typeof rawBody.confirmationEmail === "string"
      ? rawBody.confirmationEmail.trim().toLowerCase()
      : "";
  const currentPassword =
    typeof rawBody.currentPassword === "string" ? rawBody.currentPassword : "";
  const expectedUpdatedAt =
    typeof rawBody.expectedUpdatedAt === "string"
      ? new Date(rawBody.expectedUpdatedAt)
      : null;

  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (confirmationEmail !== email || rawBody.confirmed !== true) {
    return json(
      { error: "Confirm the change and type the new email address again." },
      { status: 400 },
    );
  }
  if (!currentPassword || currentPassword.length > 1024) {
    return json({ error: "Enter your current password." }, { status: 400 });
  }
  if (!expectedUpdatedAt || Number.isNaN(expectedUpdatedAt.getTime())) {
    return json(
      { error: "Reload your account details before changing your email." },
      { status: 400 },
    );
  }
  const passwordFailure = await verifySecurityPassword(user, currentPassword, request);
  if (passwordFailure) return passwordFailure;

  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const profile = await tx.userProfile.findUnique({ where: { userId: user.id } });
      if (!profile || !profile.isActive || profile.authSyncPending) {
        return {
          ok: false as const,
          status: 403,
          error: "This account is deactivated. Contact your administrator.",
        };
      }
      if (profile.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
        return {
          ok: false as const,
          status: 409,
          error: "Your account changed since it was opened. Reload and try again.",
        };
      }
      if (email === user.email.toLowerCase()) {
        return {
          ok: false as const,
          status: 400,
          error: "Enter a different email address.",
        };
      }

      // Reserve this submitted profile version before HTTP so a concurrent or
      // repeated form cannot dispatch another request with the same version.
      const updatedProfile = await tx.userProfile.update({
        where: { userId: user.id },
        data: { updatedAt: new Date(Math.max(Date.now(), profile.updatedAt.getTime() + 1)) },
        select: { updatedAt: true },
      });
      return { ok: true as const, profile, updatedAt: updatedProfile.updatedAt };
    });

    if (!result.ok) {
      return json({ error: result.error }, { status: result.status });
    }
    const callbackUrl = new URL("/auth/callback", requestOrigin(request));
    callbackUrl.searchParams.set("flow", "email-change");
    const operation = await runCredentialOperation(credentialIntent("EMAIL_CHANGE_REQUEST", result.profile, request),
      (client) => client.auth.updateUser({ email }, { emailRedirectTo: callbackUrl.toString() }));
    const failure = credentialFailure(operation, "email confirmation request");
    if (failure) return failure;
    return json({
      success: true,
      profile: { updatedAt: result.updatedAt },
      message: "Check your new email inbox for a confirmation link. Your sign-in email will change after you confirm it. The link expires in 15 minutes.",
    });
  } catch {
    console.error("[auth] Email change request unavailable.");
    return json({ error: "The email change request could not be started. Reload your account before trying again." }, { status: 503 });
  }
}
