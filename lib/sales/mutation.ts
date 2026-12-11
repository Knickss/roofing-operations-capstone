import "server-only";

import { prisma } from "@/lib/prisma";
import { Prisma, type UserProfile } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, unauthenticatedAuditActor, type AuditActor } from "@/lib/audit/contract";
import { recordSecurityDenied, type SecurityAction } from "@/lib/auth/security-audit";
import { canVoidSales } from "@/lib/auth/policy";

export type SaleActorContext = { userId: string; request?: Request };
type SaleAction = Extract<SecurityAction, "CHECKOUT" | "RECORD_PAYMENT" | "VOID_SALE">;

export class SaleMutationDeniedError extends Error {
  constructor() { super("Your account no longer has permission to change sales."); }
}

export function saleMutationErrorResponse(error: unknown) {
  return error instanceof SaleMutationDeniedError ? { status: 403, body: { error: error.message, code: "SALE_PERMISSION_CHANGED" } } : null;
}

export async function saleMutation<T>(context: SaleActorContext, action: SaleAction,
  mutate: (tx: Prisma.TransactionClient, actor: AuditActor) => Promise<T>): Promise<T> {
  const result = await prisma.$transaction(async (tx) => {
    // Profile -> quotation/sale -> materials (ascending ID). Keep authority and
    // event-time identities stable; never open another connection while held.
    const [profile] = await tx.$queryRaw<UserProfile[]>`
      SELECT * FROM public."UserProfile" WHERE "userId" = ${context.userId}::uuid FOR SHARE
    `;
    if (!profile?.isActive || profile.authSyncPending || (action === "VOID_SALE" && !canVoidSales(profile.role))) {
      return { allowed: false as const, profile: profile ?? null };
    }
    return { allowed: true as const, value: await mutate(tx, auditActorFromProfile(profile)) };
  });
  if (result.allowed) return result.value;
  try {
    await recordSecurityDenied(prisma, result.profile ? auditActorFromProfile(result.profile) : unauthenticatedAuditActor(), action,
      result.profile && !result.profile.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION", result.profile, context.request);
  } catch { console.error("[audit] Sale denial could not be recorded."); }
  throw new SaleMutationDeniedError();
}

export async function lockSaleMaterials(tx: Prisma.TransactionClient, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  // One ordered lock acquisition for all callers, including duplicate/color
  // lines. Reload after waiting so prices, availability and stock are current.
  await tx.$queryRaw(Prisma.sql`SELECT id FROM public."Material" WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR UPDATE`);
  return tx.material.findMany({ where: { id: { in: unique } } });
}

export async function lockSale(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM public."Sale" WHERE id = ${id} FOR UPDATE`;
}
