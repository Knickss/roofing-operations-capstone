import { randomUUID } from "node:crypto";
import { authJson as json, requireSameOrigin } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { accountAuditContext, requireAccountActor, verifyAccountPassword } from "@/lib/auth/account-audit";
import { auditActorFromProfile, systemAuditActor, type AuditActor } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import type { Prisma } from "@/lib/generated/prisma/client";
import { loadManagedTarget, lockUserManagement, sensitiveActionConfirmed, validRecord, type MutableUserProfile } from "@/lib/auth/user-management";
import { setAuthIdentityBanned } from "@/lib/supabase/admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 30_000 };

async function synchronizeBan(
  tx: Prisma.TransactionClient, actor: AuditActor, target: MutableUserProfile,
  banned: boolean, correlationId: string,
) {
  let outcome: "SUCCESS" | "FAILED" | "UNKNOWN" = "UNKNOWN";
  try {
    const error = await setAuthIdentityBanned(target.userId, banned);
    outcome = error === null ? "SUCCESS" : error.status && error.status < 500 ? "FAILED" : "UNKNOWN";
  } catch { /* An interrupted provider call cannot prove whether the ban changed. */ }
  await writeAuditEvent(tx, {
    ...accountAuditContext(actor, target), action: "AUTH_BAN_SYNCHRONIZED", outcome, correlationId,
    details: {
      banned,
      ...(outcome === "SUCCESS" ? {} : { reasonCode: outcome === "FAILED" ? "PROVIDER_REJECTED" as const : "PROVIDER_UNAVAILABLE" as const }),
    },
  });
  return outcome;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const actor = await requireAccountActor("ADMIN", "MANAGE_ACCOUNT");
  if (isAuthError(actor)) return actor;
  const { id } = await params;
  if (!UUID_PATTERN.test(id)) return json({ error: "User profile not found." }, { status: 404 });

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) return json({ error: "Invalid account status request." }, { status: 400 });
  const allowedFields = new Set(["isActive", "expectedUpdatedAt", "currentPassword", "confirmed"]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return json({ error: "Unsupported account status fields were supplied." }, { status: 400 });
  }
  if (typeof rawBody.isActive !== "boolean") return json({ error: "Choose an account status." }, { status: 400 });
  const nextIsActive = rawBody.isActive;
  const expectedUpdatedAt = typeof rawBody.expectedUpdatedAt === "string" ? new Date(rawBody.expectedUpdatedAt) : null;
  if (!expectedUpdatedAt || Number.isNaN(expectedUpdatedAt.getTime())) {
    return json({ error: "Reload this account before changing its status." }, { status: 400 });
  }
  if (!sensitiveActionConfirmed(rawBody)) {
    return json({ error: "Confirm this status change and enter your current password." }, { status: 400 });
  }
  const rejected = await verifyAccountPassword(actor, rawBody.currentPassword as string);
  if (rejected) return rejected;

  const correlationId = randomUUID();
  let providerAttempted = false;
  try {
    const prepared = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const authorization = await loadManagedTarget(tx, actor.id, id);
      if (!authorization.ok) return authorization;
      const { target } = authorization;
      if (target.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
        return { ok: false as const, status: 409, error: "This account changed since it was opened. Reload and try again." };
      }
      const changed = target.isActive !== nextIsActive;
      if (!changed && !target.authSyncPending) return { ok: true as const, syncNeeded: false as const, profile: target };

      // Commit the local deactivation before crossing the provider boundary.
      // Reactivation remains disabled until unban and both audit writes commit.
      // Pending sync also survives interruption/audit failure, enabling a retry.
      const profile = await tx.userProfile.update({
        where: { userId: id }, data: { ...(nextIsActive ? {} : { isActive: false }), authSyncPending: true },
      });
      if (changed && !nextIsActive) {
        await writeAuditEvent(tx, {
          ...accountAuditContext(auditActorFromProfile(authorization.actor), target),
          action: "ACCOUNT_DEACTIVATED", outcome: "SUCCESS", correlationId,
          details: { before: { isActive: true }, after: { isActive: false } },
        });
      }
      return { ok: true as const, syncNeeded: true as const, profile };
    });
    if (!prepared.ok) return json({ error: prepared.error }, { status: prepared.status });
    if (!prepared.syncNeeded) return json({ success: true, isActive: prepared.profile.isActive, authSyncPending: false });

    const result = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const authorization = await loadManagedTarget(tx, actor.id, id);
      if (!authorization.ok) return authorization;
      const { target } = authorization;
      if (target.updatedAt.getTime() !== prepared.profile.updatedAt.getTime()) {
        return { ok: false as const, status: 409, error: "This account changed before sign-in synchronization. Reload and try again." };
      }
      const auditActor = auditActorFromProfile(authorization.actor);
      providerAttempted = true;
      const outcome = await synchronizeBan(tx, auditActor, target, !nextIsActive, correlationId);
      if (outcome !== "SUCCESS") {
        return {
          ok: false as const, status: 502,
          error: nextIsActive
            ? "Supabase could not restore sign-in. The application account state was retained; retry after resolving the Auth service issue."
            : "The account is deactivated in Roofing Operations, but Supabase could not confirm the sign-in block. Retry after resolving the Auth service issue.",
          isActive: target.isActive, authSyncPending: true,
        };
      }
      const profile = await tx.userProfile.update({ where: { userId: id }, data: { isActive: nextIsActive, authSyncPending: false } });
      if (nextIsActive && !target.isActive) {
        await writeAuditEvent(tx, {
          ...accountAuditContext(auditActor, target), action: "ACCOUNT_REACTIVATED", outcome: "SUCCESS", correlationId,
          details: { before: { isActive: false }, after: { isActive: true } },
        });
      }
      return { ok: true as const, isActive: profile.isActive, authSyncPending: profile.authSyncPending };
    }, TRANSACTION_OPTIONS);
    if (!result.ok) {
      return json({ error: result.error, ...("isActive" in result ? { isActive: result.isActive, authSyncPending: result.authSyncPending } : {}) }, { status: result.status });
    }
    return json({ success: true, isActive: result.isActive, authSyncPending: result.authSyncPending });
  } catch {
    console.error("[audit] Account status operation failed.");
    if (providerAttempted) {
      // A provider acknowledgment cannot roll back with PostgreSQL. Restore its
      // ban to the actual stored state under the same lock, and audit that repair.
      try {
        await prisma.$transaction(async (tx) => {
          await lockUserManagement(tx);
          const current = await tx.userProfile.findUnique({ where: { userId: id } });
          if (!current) return;
          const outcome = await synchronizeBan(tx, systemAuditActor("system:auth-ban-recovery", "System / Auth ban recovery"), current, !current.isActive, correlationId);
          await tx.userProfile.update({ where: { userId: id }, data: { authSyncPending: outcome !== "SUCCESS" } });
        }, TRANSACTION_OPTIONS);
      } catch { console.error("[audit] Account ban recovery could not be recorded."); }
    }
    const stored = await prisma.userProfile.findUnique({ where: { userId: id }, select: { isActive: true, authSyncPending: true } }).catch(() => null);
    return json({
      error: providerAttempted
        ? "The application account state was retained, but sign-in synchronization could not be completed. Reload and retry."
        : "The account status could not be changed. Reload and try again.",
      ...stored,
    }, { status: providerAttempted ? 502 : 500 });
  }
}
