import "server-only";
import { authJson } from "@/lib/auth/http";
import { isAuthError, requireApiUser, type AuthenticatedUser } from "@/lib/auth";
import { getLoginState, type LoginState } from "@/lib/auth/login-session";
import { hasRequiredRole, type Role } from "@/lib/auth/policy";
import { currentPasswordFailure, verifyCurrentPassword } from "@/lib/auth/verify-password";
import { prisma } from "@/lib/prisma";
import { auditActorFromProfile, auditSubjectFromProfile, unauthenticatedAuditActor, type AuditActor } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import { writeAuditEvent } from "@/lib/audit/write";
import { recordLoginEvent, securityRequestContext, type AuditDatabase, type SecuritySnapshot } from "./login-audit";

export type SecurityAction = AuditDetails<"SECURITY_ACTION_DENIED">["requestedAction"];
export type SecurityDenialReason = AuditDetails<"SECURITY_ACTION_DENIED">["reasonCode"];

export async function recordSecurityDenied(
  db: AuditDatabase, actor: AuditActor, requestedAction: SecurityAction,
  reasonCode: SecurityDenialReason, subject: SecuritySnapshot | null = null, request?: Request,
) {
  await writeAuditEvent(db, {
    actor, subject: subject ? auditSubjectFromProfile(subject) : null,
    target: { type: "ACCOUNT", id: subject?.userId ?? null, reference: subject?.userId ?? null,
      name: subject?.displayName ?? null, accountUserId: subject?.userId ?? null },
    source: "APP", action: "SECURITY_ACTION_DENIED", outcome: "BLOCKED",
    details: { requestedAction, reasonCode, request: securityRequestContext(request) },
  });
}

export async function securityDeniedResponse(
  actor: AuditActor, requestedAction: SecurityAction, error: string, status = 403,
  subject: SecuritySnapshot | null = null, reasonCode: SecurityDenialReason = "INSUFFICIENT_PERMISSION", request?: Request,
) {
  try { await recordSecurityDenied(prisma, actor, requestedAction, reasonCode, subject, request); }
  catch { console.error("[audit] Security denial could not be recorded."); }
  return authJson({ error }, { status });
}

export async function recordSecurityStateDenied(state: LoginState, requestedAction: SecurityAction, request?: Request) {
  const profile = "profile" in state ? state.profile : null;
  const actor = profile ? auditActorFromProfile(profile) : unauthenticatedAuditActor();
  const reason = state.status === "disabled" ? "ACCOUNT_DISABLED" :
    state.status === "pending" ? "VERIFICATION_REQUIRED" : profile ? "INSUFFICIENT_PERMISSION" : "UNAUTHENTICATED";
  try { await recordSecurityDenied(prisma, actor, requestedAction, reason, profile, request); }
  catch { console.error("[audit] Security denial could not be recorded."); }
}

// Use only at sensitive mutations/exports. Ordinary GET/page authorization and
// harmless input validation must not create security-denial noise.
export async function requireSecurityActor(requiredRole: Role | undefined, requestedAction: SecurityAction, request?: Request) {
  const user = await requireApiUser();
  if (isAuthError(user)) {
    if (user.status === 401 || user.status === 403) {
      try { await recordSecurityStateDenied(await getLoginState(), requestedAction, request); }
      catch { console.error("[audit] Security denial could not be recorded."); }
    }
    return user;
  }
  if (!hasRequiredRole(user.role, requiredRole)) {
    const snapshot = { userId: user.id, displayName: user.displayName, role: user.role };
    return securityDeniedResponse(auditActorFromProfile(snapshot), requestedAction,
      "Administrator access required.", 403, snapshot, "INSUFFICIENT_PERMISSION", request);
  }
  return user;
}

export async function verifySecurityPassword(user: AuthenticatedUser, password: string, request?: Request) {
  const result = await verifyCurrentPassword(user.id, user.email, password);
  const failure = currentPasswordFailure(result);
  try {
    await recordLoginEvent(prisma, { userId: user.id, displayName: user.displayName, role: user.role }, {
      action: "PASSWORD_AUTHENTICATION",
      outcome: result.status === "ACCEPTED" ? "SUCCESS" : result.status === "PROVIDER_UNAVAILABLE" ? "UNKNOWN" :
        result.status === "INVALID_CREDENTIALS" ? "FAILED" : "BLOCKED",
      details: { purpose: "CURRENT_PASSWORD", reasonCode: result.status },
    }, request);
  } catch {
    console.error("[audit] Current-password check could not be recorded.");
    if (!failure) return authJson({ error: "Password verification is temporarily unavailable. Please try again." }, { status: 503 });
  }
  return failure ? authJson({ error: failure.error }, { status: failure.status }) : null;
}
