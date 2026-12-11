import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { parseCompleteQuotationDraftWrite } from "@/lib/quotations/validate-draft";
import { quotationDraftListInclude } from "@/lib/quotations/query";
import {
  isPrismaNotFoundError,
  toPrismaJson,
} from "@/lib/estimator/server-catalog";
import {
  readEstimatorJsonRequest,
  validationErrorResponse,
} from "@/lib/estimator/server-request";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { assertQuotationVersion, lockQuotation, lockQuotationDraft, nextQuotationVersion, parseExpectedUpdatedAt, quotationMutation, readOptionalQuotationBody } from "@/lib/quotations/mutation";
import { draftChanged, draftSnapshot, quotationAuditContext } from "@/lib/quotations/audit";
import { writeAuditEvent } from "@/lib/audit/write";
import { isQuotationTransitionError } from "@/lib/quotations/transitions";
import { requireRequestObject } from "@/lib/estimator/request";
import { recoverUntouchedRevision } from "@/lib/quotations/revision-input";
import { parseEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const draft = await prisma.quotationDraft.findUnique({
      where: { id },
      include: quotationDraftListInclude,
    });
    if (!draft) {
      return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    }
    return NextResponse.json(draft);
  } catch (error) {
    console.error("Failed to fetch quotation draft:", error);
    return NextResponse.json(
      { error: "Failed to fetch draft." },
      { status: 500 },
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const body = requireRequestObject(await readEstimatorJsonRequest(request));
    const expected = parseExpectedUpdatedAt(body);
    const observed = await prisma.quotationDraft.findUnique({ where: { id }, select: { updatedAt: true, revisionOfId: true } });
    if (!observed) return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    return await quotationMutation(auth, request, async (tx, actor) => {
      if (observed.revisionOfId) await lockQuotation(tx, observed.revisionOfId);
      await lockQuotationDraft(tx, id);
      const before = await tx.quotationDraft.findUnique({ where: { id }, include: quotationDraftListInclude });
      if (!before) return NextResponse.json({ error: "Draft not found." }, { status: 404 });
      assertQuotationVersion(before, expected ?? observed.updatedAt);
      if (before.revisionNote && body.revisionInputsConfirmed !== true) {
        const original = before.revisionOfId ? await tx.quotation.findUnique({ where: { id: before.revisionOfId }, include: { items: { include: { material: true } } } }) : null;
        const saved = parseEstimatorDraft(before.payload);
        if (!original || !saved || !recoverUntouchedRevision(original, saved)) return NextResponse.json({ error: "Review every original product and complete the missing revision inputs, then confirm the recovery review." }, { status: 400 });
      }
      const payload = await parseCompleteQuotationDraftWrite(body, tx, Boolean(before.revisionOfId));
      if (!before.revisionNote && !draftChanged(before, payload, payload.clientName)) return NextResponse.json(before);
      const draft = await tx.quotationDraft.update({
        where: { id }, data: { clientName: payload.clientName, payload: toPrismaJson(payload), revisionNote: null, updatedByUserId: auth.id, updatedAt: nextQuotationVersion(before) },
        include: quotationDraftListInclude,
      });
      const after = draftSnapshot(draft);
      await writeAuditEvent(tx, { ...quotationAuditContext(actor, after, true), action: "QUOTATION_DRAFT_UPDATED", details: { before: draftSnapshot(before), after } });
      return NextResponse.json(draft);
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    if (isPrismaNotFoundError(error)) {
      return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    }
    if (isQuotationTransitionError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[audit] Quotation draft update could not be completed.");
    return NextResponse.json(
      { error: "Failed to save draft." },
      { status: 500 },
    );
  }
}

export async function DELETE(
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
    const observed = await prisma.quotationDraft.findUnique({ where: { id }, select: { updatedAt: true, revisionOfId: true } });
    if (!observed) return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    return await quotationMutation(auth, request, async (tx, actor) => {
      if (observed.revisionOfId) await lockQuotation(tx, observed.revisionOfId);
      await lockQuotationDraft(tx, id);
      const draft = await tx.quotationDraft.findUnique({ where: { id } });
      if (!draft) return NextResponse.json({ error: "Draft not found." }, { status: 404 });
      assertQuotationVersion(draft, expected ?? observed.updatedAt);
      const before = draftSnapshot(draft);
      await tx.quotationDraft.delete({ where: { id } });
      if (draft.revisionOfId) {
        const original = await tx.quotation.findUniqueOrThrow({ where: { id: draft.revisionOfId } });
        await tx.quotation.update({ where: { id: original.id }, data: { updatedAt: nextQuotationVersion(original) } });
      }
      await writeAuditEvent(tx, { ...quotationAuditContext(actor, before, true), action: "QUOTATION_DRAFT_DELETED", details: { before } });
      return NextResponse.json({ message: "Draft discarded." });
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    if (isPrismaNotFoundError(error)) {
      return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    }
    if (isQuotationTransitionError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[audit] Quotation draft deletion could not be completed.");
    return NextResponse.json(
      { error: "Failed to discard draft." },
      { status: 500 },
    );
  }
}
