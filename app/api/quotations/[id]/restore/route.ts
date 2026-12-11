import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import {
  assertQuotationRestorable,
  QuotationArchiveError,
} from "@/lib/quotations/archive";
import {
  quotationDetailInclude,
  serializeIssuedQuotation,
} from "@/lib/quotations/query";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { assertQuotationVersion, lockQuotationFamily, nextQuotationVersion, parseExpectedUpdatedAt, quotationMutation, readOptionalQuotationBody } from "@/lib/quotations/mutation";
import { quotationAuditContext, quotationSnapshot } from "@/lib/quotations/audit";
import { writeAuditEvent } from "@/lib/audit/write";
import { isQuotationTransitionError } from "@/lib/quotations/transitions";
import { validationErrorResponse } from "@/lib/estimator/server-request";
import { activeRevision } from "@/lib/quotations/revision-state";
import { isQuotationLocked } from "@/lib/quotation-types";
import { QuotationTransitionError } from "@/lib/quotations/transitions";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const expected = parseExpectedUpdatedAt(await readOptionalQuotationBody(request));
    const observed = await prisma.quotation.findUnique({ where: { id }, select: { updatedAt: true } });
    if (!observed) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
    return await quotationMutation(auth, request, async (tx, actor) => {
      await lockQuotationFamily(tx, id);
      const existing = await tx.quotation.findUnique({ where: { id }, include: quotationDetailInclude });
      assertQuotationRestorable(existing);
      assertQuotationVersion(existing, expected ?? observed.updatedAt);
      if (existing.revisionOfId && !existing.effectiveAcceptanceId && !existing.sale) {
        const original = await tx.quotation.findUniqueOrThrow({ where: { id: existing.revisionOfId }, include: quotationDetailInclude });
        if (isQuotationLocked(original) || (original.supersededById && original.supersededById !== id) || activeRevision(original)) throw new QuotationTransitionError("The original was sold, replaced, or has another revision. It cannot resume this proposal.", 409, "REVISION_CONFLICT");
      }
      const quotation = await tx.quotation.update({
        where: { id }, data: { archivedAt: null, archivedByUserId: null, archiveReason: null, updatedAt: nextQuotationVersion(existing) },
        include: quotationDetailInclude,
      });
      const after = quotationSnapshot(quotation);
      await writeAuditEvent(tx, { ...quotationAuditContext(actor, after), action: "QUOTATION_RESTORED", details: { before: quotationSnapshot(existing), after } });
      if (existing.revisionOfId) {
        const original = await tx.quotation.findUniqueOrThrow({ where: { id: existing.revisionOfId } });
        await tx.quotation.update({ where: { id: original.id }, data: { updatedAt: nextQuotationVersion(original) } });
      }
      return NextResponse.json(serializeIssuedQuotation(quotation));
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    if (error instanceof QuotationArchiveError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (isQuotationTransitionError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[audit] Quotation restore could not be completed.");
    return NextResponse.json(
      { error: "Failed to restore quotation." },
      { status: 500 },
    );
  }
}
