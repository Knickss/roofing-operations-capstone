import { describe, expect, it } from "vitest";
import { assertQuotationReasonAction, parseQuotationReason, quotationStatusAction } from "./reason";

describe("quotation decision reasons", () => {
  it("trims optional reasons without inventing a reason for a blank or missing value", () => {
    expect(parseQuotationReason({ reason: "  Customer declined  " })).toBe("Customer declined");
    for (const body of [{}, { reason: null }, { reason: " " }]) expect(parseQuotationReason(body)).toBeNull();
    expect(parseQuotationReason({ reason: `  ${"r".repeat(500)}  ` })).toHaveLength(500);
  });
  it.each([false, 2, [], {}, "r".repeat(501), "bad\u0000reason", "bad\nreason"])("rejects invalid reasons: %j", (reason) => {
    expect(() => parseQuotationReason({ reason })).toThrow();
  });
  it("classifies correction actions by actual prior status, including legacy Draft", () => {
    expect(quotationStatusAction("Approved", "Pending")).toBe("QUOTATION_APPROVAL_REVOKED");
    expect(quotationStatusAction("Rejected", "Pending")).toBe("QUOTATION_REOPENED");
    expect(quotationStatusAction("Draft", "Rejected")).toBe("QUOTATION_REJECTED");
    expect(quotationStatusAction("Draft", "Pending")).toBeNull();
    expect(() => assertQuotationReasonAction("Review", "QUOTATION_APPROVED")).toThrow();
    expect(() => assertQuotationReasonAction("Review", null)).toThrow();
  });
});
