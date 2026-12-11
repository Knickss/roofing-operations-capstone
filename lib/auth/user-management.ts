import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { canManageTarget, isAdministratorRole, type Role } from "@/lib/auth/policy";
import { auditActorFromProfile, unauthenticatedAuditActor } from "@/lib/audit/contract";
import { recordAccountDenied } from "@/lib/auth/account-audit";

export type UserManagementActor = {
  id: string;
  role: Role;
  isActive: boolean;
};

export type MutableUserProfile = {
  userId: string;
  displayName: string | null;
  role: Role;
  isActive: boolean;
  authSyncPending: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ManagedTargetResult =
  | { ok: true; actor: MutableUserProfile; target: MutableUserProfile }
  | { ok: false; status: number; error: string };

export async function lockUserManagement(tx: Prisma.TransactionClient) {
  // The lock function returns PostgreSQL void, which Prisma cannot deserialize.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(1431520338, 1)`;
}

export async function loadManagedTarget(
  tx: Prisma.TransactionClient,
  actorId: string,
  targetId: string,
): Promise<ManagedTargetResult> {
  const [actor, target] = await Promise.all([
    tx.userProfile.findUnique({ where: { userId: actorId } }),
    tx.userProfile.findUnique({ where: { userId: targetId } }),
  ]);

  if (!actor || !actor.isActive || actor.authSyncPending) {
    await recordAccountDenied(tx, actor ? auditActorFromProfile(actor) : unauthenticatedAuditActor(), "MANAGE_ACCOUNT", actor && !actor.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION", target);
    return {
      ok: false,
      status: 403,
      error: "Your account no longer has permission to manage users.",
    };
  }
  if (!isAdministratorRole(actor.role)) {
    await recordAccountDenied(tx, auditActorFromProfile(actor), "MANAGE_ACCOUNT", "INSUFFICIENT_PERMISSION", target);
    return {
      ok: false,
      status: 403,
      error: "Administrator access required.",
    };
  }
  if (!target) {
    return { ok: false, status: 404, error: "User profile not found." };
  }
  if (actor.userId === target.userId) {
    await recordAccountDenied(tx, auditActorFromProfile(actor), "MANAGE_ACCOUNT", "INSUFFICIENT_PERMISSION", target);
    return {
      ok: false,
      status: 409,
      error: "Manage your own account through Account settings.",
    };
  }
  if (!canManageTarget(actor.role, target.role, actor.userId, target.userId)) {
    await recordAccountDenied(tx, auditActorFromProfile(actor), "MANAGE_ACCOUNT", "INSUFFICIENT_PERMISSION", target);
    return {
      ok: false,
      status: 403,
      error:
        target.role === "OWNER"
          ? "Owner access can only be changed through ownership transfer."
          : "Administrators can manage Employee accounts only.",
    };
  }

  return { ok: true, actor, target };
}

export async function loadActiveAdmin(
  tx: Prisma.TransactionClient,
  actorId: string,
): Promise<
  | { ok: true; actor: MutableUserProfile }
  | { ok: false; status: number; error: string }
> {
  const actor = await tx.userProfile.findUnique({ where: { userId: actorId } });
  if (!actor || !actor.isActive || actor.authSyncPending || !isAdministratorRole(actor.role)) {
    await recordAccountDenied(tx, actor ? auditActorFromProfile(actor) : unauthenticatedAuditActor(), "MANAGE_ACCOUNT", actor && !actor.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION");
    return {
      ok: false,
      status: 403,
      error: "Your account no longer has permission to manage users.",
    };
  }
  return { ok: true, actor };
}

export function sensitiveActionConfirmed(body: Record<string, unknown>) {
  return body.confirmed === true &&
    typeof body.currentPassword === "string" &&
    body.currentPassword.length > 0;
}

export function validRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
