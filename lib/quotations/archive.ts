import { RequestValidationError } from "@/lib/estimator/request";
import { isQuotationArchived } from "@/lib/quotation-types";

export const ARCHIVE_REASON_MAX_LENGTH = 500;

export type ArchiveQuotationInput = {
  readonly reason: string | null;
};

export class QuotationArchiveError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "QuotationArchiveError";
    this.status = status;
    this.code = code;
  }
}

export function parseArchiveQuotationRequest(value: unknown): ArchiveQuotationInput {
  if (value === undefined || value === null) {
    return { reason: null };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new RequestValidationError("Request body must be a JSON object.", {
      field: "body",
      message: "Expected an object.",
    });
  }

  const body = value as Record<string, unknown>;
  if (
    !Object.prototype.hasOwnProperty.call(body, "reason") ||
    body.reason === undefined ||
    body.reason === null
  ) {
    return { reason: null };
  }
  if (typeof body.reason !== "string") {
    throw new RequestValidationError('"reason" must be a string.', {
      field: "reason",
      message: "Expected a string.",
    });
  }

  const reason = body.reason.trim().replace(/\s+/g, " ");
  if (reason.length === 0) return { reason: null };
  if (reason.length > ARCHIVE_REASON_MAX_LENGTH || /[\u0000-\u001f\u007f]/u.test(reason)) {
    throw new RequestValidationError(
      `Archive reason cannot exceed ${ARCHIVE_REASON_MAX_LENGTH} characters.`,
      {
        field: "reason",
        message: `Expected at most ${ARCHIVE_REASON_MAX_LENGTH} characters.`,
      },
    );
  }
  return { reason };
}

export function assertQuotationArchivable(quotation: {
  readonly archivedAt?: string | Date | null;
} | null): asserts quotation is NonNullable<typeof quotation> {
  if (!quotation) {
    throw new QuotationArchiveError(
      "Quotation not found.",
      404,
      "QUOTATION_NOT_FOUND",
    );
  }
  if (isQuotationArchived(quotation)) {
    throw new QuotationArchiveError(
      "This quotation is already archived.",
      409,
      "QUOTATION_ALREADY_ARCHIVED",
    );
  }
}

export function assertQuotationRestorable(quotation: {
  readonly archivedAt?: string | Date | null;
} | null): asserts quotation is NonNullable<typeof quotation> {
  if (!quotation) {
    throw new QuotationArchiveError(
      "Quotation not found.",
      404,
      "QUOTATION_NOT_FOUND",
    );
  }
  if (!isQuotationArchived(quotation)) {
    throw new QuotationArchiveError(
      "This quotation is not archived.",
      409,
      "QUOTATION_NOT_ARCHIVED",
    );
  }
}
