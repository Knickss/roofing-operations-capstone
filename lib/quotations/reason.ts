import { RequestValidationError } from "@/lib/estimator/request";
import { normalizeIssuedQuotationStatus, QUOTATION_STATUS } from "@/lib/quotation-types";

export const QUOTATION_REASON_MAX_LENGTH = 500;

export function parseQuotationReason(body: Record<string, unknown>): string | null {
  if (!Object.hasOwn(body, "reason") || body.reason === null) return null;
  if (typeof body.reason !== "string") throw new RequestValidationError('"reason" must be a string.', { field: "reason", message: "Expected an optional reason." });
  const reason = body.reason.trim();
  if (reason.length > QUOTATION_REASON_MAX_LENGTH || /[\u0000-\u001f\u007f]/u.test(reason)) {
    throw new RequestValidationError("Reason must contain at most 500 trimmed characters without control characters.", { field: "reason", message: "Use at most 500 characters on one line." });
  }
  return reason || null;
}

export function quotationStatusAction(from: string, to: string) {
  const oldStatus = normalizeIssuedQuotationStatus(from);
  const newStatus = normalizeIssuedQuotationStatus(to);
  if (oldStatus === newStatus) return null;
  if (oldStatus === QUOTATION_STATUS.PENDING && newStatus === QUOTATION_STATUS.APPROVED) return "QUOTATION_APPROVED";
  if (oldStatus === QUOTATION_STATUS.PENDING && newStatus === QUOTATION_STATUS.REJECTED) return "QUOTATION_REJECTED";
  if (oldStatus === QUOTATION_STATUS.APPROVED && newStatus === QUOTATION_STATUS.PENDING) return "QUOTATION_APPROVAL_REVOKED";
  if (oldStatus === QUOTATION_STATUS.REJECTED && newStatus === QUOTATION_STATUS.PENDING) return "QUOTATION_REOPENED";
  return null;
}

export function assertQuotationReasonAction(reason: string | null, action: ReturnType<typeof quotationStatusAction>) {
  if (reason && (!action || action === "QUOTATION_APPROVED")) {
    throw new RequestValidationError("A reason is supported only when rejecting, revoking approval, or reopening a quotation.", { field: "reason", message: "Choose an eligible status action." });
  }
}
