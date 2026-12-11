import {
  canEditQuotation,
  isConvertedQuotationStatus,
  isQuotationArchived,
  isQuotationLocked,
  normalizeIssuedQuotationStatus,
  QUOTATION_STATUS,
} from "@/lib/quotation-types";
import { isQuotationExpired } from "@/lib/business-settings/rules";

export class QuotationTransitionError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "QuotationTransitionError";
    this.status = status;
    this.code = code;
  }
}

export function isQuotationTransitionError(
  error: unknown,
): error is QuotationTransitionError {
  return error instanceof QuotationTransitionError;
}

function isManualQuotationStatus(status: string): boolean {
  const normalized = normalizeIssuedQuotationStatus(status);
  return (
    normalized === QUOTATION_STATUS.PENDING ||
    normalized === QUOTATION_STATUS.APPROVED ||
    normalized === QUOTATION_STATUS.REJECTED
  );
}

export function canTransitionQuotationStatus(from: string, to: string): boolean {
  const current = normalizeIssuedQuotationStatus(from);
  const next = normalizeIssuedQuotationStatus(to);

  if (isConvertedQuotationStatus(current) || isConvertedQuotationStatus(next)) {
    return false;
  }
  if (!isManualQuotationStatus(current) || !isManualQuotationStatus(next)) {
    return false;
  }
  if (current === next) return true;
  if (
    current === QUOTATION_STATUS.PENDING &&
    (next === QUOTATION_STATUS.APPROVED || next === QUOTATION_STATUS.REJECTED)
  ) {
    return true;
  }
  if (
    current === QUOTATION_STATUS.REJECTED &&
    next === QUOTATION_STATUS.PENDING
  ) {
    return true;
  }
  if (
    current === QUOTATION_STATUS.APPROVED &&
    next === QUOTATION_STATUS.PENDING
  ) {
    return true;
  }
  return false;
}

export function assertQuotationStatusTransition(
  from: string,
  to: string | undefined,
): void {
  if (to === undefined) return;
  if (canTransitionQuotationStatus(from, to)) return;

  const current = normalizeIssuedQuotationStatus(from);
  throw new QuotationTransitionError(
    `Cannot change quotation status from ${current} to ${to}.`,
    409,
    "QUOTATION_STATUS_TRANSITION",
  );
}

export function assertQuotationMetadataUpdate(
  quotation: {
    readonly status: string;
    readonly archivedAt?: string | Date | null;
    readonly sale?: { readonly id: string } | null;
    readonly validUntil?: Date | string | null;
  },
  nextStatus?: string,
): void {
  if (nextStatus === QUOTATION_STATUS.APPROVED && isQuotationExpired(quotation)) {
    throw new QuotationTransitionError("This quotation has expired. Issue a new quotation before approval.", 409, "QUOTATION_EXPIRED");
  }
  if (isQuotationArchived(quotation)) {
    throw new QuotationTransitionError(
      "Archived quotations cannot be edited. Restore the quotation first.",
      409,
      "QUOTATION_ARCHIVED",
    );
  }
  if (isQuotationLocked(quotation)) {
    throw new QuotationTransitionError(
      "Converted quotations cannot be edited.",
      409,
      "QUOTATION_LOCKED",
    );
  }
  assertQuotationStatusTransition(quotation.status, nextStatus);
}

function canMutateIssuedQuotation(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return canEditQuotation(quotation);
}

export function canApproveQuotation(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
  readonly validUntil?: Date | string | null;
}): boolean {
  return (
    canMutateIssuedQuotation(quotation) &&
    !isQuotationExpired(quotation) &&
    canTransitionQuotationStatus(quotation.status, QUOTATION_STATUS.APPROVED) &&
    normalizeIssuedQuotationStatus(quotation.status) === QUOTATION_STATUS.PENDING
  );
}

export function canRejectQuotation(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return (
    canMutateIssuedQuotation(quotation) &&
    canTransitionQuotationStatus(quotation.status, QUOTATION_STATUS.REJECTED) &&
    normalizeIssuedQuotationStatus(quotation.status) === QUOTATION_STATUS.PENDING
  );
}

export function canReopenQuotation(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return (
    canMutateIssuedQuotation(quotation) &&
    normalizeIssuedQuotationStatus(quotation.status) ===
      QUOTATION_STATUS.REJECTED &&
    canTransitionQuotationStatus(quotation.status, QUOTATION_STATUS.PENDING)
  );
}

export function canRevokeQuotationApproval(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return (
    canMutateIssuedQuotation(quotation) &&
    normalizeIssuedQuotationStatus(quotation.status) ===
      QUOTATION_STATUS.APPROVED &&
    canTransitionQuotationStatus(quotation.status, QUOTATION_STATUS.PENDING)
  );
}

export function canEditQuotationClientName(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return canEditQuotation(quotation);
}
