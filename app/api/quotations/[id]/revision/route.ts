import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { parseArchiveQuotationRequest } from "@/lib/quotations/archive";
import { activeRevision } from "@/lib/quotations/revision-state";
import { assertQuotationVersion, lockQuotation, lockQuotationDraft, nextQuotationVersion, parseExpectedUpdatedAt, quotationMutation, readOptionalQuotationBody } from "@/lib/quotations/mutation";
import { quotationDetailInclude, serializeIssuedQuotation } from "@/lib/quotations/query";
import { draftSnapshot, quotationSnapshot, quotationAuditContext } from "@/lib/quotations/audit";
import { writeAuditEvent } from "@/lib/audit/write";
import { isQuotationLocked } from "@/lib/quotation-types";
import { isQuotationTransitionError, QuotationTransitionError } from "@/lib/quotations/transitions";
import { validationErrorResponse } from "@/lib/estimator/server-request";
import { RequestValidationError } from "@/lib/estimator/request";

/** Cancel a proposal; retain the original, acceptance history and audit evidence. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;
  try {
    const { id } = await params;
    const body = await readOptionalQuotationBody(request);
    if (typeof body.revisionId !== "string" || !body.revisionId.trim()) throw new RequestValidationError("Select the revision to cancel.");
    const expected = parseExpectedUpdatedAt(body);
    const revisionExpected = body.revisionUpdatedAt === undefined ? undefined : parseExpectedUpdatedAt({ expectedUpdatedAt: body.revisionUpdatedAt });
    const { reason } = parseArchiveQuotationRequest(body);
    const observed = await prisma.quotation.findUnique({ where: { id }, include: quotationDetailInclude });
    if (!observed) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
    const observedRevision = activeRevision(observed);
    return await quotationMutation(auth, request, async (tx, actor) => {
      for (const key of [...new Set([id, ...(observedRevision?.kind === "quotation" ? [observedRevision.id] : [])])].sort()) await lockQuotation(tx, key);
      const original = await tx.quotation.findUniqueOrThrow({ where: { id }, include: quotationDetailInclude });
      assertQuotationVersion(original, expected ?? observed.updatedAt);
      const revision = activeRevision(original);
      if (isQuotationLocked(original) || original.supersededById) throw new QuotationTransitionError("Sold or superseded quotations cannot have their revision canceled.", 409, "REVISION_ORIGINAL_UNAVAILABLE");
      if (!revision) return NextResponse.json({ quotation: serializeIssuedQuotation(original) });
      if (revision.id !== body.revisionId) throw new QuotationTransitionError("The active revision changed. Refresh before canceling.", 409, "REVISION_CONFLICT");
      if (revision.kind === "draft") {
        await lockQuotationDraft(tx, revision.id);
        const draft = await tx.quotationDraft.findUniqueOrThrow({ where: { id: revision.id } });
        if (revisionExpected || observedRevision?.updatedAt) assertQuotationVersion(draft, revisionExpected ?? new Date(observedRevision!.updatedAt!));
        const before = draftSnapshot(draft);
        await tx.quotationDraft.delete({ where: { id: draft.id } });
        await writeAuditEvent(tx, { ...quotationAuditContext(actor, before, true), action: "QUOTATION_DRAFT_DELETED", details: { before } });
      } else {
        const proposed = await tx.quotation.findUniqueOrThrow({ where: { id: revision.id }, include: quotationDetailInclude });
        if (revisionExpected || observedRevision?.updatedAt) assertQuotationVersion(proposed, revisionExpected ?? new Date(observedRevision!.updatedAt!));
        if (activeRevision(proposed) || isQuotationLocked(proposed) || proposed.effectiveAcceptanceId) throw new QuotationTransitionError("The proposed revision changed. Review it before canceling.", 409, "REVISION_CONFLICT");
        const canceled = await tx.quotation.update({ where: { id: proposed.id }, data: {
          archivedAt: new Date(), archivedByUserId: auth.id, archiveReason: reason ?? "Revision canceled; original quotation retained.", updatedAt: nextQuotationVersion(proposed),
        }, include: quotationDetailInclude });
        await writeAuditEvent(tx, { ...quotationAuditContext(actor, quotationSnapshot(canceled)), action: "QUOTATION_ARCHIVED", details: { before: quotationSnapshot(proposed), after: quotationSnapshot(canceled) } });
      }
      const updated = await tx.quotation.update({ where: { id }, data: { updatedAt: nextQuotationVersion(original) }, include: quotationDetailInclude });
      return NextResponse.json({ quotation: serializeIssuedQuotation(updated) });
    });
  } catch (error) {
    const validation = validationErrorResponse(error);
    if (validation) return validation;
    if (isQuotationTransitionError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[quotations] Revision cancellation could not be completed.");
    return NextResponse.json({ error: "Unable to cancel the revision." }, { status: 500 });
  }
}
