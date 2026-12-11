import { describe, expect, it } from "vitest";
import { QUOTATION_STATUS } from "@/lib/quotation-types";
import {
  assertQuotationMetadataUpdate,
  assertQuotationStatusTransition,
  canApproveQuotation,
  canEditQuotationClientName,
  canRejectQuotation,
  canReopenQuotation,
  canRevokeQuotationApproval,
  canTransitionQuotationStatus,
  QuotationTransitionError,
} from "./transitions";

describe("quotation status transitions", () => {
  it("allows the review and correction edges", () => {
    expect(canTransitionQuotationStatus("Pending", "Approved")).toBe(true);
    expect(canTransitionQuotationStatus("Pending", "Rejected")).toBe(true);
    expect(canTransitionQuotationStatus("Rejected", "Pending")).toBe(true);
    expect(canTransitionQuotationStatus("Approved", "Pending")).toBe(true);
  });

  it("allows same-status metadata updates", () => {
    expect(canTransitionQuotationStatus("Pending", "Pending")).toBe(true);
    expect(canTransitionQuotationStatus("Approved", "Approved")).toBe(true);
    expect(canTransitionQuotationStatus("Rejected", "Rejected")).toBe(true);
    expect(() =>
      assertQuotationStatusTransition("Pending", undefined),
    ).not.toThrow();
    expect(() =>
      assertQuotationStatusTransition("Approved", "Approved"),
    ).not.toThrow();
  });

  it("treats legacy Draft issued rows as Pending", () => {
    expect(canTransitionQuotationStatus("Draft", "Approved")).toBe(true);
    expect(canTransitionQuotationStatus("Draft", "Rejected")).toBe(true);
    expect(canTransitionQuotationStatus("Draft", "Pending")).toBe(true);
  });

  it("denies conflicting and terminal transitions", () => {
    expect(canTransitionQuotationStatus("Approved", "Rejected")).toBe(false);
    expect(canTransitionQuotationStatus("Rejected", "Approved")).toBe(false);
    expect(
      canTransitionQuotationStatus("Approved", QUOTATION_STATUS.CONVERTED),
    ).toBe(false);
    expect(
      canTransitionQuotationStatus(QUOTATION_STATUS.CONVERTED, "Pending"),
    ).toBe(false);
    expect(
      canTransitionQuotationStatus(QUOTATION_STATUS.CONVERTED, "Approved"),
    ).toBe(false);
    expect(() =>
      assertQuotationStatusTransition("Approved", "Rejected"),
    ).toThrow(QuotationTransitionError);
    expect(() =>
      assertQuotationStatusTransition(
        QUOTATION_STATUS.CONVERTED,
        QUOTATION_STATUS.PENDING,
      ),
    ).toThrow(/Converted to Sale/);
  });

  it("blocks archived and converted quotations from metadata updates", () => {
    expect(() =>
      assertQuotationMetadataUpdate(
        {
          status: "Pending",
          archivedAt: "2026-09-15T00:00:00.000Z",
        },
        "Approved",
      ),
    ).toThrow(/Archived/);
    expect(() =>
      assertQuotationMetadataUpdate(
        {
          status: QUOTATION_STATUS.CONVERTED,
          sale: { id: "sale-1" },
        },
        "Pending",
      ),
    ).toThrow(/Converted/);
    expect(() =>
      assertQuotationMetadataUpdate({ status: "Approved" }, "Rejected"),
    ).toThrow(QuotationTransitionError);
    expect(() =>
      assertQuotationMetadataUpdate({ status: "Pending" }, "Approved"),
    ).not.toThrow();
  });

  it("exposes status-aware UI eligibility", () => {
    const pending = { status: "Pending" };
    const approved = { status: "Approved" };
    const rejected = { status: "Rejected" };
    const converted = { status: QUOTATION_STATUS.CONVERTED };
    const archived = {
      status: "Pending",
      archivedAt: "2026-09-15T00:00:00.000Z",
    };

    expect(canApproveQuotation(pending)).toBe(true);
    expect(canRejectQuotation(pending)).toBe(true);
    expect(canReopenQuotation(pending)).toBe(false);
    expect(canRevokeQuotationApproval(pending)).toBe(false);

    expect(canApproveQuotation(approved)).toBe(false);
    expect(canRejectQuotation(approved)).toBe(false);
    expect(canRevokeQuotationApproval(approved)).toBe(true);
    expect(canEditQuotationClientName(approved)).toBe(true);

    expect(canReopenQuotation(rejected)).toBe(true);
    expect(canApproveQuotation(rejected)).toBe(false);

    expect(canApproveQuotation(converted)).toBe(false);
    expect(canRevokeQuotationApproval(converted)).toBe(false);
    expect(canEditQuotationClientName(converted)).toBe(false);
    expect(canApproveQuotation(archived)).toBe(false);
    expect(canReopenQuotation(archived)).toBe(false);
  });
});
