import { RequestValidationError } from "@/lib/estimator/request";
import { quotationMinimumMessage, type MinimumMaterial } from "@/lib/catalog/sale-minimum";
import { activeRevision, type RevisionState } from "./revision-state";

export const PRESENTATION_METHODS = {
  IN_PERSON: "Shown in person", PRINTED: "Printed copy provided", PDF_SHARED: "PDF shared",
} as const;
// Retain labels for historical events. New acceptance requests require SIGNED.
export const ACCEPTANCE_METHODS = {
  SIGNED: "Signed quotation", WRITTEN: "Written confirmation",
  VERBAL: "In-person verbal confirmation", PHONE: "Phone confirmation",
} as const;
export const SIGNED_COPY_FORMATS = { PAPER: "Signed paper copy", PDF: "Signed PDF copy" } as const;
export type SignedCopyFormat = keyof typeof SIGNED_COPY_FORMATS;
export const CUSTOMER_EVENT_TYPES = ["PRESENTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "REOPENED", "REVISION_STARTED", "REVISION_CREATED", "SUPERSEDED"] as const;
export type CustomerEventType = typeof CUSTOMER_EVENT_TYPES[number];
export type CustomerEvent = {
  id: string; sequence: number; quotationId: string; quotationVersion: string;
  type: string; happenedAt: string; recordedAt: string; recordedByUserId: string;
  staffName: string | null; staffRole: string; customerName: string | null;
  method: string | null; reference: string | null; reason: string | null; relatedQuotationId: string | null;
  relatedDraftId?: string | null;
  minimumQuantitySnapshot?: unknown;
};
export type CustomerQuotationState = RevisionState & {
  minimumQuantityIssue?: string | null;
  items?: readonly { materialId: string; quantity: number; material: MinimumMaterial }[];
  status: string; effectiveAcceptanceId?: string | null; customerPresentedAt?: string | Date | null;
  supersededById?: string | null;
};
export function customerQuotationLabel(q: CustomerQuotationState): string {
  if (q.supersededById) return "Superseded";
  const status = q.status.trim().toLowerCase();
  if (status === "converted to sale") return "Converted to Sale";
  const revision = activeRevision(q);
  if (revision) return revision.kind === "draft" ? "Revision draft in progress" : "Revision awaiting acceptance";
  const quantityIssue = q.minimumQuantityIssue || (q.items && quotationMinimumMessage({ ...q, items: q.items }));
  if (!q.effectiveAcceptanceId && quantityIssue) return quantityIssue.split(". ")[0];
  if (status === "rejected") return "Declined";
  if (status === "approved") return q.effectiveAcceptanceId ? "Accepted" : "Customer acceptance not recorded";
  return q.customerPresentedAt ? "Awaiting customer acceptance" : "Ready for customer review";
}

function text(body: Record<string, unknown>, key: string, max: number, required = false): string | null {
  const raw = body[key];
  if ((raw === undefined || raw === null || raw === "") && !required) return null;
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > max || /[\u0000-\u001f\u007f]/u.test(raw)) {
    throw new RequestValidationError(`${key}: enter ${required ? "a value with " : ""}at most ${max} characters on one line.`);
  }
  return raw.trim();
}
export function parseCustomerEvent(body: Record<string, unknown>, now = new Date()) {
  const type = text(body, "type", 32, true);
  if (!["PRESENTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "REOPENED", "REVISION_STARTED"].includes(type!)) throw new RequestValidationError("Choose a supported customer action.");
  const requestId = text(body, "requestId", 100, true)!;
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new RequestValidationError("Use a unique request ID.");
  const rawTime = body.happenedAt;
  if (typeof rawTime !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(rawTime) ||
    !Number.isFinite(Date.parse(rawTime)) || new Date(rawTime).toISOString() !== rawTime || Date.parse(rawTime) > now.getTime()) {
    throw new RequestValidationError("Enter the actual event date/time, never in the future.");
  }
  const method = text(body, "method", 32);
  // Acceptance identity and filing reference come from the locked quotation,
  // never from a caller-supplied customer name or arbitrary reference.
  const reference = type === "ACCEPTED" ? null : text(body, "reference", 500);
  const reason = text(body, "reason", 500, ["DECLINED", "WITHDRAWN", "REOPENED", "REVISION_STARTED"].includes(type!));
  const customerName = null;
  const signedCopyFormat = type === "ACCEPTED" ? text(body, "signedCopyFormat", 16) : null;
  const presentationMethod = text(body, "presentationMethod", 32);
  const presentationReference = text(body, "presentationReference", 500);
  if (type === "PRESENTED" && !Object.hasOwn(PRESENTATION_METHODS, method!)) throw new RequestValidationError("Choose how the customer reviewed the quotation.");
  if (type === "PRESENTED" && method === "PDF_SHARED" && !reference) throw new RequestValidationError("Record the PDF sharing channel/reference.");
  if (type === "ACCEPTED") {
    if (method !== "SIGNED") throw new RequestValidationError("A customer-signed quotation is required to record acceptance.");
    if (!signedCopyFormat || !Object.hasOwn(SIGNED_COPY_FORMATS, signedCopyFormat)) throw new RequestValidationError("Choose signed paper copy or signed PDF copy.");
    if (body.confirmed !== true) throw new RequestValidationError("Confirm you verified the customer's signature and agreement to the saved products, quantities, prices, and terms.");
    if (presentationMethod && !Object.hasOwn(PRESENTATION_METHODS, presentationMethod)) throw new RequestValidationError("Choose a valid presentation method.");
    if (presentationMethod === "PDF_SHARED" && !presentationReference) throw new RequestValidationError("Record the PDF sharing channel/reference.");
  }
  const isReview = type === "PRESENTED" || type === "ACCEPTED";
  return { type: type as CustomerEventType, requestId, happenedAt: new Date(rawTime),
    method: isReview ? method : null, reference: isReview ? reference : null,
    reason: isReview ? null : reason, customerName: type === "ACCEPTED" ? customerName : null,
    presentationMethod: type === "ACCEPTED" ? presentationMethod : null,
    presentationReference: type === "ACCEPTED" ? presentationReference : null,
    signedCopyFormat: signedCopyFormat as SignedCopyFormat | null };
}
