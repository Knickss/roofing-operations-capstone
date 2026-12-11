import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import {
  adaptEstimatorMaterial,
  isPrismaNotFoundError,
  loadLockedReferencedMaterials,
} from "@/lib/estimator/server-catalog";
import {
  collectDraftMaterialIds,
  estimatorDraftToCreateInput,
  parseQuotationDraftPayload,
} from "./draft-payload";
import { createIssuedQuotation } from "./create-issued-quotation";
import { assertQuotationVersion, lockQuotationDraft, lockQuotation } from "./mutation";
import { appendCustomerEvent } from "./customer-events";
import { quotationDetailInclude } from "./query";
import { quotationDigest } from "./audit";
import { draftSnapshot, quotationAuditContext, quotationSnapshot } from "./audit";
import { writeAuditEvent } from "@/lib/audit/write";
import type { AuditActor } from "@/lib/audit/contract";
import { activeRevision } from "./revision-state";

export class DraftIssueError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "DraftIssueError";
    this.status = status;
    this.code = code;
  }
}

export function isDraftIssueError(error: unknown): error is DraftIssueError {
  return error instanceof DraftIssueError;
}

// The route supplies its authorized transaction, keeping issuance, automatic
// draft removal and this single linking event on the same connection.
export async function issueQuotationDraft(
  draftId: string,
  transaction: Prisma.TransactionClient,
  actor: AuditActor,
  expectedUpdatedAt: Date,
) {
  try {
    const observed = await transaction.quotationDraft.findUnique({ where: { id: draftId }, select: { revisionOfId: true } });
    if (observed?.revisionOfId) await lockQuotation(transaction, observed.revisionOfId);
    await lockQuotationDraft(transaction, draftId);
    const draft = await transaction.quotationDraft.findUnique({
      where: { id: draftId },
    });
    if (!draft) {
      throw new DraftIssueError(
        "This draft was already used to create a quotation or discarded.",
        409,
        "DRAFT_ALREADY_ISSUED",
      );
    }
    assertQuotationVersion(draft, expectedUpdatedAt);
    if (draft.revisionNote) throw new DraftIssueError(draft.revisionNote, 409, "REVISION_INPUTS_INCOMPLETE");
    if (draft.revisionOfId) {
      await lockQuotation(transaction, draft.revisionOfId);
      const original = await transaction.quotation.findUniqueOrThrow({ where: { id: draft.revisionOfId }, include: quotationDetailInclude });
      if (original.sale || original.supersededById) throw new DraftIssueError("The original quotation was sold or replaced. Use the existing sale/payment procedures.", 409, "REVISION_ORIGINAL_UNAVAILABLE");
      const revision = activeRevision(original);
      if (revision?.kind !== "draft" || revision.id !== draftId) throw new DraftIssueError("Resume the original quotation's current revision instead.", 409, "REVISION_CONFLICT");
    }

    const payload = parseQuotationDraftPayload(draft.payload);
    const materialRows = await loadLockedReferencedMaterials(
      collectDraftMaterialIds(payload),
      transaction,
    );
    const createInput = estimatorDraftToCreateInput(
      payload,
      materialRows.map(adaptEstimatorMaterial),
      Boolean(draft.revisionOfId),
    );
    let quotation = await createIssuedQuotation(createInput, transaction);
    if (draft.revisionOfId) {
      quotation = await transaction.quotation.update({ where: { id: quotation.id }, data: { revisionOfId: draft.revisionOfId }, include: quotationDetailInclude });
      await appendCustomerEvent(transaction, actor, quotation, { type: "REVISION_CREATED", happenedAt: new Date(),
        requestId: `revision_${draft.id}`, requestDigest: quotationDigest({ draftId: draft.id }), relatedQuotationId: draft.revisionOfId });
      const original = await transaction.quotation.findUniqueOrThrow({ where: { id: draft.revisionOfId }, include: quotationDetailInclude });
      await appendCustomerEvent(transaction, actor, original, { type: "REVISION_CREATED", happenedAt: new Date(),
        requestId: `revision_${draft.id}`, requestDigest: quotationDigest({ draftId: draft.id }), relatedQuotationId: quotation.id });
      await transaction.quotation.update({ where: { id: original.id }, data: { updatedAt: new Date(Math.max(Date.now(), original.updatedAt.getTime() + 1)) } });
    }
    await transaction.quotationDraft.delete({ where: { id: draftId } });
    const after = quotationSnapshot(quotation);
    await writeAuditEvent(transaction, {
      ...quotationAuditContext(actor, after),
      action: "QUOTATION_ISSUED",
      details: { after, sourceDraft: draftSnapshot(draft) },
    });
    return quotation;
  } catch (error) {
    if (isPrismaNotFoundError(error)) {
      throw new DraftIssueError(
        "This draft was already used to create a quotation or discarded.",
        409,
        "DRAFT_ALREADY_ISSUED",
      );
    }
    throw error;
  }
}
