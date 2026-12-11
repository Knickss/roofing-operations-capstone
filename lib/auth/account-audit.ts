import "server-only";
import { authJson } from "@/lib/auth/http";
import { isAuthError, requireApiUser, type AuthenticatedUser } from "@/lib/auth";
import { getLoginState } from "@/lib/auth/login-session";
import { hasRequiredRole, type Role } from "@/lib/auth/policy";
import { verifySecurityPassword } from "@/lib/auth/security-audit";
import { prisma } from "@/lib/prisma";
import { auditActorFromProfile, auditSubjectFromProfile, unauthenticatedAuditActor, type AuditActor } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import { writeAuditEvent } from "@/lib/audit/write";

type AccountSnapshot = { userId: string; displayName: string | null; role: Role };
type AuditDatabase = Parameters<typeof writeAuditEvent>[0];
type AccountAction = "MANAGE_ACCOUNT" | "TRANSFER_OWNERSHIP";
type DenialReason = AuditDetails<"SECURITY_ACTION_DENIED">["reasonCode"];

export function accountAuditContext(actor: AuditActor, profile: AccountSnapshot | null, targetId: string | null = null) {
  return {
    actor,
    subject: profile ? auditSubjectFromProfile(profile) : null,
    target: {
      type: "ACCOUNT" as const,
      id: profile?.userId ?? targetId,
      reference: profile?.userId ?? targetId,
      name: profile?.displayName ?? null,
      accountUserId: profile?.userId ?? null,
    },
    source: "APP" as const,
  };
}

export function accountActor(user: AuthenticatedUser) {
  return auditActorFromProfile({ userId: user.id, displayName: user.displayName, role: user.role });
}

// Phase 3 scope only. Later phases own denials for other security/business APIs.
export async function recordAccountDenied(
  db: AuditDatabase, actor: AuditActor, requestedAction: AccountAction,
  reasonCode: DenialReason, target: AccountSnapshot | null = null,
) {
  await writeAuditEvent(db, {
    ...accountAuditContext(actor, target), action: "SECURITY_ACTION_DENIED", outcome: "BLOCKED",
    details: { requestedAction, reasonCode },
  });
}

export async function accountDeniedResponse(
  actor: AuditActor, requestedAction: AccountAction, error: string, status = 403,
  target: AccountSnapshot | null = null, reasonCode: DenialReason = "INSUFFICIENT_PERMISSION",
) {
  try { await recordAccountDenied(prisma, actor, requestedAction, reasonCode, target); }
  catch { console.error("[audit] Account denial could not be recorded."); }
  // Denial still stands when auditing is unavailable.
  return authJson({ error }, { status });
}

export async function requireAccountActor(requiredRole: "ADMIN" | "OWNER" | undefined, requestedAction: AccountAction) {
  const user = await requireApiUser();
  if (isAuthError(user)) {
    if (user.status === 401 || user.status === 403) {
      let actor = unauthenticatedAuditActor();
      let reasonCode: DenialReason = "UNAUTHENTICATED";
      try {
        // Read trusted session state only; never use caller-supplied identities.
        const state = await getLoginState();
        if (state.status === "disabled" || state.status === "pending") {
          actor = auditActorFromProfile(state.profile);
          reasonCode = state.status === "disabled" ? "ACCOUNT_DISABLED" : "VERIFICATION_REQUIRED";
        }
        await recordAccountDenied(prisma, actor, requestedAction, reasonCode);
      } catch { console.error("[audit] Account denial could not be recorded."); }
    }
    return user;
  }
  if (!hasRequiredRole(user.role, requiredRole)) {
    return accountDeniedResponse(accountActor(user), requestedAction, "Administrator access required.");
  }
  return user;
}

export async function verifyAccountPassword(user: AuthenticatedUser, password: string) {
  return verifySecurityPassword(user, password);
}
