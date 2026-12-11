import { describe, expect, it } from "vitest";
import {
  ARCHIVE_REASON_MAX_LENGTH,
  assertQuotationArchivable,
  assertQuotationRestorable,
  parseArchiveQuotationRequest,
  QuotationArchiveError,
} from "./archive";

describe("archive and restore guards", () => {
  it("parses an optional archive reason", () => {
    expect(parseArchiveQuotationRequest({})).toEqual({ reason: null });
    expect(parseArchiveQuotationRequest({ reason: "  stale deal  " })).toEqual({
      reason: "stale deal",
    });
  });

  it("rejects oversized archive reasons", () => {
    expect(() =>
      parseArchiveQuotationRequest({
        reason: "x".repeat(ARCHIVE_REASON_MAX_LENGTH + 1),
      }),
    ).toThrow(/cannot exceed/i);
  });

  it("archives any issued status once and restores only archived rows", () => {
    expect(() => assertQuotationArchivable(null)).toThrow(QuotationArchiveError);
    expect(() =>
      assertQuotationArchivable({ archivedAt: "2026-09-15T00:00:00.000Z" }),
    ).toThrow(/already archived/i);
    expect(() =>
      assertQuotationArchivable({ archivedAt: null }),
    ).not.toThrow();

    expect(() => assertQuotationRestorable({ archivedAt: null })).toThrow(
      /not archived/i,
    );
    expect(() =>
      assertQuotationRestorable({
        archivedAt: "2026-09-15T00:00:00.000Z",
      }),
    ).not.toThrow();
  });
});
