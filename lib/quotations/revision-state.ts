import type { Prisma } from "@/lib/generated/prisma/client";
import { formatQuotationNumber } from "./document";

export type ActiveRevision = { id: string; kind: "draft" | "quotation"; reference: string | null; updatedAt?: string };
export type RevisionState = {
  activeRevision?: ActiveRevision | null;
  revisionDrafts?: readonly { id: string; updatedAt?: Date | string }[];
  revisions?: readonly { id: string; createdAt: Date | string; updatedAt?: Date | string }[];
};

// Archiving a proposed replacement cancels it while retaining its document.
// Declining it keeps the hold until staff explicitly cancel or resume review.
export const openRevisionWhere = {
  archivedAt: null, effectiveAcceptanceId: null, supersededById: null, sale: { is: null },
} as const satisfies Prisma.QuotationWhereInput;

export const revisionRelations = {
  revisionDrafts: { orderBy: { createdAt: "asc" }, select: { id: true, updatedAt: true } },
  revisions: { where: openRevisionWhere, orderBy: { createdAt: "asc" }, select: { id: true, createdAt: true, updatedAt: true } },
  revisionOf: { select: { id: true, createdAt: true } },
} as const satisfies Prisma.QuotationInclude;

export function activeRevision(q: RevisionState): ActiveRevision | null {
  if (q.activeRevision) return q.activeRevision;
  const draft = q.revisionDrafts?.[0];
  if (draft) return { id: draft.id, kind: "draft", reference: null, ...(draft.updatedAt ? { updatedAt: new Date(draft.updatedAt).toISOString() } : {}) };
  const quotation = q.revisions?.[0];
  return quotation ? { id: quotation.id, kind: "quotation", reference: formatQuotationNumber({ ...quotation, createdAt: new Date(quotation.createdAt).toISOString() }), ...(quotation.updatedAt ? { updatedAt: new Date(quotation.updatedAt).toISOString() } : {}) } : null;
}

export function revisionHref(revision: ActiveRevision) {
  return revision.kind === "draft" ? `/estimator?draftId=${encodeURIComponent(revision.id)}` : `/quotations?quotationId=${encodeURIComponent(revision.id)}`;
}
