import { describe, expect, it } from "vitest";
import { DEFAULT_BUSINESS_RULES, capturePaymentTerms, isQuotationExpired, parseBusinessRules, quotationValidUntil, resolveBusinessRules, resolvePaymentTerms } from "./rules";
import { calculateMinimumInitialPayment, calculatePaymentDueAt } from "@/lib/sales/payment-terms";
import { assertQuotationConvertible, parseSaleCheckoutRequest, settleQuotationInitialPayment } from "@/lib/sales/checkout";
import { assertQuotationMetadataUpdate, canApproveQuotation } from "@/lib/quotations/transitions";
import { makeRoofDraft } from "@/app/(app)/estimator/estimator-form";

describe("configurable business rules", () => {
  it("starts with the existing payment and stock rules and quotations that do not expire", () => {
    expect(resolveBusinessRules(null)).toMatchObject({ initialPaymentPercent: 25, balanceDueDays: 30, defaultLowStockLevel: 10, quotationValidityDays: 0, defaultDeliveryFee: 0 });
    expect(quotationValidUntil(new Date(), 0)).toBeNull();
    expect(resolvePaymentTerms(null)).toMatchObject({ initialPaymentPercent: 25, balanceDueDays: 30 });
  });
  it.each([
    { initialPaymentPercent: 0 }, { initialPaymentPercent: 101 }, { initialPaymentPercent: 25.001 },
    { balanceDueDays: 0 }, { balanceDueDays: 1.5 }, { quotationValidityDays: -1 }, { quotationValidityDays: 14.5 },
    { defaultDeliveryFee: -1 }, { defaultDeliveryFee: 0.001 }, { defaultLowStockLevel: -1 },
    { estimatorPitchDegrees: 89 }, { estimatorLengthMode: "INVALID" },
    { estimatorRedirectToDrafts: "true" }, { estimatorRedirectToDrafts: null },
    { quotationsDefaultTab: "history" }, { quotationsDefaultTab: null },
    { posQuotationsDefaultTab: "drafts" }, { posQuotationsDefaultTab: null },
    { acceptedPaymentMethods: [] }, { acceptedPaymentMethods: ["CASH", "CASH"] }, { acceptedPaymentMethods: ["UNKNOWN"] },
    { allowFreeDelivery: true },
  ])("rejects invalid operating rules %j", (changes) => {
    expect(() => parseBusinessRules({ ...DEFAULT_BUSINESS_RULES, ...changes })).toThrow();
  });
  it("preserves existing navigation for settings saved before the new defaults", () => {
    const legacy = { ...DEFAULT_BUSINESS_RULES } as Partial<typeof DEFAULT_BUSINESS_RULES>;
    delete legacy.estimatorRedirectToDrafts;
    delete legacy.quotationsDefaultTab;
    delete legacy.posQuotationsDefaultTab;
    expect(resolveBusinessRules(legacy)).toEqual(DEFAULT_BUSINESS_RULES);
  });
  it.each(["drafts", "active", "sold", "rejected", "archived"])("accepts %s as the default Quotations tab", (quotationsDefaultTab) => {
    expect(parseBusinessRules({ ...DEFAULT_BUSINESS_RULES, estimatorRedirectToDrafts: true, quotationsDefaultTab, posQuotationsDefaultTab: "outstanding" }))
      .toMatchObject({ estimatorRedirectToDrafts: true, quotationsDefaultTab, posQuotationsDefaultTab: "outstanding" });
  });
  it("uses frozen payment percentages and deadlines without adding a delivery fee to pickup", () => {
    const terms = capturePaymentTerms({ initialPaymentPercent: 40, balanceDueDays: 7 });
    expect(calculateMinimumInitialPayment(1000, terms)).toBe(400);
    expect(() => settleQuotationInitialPayment(1000, "CASH", 399, terms)).toThrow("40%");
    expect(settleQuotationInitialPayment(1000, "CASH", 400, terms).amountApplied).toBe(400);
    const paidAt = new Date("2026-10-04T10:00:00Z");
    expect(calculatePaymentDueAt(paidAt, terms).toISOString()).toBe("2026-10-11T10:00:00.000Z");
    expect(parseSaleCheckoutRequest({ quotationId: "quote", paymentMethod: "CASH", amountPaid: 400 }).deliveryFee).toBe(0);
    expect(() => parseSaleCheckoutRequest({ quotationId: "quote", paymentMethod: "CASH", amountPaid: 400, fulfillment: "DELIVERY", deliveryFee: 0 })).toThrow();
  });
  it("expires at the stored deadline and prevents approval or conversion without expiring invoices", () => {
    const issuedAt = new Date("2026-10-04T10:00:00Z");
    const validUntil = quotationValidUntil(issuedAt, 14)!;
    expect(validUntil.toISOString()).toBe("2026-10-18T10:00:00.000Z");
    expect(isQuotationExpired({ validUntil }, new Date(validUntil.getTime() - 1))).toBe(false);
    expect(isQuotationExpired({ validUntil }, validUntil)).toBe(true);
    const expired = { status: "Approved", validUntil: new Date(0) };
    expect(() => assertQuotationConvertible(expired)).toThrow("expired");
    expect(canApproveQuotation({ ...expired, status: "Pending" })).toBe(false);
    expect(() => assertQuotationMetadataUpdate({ ...expired, status: "Pending" }, "Approved")).toThrow("expired");
  });
  it("prefills new roof entries without altering existing drafts", () => {
    const existing = makeRoofDraft(1, "original");
    const next = makeRoofDraft(2, "new", { estimatorPitchDegrees: 22.5, estimatorLengthMode: "SLOPE_LENGTH" });
    expect(existing).toMatchObject({ pitchDegrees: "15", lengthMode: "HORIZONTAL_RUN" });
    expect(next).toMatchObject({ pitchDegrees: "22.5", lengthMode: "SLOPE_LENGTH" });
  });
});
