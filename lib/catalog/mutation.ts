import "server-only";
import { NextResponse } from "next/server";
import type { AuthenticatedUser } from "@/lib/auth";
import { hasRequiredRole } from "@/lib/auth/policy";
import { recordSecurityDenied, type SecurityAction, type SecurityDenialReason } from "@/lib/auth/security-audit";
import { auditActorFromProfile, unauthenticatedAuditActor, type AuditActor } from "@/lib/audit/contract";
import type { Prisma, UserProfile } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export async function lockMaterial(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM public."Material" WHERE id = ${id} FOR UPDATE`;
  return tx.material.findUnique({ where: { id } });
}

export async function catalogMutation(
  user: AuthenticatedUser, action: Extract<SecurityAction, "MANAGE_CATALOG" | "ADJUST_STOCK">,
  request: Request, mutate: (tx: Prisma.TransactionClient, actor: AuditActor) => Promise<NextResponse>,
) {
  const result = await prisma.$transaction(async (tx) => {
    // Hold the profile stable against role/deactivation/name changes, then lock
    // the material. All writers take locks in this order; no HTTP runs here.
    const [profile] = await tx.$queryRaw<UserProfile[]>`
      SELECT * FROM public."UserProfile" WHERE "userId" = ${user.id}::uuid FOR SHARE
    `;
    const actor = profile ? auditActorFromProfile(profile) : unauthenticatedAuditActor();
    if (!profile?.isActive || profile.authSyncPending || !hasRequiredRole(profile.role, action === "MANAGE_CATALOG" ? "ADMIN" : undefined)) {
      return { actor, profile: profile ?? null, reason: (profile && !profile.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION") as SecurityDenialReason };
    }
    return mutate(tx, actor);
  });
  if (result instanceof NextResponse) return result;
  // Commit no business changes on denial. Revocation still stands if audit is
  // unavailable, following the Phase 4 secret-free diagnostic contract.
  try { await recordSecurityDenied(prisma, result.actor, action, result.reason, result.profile, request); }
  catch { console.error("[audit] Catalog denial could not be recorded."); }
  return NextResponse.json({ error: "Your account no longer has permission to change inventory." }, { status: 403 });
}
