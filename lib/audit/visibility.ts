import "server-only";
import { Prisma, type UserRole } from "@/lib/generated/prisma/client";
import { AUDIT_ACTIONS } from "./registry";

export type AuditViewer = { id: string; role: UserRole };
export class AuditAccessError extends Error {
  readonly status = 403;
  readonly code = "AUDIT_ACCESS_DENIED";
  constructor() { super("Administrator access required."); }
}

// Group alone is insufficient: credential changes share Accounts & Permissions
// with organizational decisions. New actions default to Owner-only until reviewed.
const GOVERNANCE_ACTIONS = [
  "ACCOUNT_CREATED", "ROLE_CHANGED", "DISPLAY_NAME_CHANGED", "ACCOUNT_DEACTIVATED",
  "ACCOUNT_REACTIVATED", "OWNERSHIP_TRANSFERRED", "OWNER_PROMOTED", "AUTH_BAN_SYNCHRONIZED",
  "AUTH_ACCOUNT_CREATED", "AUTH_ACCOUNT_DELETED", "AUTH_ACCOUNT_BAN_CHANGED",
] as const;
const LEGACY_GOVERNANCE_ACTIONS = [
  "ACCOUNT_CREATED", "ROLE_CHANGED", "ACCOUNT_DEACTIVATED", "ACCOUNT_REACTIVATED",
  "OWNER_PROMOTED", "OWNER_TRANSFERRED_IN", "OWNER_TRANSFERRED_OUT",
] as const;
const PERSONAL_ACTIONS = [
  "PASSWORD_AUTHENTICATION", "LOGIN_COMPLETED", "PASSWORD_CHANGED", "PASSWORD_RESET",
  "EMAIL_CHANGE_REQUESTED", "SECURITY_ACTION_DENIED",
  "LOGIN_CODE_SENT", "LOGIN_CODE_VERIFIED", "LOGIN_VERIFICATION_LOCKED",
  "LOGIN_SESSION_FAILED", "LOGIN_CANCELLED", "LOGOUT_COMPLETED",
  "RECOVERY_REQUESTED", "EMAIL_CHANGED", "CREDENTIAL_STORAGE_CHANGED",
  "ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED",
  "AUDIT_CSV_GENERATED",
] as const;
const LEGACY_PERSONAL_ACTIONS = ["PASSWORD_CHANGED", "PASSWORD_RESET", "EMAIL_CHANGE_REQUESTED"] as const;

export function canViewLastSignInAt(viewer: AuditViewer, target: { id: string; role: UserRole }) {
  return viewer.role === "OWNER" || (viewer.role === "ADMIN" &&
    (target.role === "EMPLOYEE" || (target.role === "ADMIN" && viewer.id === target.id)));
}

function eligibleIdentity(id: Prisma.Sql, historicalRole: Prisma.Sql, viewerId: string): Prisma.Sql {
  return Prisma.sql`(
    (${historicalRole} = 'EMPLOYEE' OR (${historicalRole} = 'ADMIN' AND lower(${id}) = ${viewerId}))
    AND NOT EXISTS (
      SELECT 1 FROM public."UserProfile" p WHERE p."userId"::text = lower(${id})
        AND (p.role = 'OWNER' OR (p.role = 'ADMIN' AND p."userId"::text <> ${viewerId}))
    )
  )`;
}

// Fixed alias a is internal SQL, never supplied by a request. All request values
// are bound parameters. Current roles only restrict access; they do not populate
// missing historical snapshots. Both human actor and subject must be eligible.
export function auditVisibilitySql(viewer: AuditViewer): Prisma.Sql {
  if (viewer.role === "OWNER") return Prisma.sql`TRUE`;
  if (viewer.role !== "ADMIN") throw new AuditAccessError();
  const viewerId = viewer.id.toLowerCase();
  const businessActions = Object.entries(AUDIT_ACTIONS).filter(([, action]) => action.category === "BUSINESS").map(([key]) => key);
  const actorEligible = eligibleIdentity(Prisma.sql`a."actorId"`, Prisma.sql`a."actorRole"::text`, viewerId);
  const subjectEligible = eligibleIdentity(Prisma.sql`a."subjectId"::text`, Prisma.sql`a."subjectRole"::text`, viewerId);
  // A missing subject only establishes personal classification for a user's
  // own target. Account targets must agree with the recorded principal; an
  // authentication target that identifies a privileged account is protected too.
  const principalId = Prisma.sql`coalesce(a."subjectId"::text,
    CASE WHEN a."actorType" = 'USER' THEN lower(a."actorId") ELSE NULL END)`;
  const targetEligible = Prisma.sql`(
    (a."targetUserId" IS NULL OR a."targetUserId"::text = ${principalId})
    AND (a."targetType" <> 'ACCOUNT' OR a."targetId" IS NULL OR lower(a."targetId") = ${principalId})
    AND (a."subjectId" IS NOT NULL OR a."targetId" IS NULL OR lower(a."targetId") = lower(a."actorId"))
    AND NOT EXISTS (SELECT 1 FROM public."UserProfile" p WHERE p."userId"::text = lower(a."targetId")
      AND (p.role = 'OWNER' OR (p.role = 'ADMIN' AND p."userId"::text <> ${viewerId})))
  )`;
  // Preserve the most restrictive explicitly recorded legacy role, including
  // an Owner/Admin before-value even if the after-value is Employee.
  const legacyRole = Prisma.sql`CASE
    WHEN a.before->>'role' = 'OWNER' OR a.after->>'role' = 'OWNER' THEN 'OWNER'
    WHEN a.before->>'role' = 'ADMIN' OR a.after->>'role' = 'ADMIN' THEN 'ADMIN'
    WHEN a.before->>'role' = 'EMPLOYEE' OR a.after->>'role' = 'EMPLOYEE' THEN 'EMPLOYEE'
    ELSE NULL END`;
  const legacyEligible = eligibleIdentity(Prisma.sql`a."targetUserId"::text`, legacyRole, viewerId);
  return Prisma.sql`(
    (a."eventVersion" = 1 AND a.category = 'BUSINESS' AND a.action IN (${Prisma.join(businessActions)}))
    OR (a."eventVersion" = 1 AND a.category = 'SECURITY' AND (
      a.action IN (${Prisma.join(GOVERNANCE_ACTIONS)})
      OR (a.action = 'SECURITY_ACTION_DENIED'
        AND a.details->>'requestedAction' IN ('MANAGE_ACCOUNT', 'TRANSFER_OWNERSHIP')
        AND a.details->>'reasonCode' <> 'CURRENT_PASSWORD_REJECTED')
    ))
    OR (a."eventVersion" = 0 AND a.action IN (${Prisma.join(LEGACY_GOVERNANCE_ACTIONS)}))
    OR (a."eventVersion" = 1 AND a.category = 'SECURITY'
      AND a.action IN (${Prisma.join(PERSONAL_ACTIONS)})
      AND ${targetEligible}
      AND (a."subjectId" IS NULL OR ${subjectEligible})
      AND (
        (a."actorType" = 'USER' AND ${actorEligible})
        OR (a."actorType" IN ('SYSTEM', 'UNAUTHENTICATED') AND a."subjectId" IS NOT NULL AND ${subjectEligible})
      )
    )
    OR (a."eventVersion" = 0 AND a.action IN (${Prisma.join(LEGACY_PERSONAL_ACTIONS)})
      AND a."targetUserId" IS NOT NULL AND ${legacyEligible}
      AND (lower(a."actorId") = a."targetUserId"::text OR a."actorId" LIKE 'system:%')
    )
  )`;
}
