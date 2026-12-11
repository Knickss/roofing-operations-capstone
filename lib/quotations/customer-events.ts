import { minimumQuantityIssues, productMinimums, quantityRevisionLabel } from "@/lib/catalog/sale-minimum";
import "server-only";
import { NextResponse } from "next/server";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { AuditActor } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import { isQuotationExpired, resolvePaymentTerms } from "@/lib/business-settings/rules";
import { canonicalizeEditableQuotationStatus, isQuotationLocked, normalizeIssuedQuotationStatus } from "@/lib/quotation-types";
import { prepareQuotationSale } from "@/lib/sales/checkout";
import { lockSaleMaterials } from "@/lib/sales/mutation";
import { readSaleItemOrder } from "@/lib/sales/item-order";
import { parseRoofSheetSnapshot } from "@/lib/roof-sheet-requirements";
import { toPrismaJson } from "@/lib/estimator/server-catalog";
import { quotationAuditContext, quotationDigest, quotationSnapshot, draftSnapshot } from "./audit";
import { assertQuotationVersion, lockQuotation, nextQuotationVersion } from "./mutation";
import { quotationDetailInclude, serializeIssuedQuotation } from "./query";
import { QuotationTransitionError } from "./transitions";
import { parseCustomerEvent, SIGNED_COPY_FORMATS } from "./customer-decision";
import { formatQuotationNumber } from "./document";
import { restoreRevisionInput } from "./revision-input";
import { activeRevision } from "./revision-state";

const fail = (message: string, code = "CUSTOMER_DECISION_CONFLICT"): never => { throw new QuotationTransitionError(message, 409, code); };
export async function appendCustomerEvent(tx: Prisma.TransactionClient, actor: AuditActor,
  q: Prisma.QuotationGetPayload<{ include: typeof quotationDetailInclude }>,
  data: Pick<Prisma.QuotationCustomerEventUncheckedCreateInput, "type" | "happenedAt" | "requestId" | "requestDigest"> &
    Partial<Pick<Prisma.QuotationCustomerEventUncheckedCreateInput, "method" | "customerName" | "reference" | "reason" | "relatedQuotationId" | "relatedDraftId" | "minimumQuantitySnapshot">>) {
  if (actor.type !== "USER") throw new Error("A customer event requires an authenticated staff member.");
  const { type, happenedAt, requestId, requestDigest, method, customerName, reference, reason, relatedQuotationId, relatedDraftId, minimumQuantitySnapshot } = data;
  const event = await tx.quotationCustomerEvent.create({ data: { type, happenedAt, recordedAt: new Date(), requestId, requestDigest, method, customerName, reference, reason, relatedQuotationId, relatedDraftId, quotationId: q.id, quotationVersion: q.updatedAt,
    recordedByUserId: actor.id, staffName: actor.name, staffRole: actor.role, minimumQuantitySnapshot } });
  await writeAuditEvent(tx, { ...quotationAuditContext(actor, quotationSnapshot(q)), action: "QUOTATION_CUSTOMER_EVENT", details: {
    eventId: event.id, type: event.type as ReturnType<typeof parseCustomerEvent>["type"], quotationVersion: event.quotationVersion.toISOString(),
    happenedAt: event.happenedAt.toISOString(), recordedAt: event.recordedAt.toISOString(), method: event.method,
    customerName: event.customerName, reference: event.reference, reason: event.reason, relatedQuotationId: event.relatedQuotationId,
  } });
  return event;
}

export async function recordCustomerEvent(tx: Prisma.TransactionClient, actor: AuditActor, id: string,
  input: ReturnType<typeof parseCustomerEvent>, expected: Date) {
  const observed = await tx.quotation.findUnique({ where: { id }, select: { revisionOfId: true } });
  if (!observed) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
  // A replacement and its original share the same ordered locks as other decisions.
  for (const key of [...new Set([id, ...(observed.revisionOfId ? [observed.revisionOfId] : [])])].sort()) await lockQuotation(tx, key);
  const q = await tx.quotation.findUniqueOrThrow({ where: { id }, include: quotationDetailInclude });
  const digest = quotationDigest({ ...input, expectedUpdatedAt: expected.toISOString() });
  const previous = await tx.quotationCustomerEvent.findUnique({ where: { quotationId_requestId: { quotationId: id, requestId: input.requestId } } });
  if (previous) {
    if (previous.requestDigest !== digest) fail("This request ID was used for different details. Review and try again.");
    if (input.type === "REVISION_STARTED") {
      const draft = previous.relatedDraftId ? await tx.quotationDraft.findUnique({ where: { id: previous.relatedDraftId } }) : null;
      return NextResponse.json({ quotation: serializeIssuedQuotation(q), draftId: draft?.id ?? null });
    }
    return NextResponse.json({ quotation: serializeIssuedQuotation(q) });
  }
  const revision = activeRevision(q);
  if (input.type === "REVISION_STARTED" && revision) {
    if (q.archivedAt || isQuotationLocked(q) || q.supersededById) fail("The original quotation is no longer available for revision.");
    return NextResponse.json({ quotation: serializeIssuedQuotation(q), ...(revision.kind === "draft" ? { draftId: revision.id } : { revisionQuotationId: revision.id }) });
  }
  assertQuotationVersion(q, expected);
  if (q.archivedAt || isQuotationLocked(q) || q.supersededById) fail("Restore an unsold, non-superseded quotation before changing customer decisions.");
  if (input.happenedAt < q.createdAt) fail("The customer event cannot precede creation of this quotation.");
  const status = canonicalizeEditableQuotationStatus(normalizeIssuedQuotationStatus(q.status)) ?? q.status;
  let revisionParent: typeof q | null = null;
  if (revision) fail("A revision is in progress. Resume or cancel it before recording a customer decision.", "QUOTATION_UNDER_REVISION");
  if (q.revisionOfId && ["PRESENTED", "ACCEPTED", "REOPENED", "REVISION_STARTED"].includes(input.type)) {
    const original = await tx.quotation.findUniqueOrThrow({ where: { id: q.revisionOfId }, include: quotationDetailInclude });
    const open = activeRevision(original);
    if (isQuotationLocked(original) || (original.supersededById && original.supersededById !== q.id) || (open && (open.kind !== "quotation" || open.id !== q.id))) fail("Another revision or sale replaced this proposal. Review the original quotation.");
    // A proposal can itself need changes. Keep one revision for its original,
    // preserving this unaccepted version as an archived historical document.
    if (input.type === "REVISION_STARTED" && !q.effectiveAcceptanceId && !original.supersededById) revisionParent = original;
  }
  const event = { ...input, requestDigest: digest,
    ...(input.type === "ACCEPTED" ? {
      customerName: q.clientName,
      reference: `${SIGNED_COPY_FORMATS[input.signedCopyFormat!]} — filed under ${formatQuotationNumber({ id: q.id, createdAt: q.createdAt.toISOString() })}`,
    } : {}),
  };
  let statusNext = q.status;
  let presentedAt = q.customerPresentedAt;
  let acceptanceId = q.effectiveAcceptanceId;
  let draftId: string | null = null;
  let minimumSnapshot: Prisma.InputJsonValue | undefined;
  if (input.type === "PRESENTED" || input.type === "ACCEPTED") {
    if (isQuotationExpired(q)) fail("This quotation has expired. Create a revision for customer review.", "QUOTATION_EXPIRED");
    if (status === "Rejected" || !["Pending", "Approved"].includes(status)) fail("Reopen this declined quotation before customer review.");
    if (acceptanceId) fail("Customer acceptance is already recorded. Withdraw it before recording another decision.");
  }
  if (input.type === "PRESENTED") presentedAt = input.happenedAt;
  if (input.type === "ACCEPTED") {
    const materials = await lockSaleMaterials(tx, q.items.map((item) => item.materialId));
    const byId = new Map(materials.map((m) => [m.id, m]));
    const lines = q.items.map((item) => {
      const material = byId.get(item.materialId);
      if (!material) return fail("A quoted product no longer exists. Create a revision.");
      const order = readSaleItemOrder(item);
      if ((item.panelRequirementSnapshot != null && !order.panelRequirementSnapshot) ||
          (item.commercialSourceSnapshot != null && !order.commercialSourceSnapshot) || order.panelDetailsMissing ||
          (item.roofSheetSnapshot != null && !parseRoofSheetSnapshot(item.roofSheetSnapshot, item))) fail("Saved order details are incomplete. Create a revision before acceptance.");
      return { ...item, ...order, roofSheetSnapshot: parseRoofSheetSnapshot(item.roofSheetSnapshot, item), material };
    });
    const minimumIssues = minimumQuantityIssues(lines, materials);
    if (minimumIssues.length) fail(`${quantityRevisionLabel(minimumIssues)}. ${minimumIssues.map((issue) => issue.message).join(" ")}`, minimumIssues[0].code);
    minimumSnapshot = toPrismaJson({ version: 2, products: productMinimums(lines, materials) });
    if (!presentedAt) {
      if (!input.presentationMethod) fail("Record how the customer reviewed this saved quotation.");
      await appendCustomerEvent(tx, actor, q, { ...event, type: "PRESENTED", method: input.presentationMethod,
        reference: input.presentationReference, customerName: null, requestId: `${input.requestId}_presentation` });
      presentedAt = input.happenedAt;
    }
    if (input.happenedAt < presentedAt) fail("Acceptance cannot precede the recorded presentation.");
    // Reuse all catalog/unit/order/amount/stock checks without any write or repricing.
    prepareQuotationSale({ ...q, status: "Approved", effectiveAcceptanceId: "validation-only", quotationId: q.id,
      quotedTotalAmount: q.totalAmount, clientName: q.clientName, customerPhone: q.clientPhone,
      paymentOption: "FULL", paymentMethod: "CASH", amountPaid: q.totalAmount,
      paymentTerms: resolvePaymentTerms(q.paymentTermsSnapshot), lines });
    if (q.revisionOfId) {
      const original = await tx.quotation.findUniqueOrThrow({ where: { id: q.revisionOfId }, include: quotationDetailInclude });
      if (isQuotationLocked(original) || (original.supersededById && original.supersededById !== q.id)) fail("The original quotation was sold or replaced. Quotation replacement is no longer available.");
      if (!original.supersededById) {
        await appendCustomerEvent(tx, actor, original, { ...event, type: "SUPERSEDED", relatedQuotationId: q.id,
          reason: "Customer accepted the replacement quotation.", requestId: `${input.requestId}_superseded` });
        await tx.quotation.update({ where: { id: original.id }, data: { supersededById: q.id, effectiveAcceptanceId: null, updatedAt: nextQuotationVersion(original) } });
      }
    }
    statusNext = "Approved";
  }
  if (input.type === "DECLINED") {
    if (acceptanceId || status === "Rejected") fail("Withdraw acceptance or reopen the quotation before recording a new decline.");
    statusNext = "Rejected";
  }
  if (input.type === "WITHDRAWN") {
    if (!acceptanceId) fail("No effective customer acceptance is recorded.");
    const accepted = q.customerEvents.find((event) => event.id === acceptanceId);
    if (accepted && input.happenedAt < accepted.happenedAt) fail("Withdrawal cannot precede customer acceptance.");
    acceptanceId = null; presentedAt = null; statusNext = "Pending";
  }
  if (input.type === "REOPENED") {
    if (status !== "Rejected") fail("Only declined quotations can be reopened.");
    acceptanceId = null; presentedAt = null; statusNext = "Pending";
  }
  if (input.type === "REVISION_STARTED") {
    const restored = restoreRevisionInput(q);
    const draft = await tx.quotationDraft.create({ data: { clientName: q.clientName, payload: toPrismaJson(restored.payload),
      revisionOfId: revisionParent?.id ?? q.id, revisionNote: restored.note, createdByUserId: actor.id, updatedByUserId: actor.id } });
    draftId = draft.id;
    await writeAuditEvent(tx, { ...quotationAuditContext(actor, draftSnapshot(draft), true), action: "QUOTATION_DRAFT_CREATED", details: { after: draftSnapshot(draft) } });
    if (revisionParent) {
      const archived = await tx.quotation.update({ where: { id: q.id }, data: { archivedAt: new Date(), archivedByUserId: actor.id,
        archiveReason: "Continued in a new revision draft for the original quotation." }, include: quotationDetailInclude });
      await writeAuditEvent(tx, { ...quotationAuditContext(actor, quotationSnapshot(archived)), action: "QUOTATION_ARCHIVED", details: { before: quotationSnapshot(q), after: quotationSnapshot(archived) } });
      await appendCustomerEvent(tx, actor, revisionParent, { ...event, type: "REVISION_STARTED", relatedDraftId: draftId, relatedQuotationId: q.id,
        requestId: `${input.requestId}_original_revision` });
      await tx.quotation.update({ where: { id: revisionParent.id }, data: { updatedAt: nextQuotationVersion(revisionParent) } });
    }
  }
  const saved = await appendCustomerEvent(tx, actor, q, { ...event, relatedDraftId: draftId, minimumQuantitySnapshot: minimumSnapshot });
  if (input.type === "ACCEPTED") acceptanceId = saved.id;
  const updated = await tx.quotation.update({ where: { id }, data: { status: statusNext, customerPresentedAt: presentedAt,
    effectiveAcceptanceId: acceptanceId, updatedAt: nextQuotationVersion(q) }, include: quotationDetailInclude });
  return NextResponse.json({ quotation: serializeIssuedQuotation(updated), ...(draftId ? { draftId } : {}) });
}
