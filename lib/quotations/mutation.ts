import "server-only";
import { NextResponse } from "next/server";
import type { AuthenticatedUser } from "@/lib/auth";
import { recordSecurityDenied } from "@/lib/auth/security-audit";
import { auditActorFromProfile, unauthenticatedAuditActor, type AuditActor } from "@/lib/audit/contract";
import type { Prisma, UserProfile } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { QuotationTransitionError } from "./transitions";
import { RequestValidationError, requireRequestObject } from "@/lib/estimator/request";

export async function quotationMutation(
  user: AuthenticatedUser, request: Request,
  mutate: (tx: Prisma.TransactionClient, actor: AuditActor) => Promise<NextResponse>,
) {
  const result = await prisma.$transaction(async (tx) => {
    // Same profile-before-resource lock order as inventory. Hold the actor's
    // authorization and event-time name/role stable until the event commits.
    const [profile] = await tx.$queryRaw<UserProfile[]>`
      SELECT * FROM public."UserProfile" WHERE "userId" = ${user.id}::uuid FOR SHARE
    `;
    if (!profile?.isActive || profile.authSyncPending) return { profile: profile ?? null };
    return mutate(tx, auditActorFromProfile(profile));
  });
  if (result instanceof NextResponse) return result;
  try {
    await recordSecurityDenied(prisma, result.profile ? auditActorFromProfile(result.profile) : unauthenticatedAuditActor(),
      "MANAGE_QUOTATION", result.profile && !result.profile.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION", result.profile, request);
  } catch { console.error("[audit] Quotation denial could not be recorded."); }
  return NextResponse.json({ error: "Your account no longer has permission to change quotations." }, { status: 403 });
}

export function quotationConflict() {
  return new QuotationTransitionError(
    "This quotation or draft was changed by another action. Refresh and try again.", 409, "QUOTATION_STATUS_CONFLICT",
  );
}

export function parseExpectedUpdatedAt(body: Record<string, unknown>): Date | undefined {
  if (!Object.hasOwn(body, "expectedUpdatedAt")) return undefined;
  const value = body.expectedUpdatedAt;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new RequestValidationError('"expectedUpdatedAt" must be an ISO timestamp.', { field: "expectedUpdatedAt", message: "Reload the record before trying again." });
  }
  return new Date(value);
}

export function assertQuotationVersion(record: { updatedAt: Date }, expected: Date) {
  if (record.updatedAt.getTime() !== expected.getTime()) throw quotationConflict();
}

export const nextQuotationVersion = (record: { updatedAt: Date }) => new Date(Math.max(Date.now(), record.updatedAt.getTime() + 1));

export async function readOptionalQuotationBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new RequestValidationError("Malformed JSON request body."); }
  return requireRequestObject(body);
}

export async function lockQuotation(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM public."Quotation" WHERE id = ${id} FOR UPDATE`;
}

export async function lockQuotationDraft(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM public."QuotationDraft" WHERE id = ${id} FOR UPDATE`;
}

/** Parent quotations are locked before drafts; quotation locks use one order. */
export async function lockQuotationFamily(tx: Prisma.TransactionClient, id: string) {
  const observed = await tx.quotation.findUnique({ where: { id }, select: { revisionOfId: true } });
  for (const key of [...new Set([id, ...(observed?.revisionOfId ? [observed.revisionOfId] : [])])].sort()) await lockQuotation(tx, key);
}
