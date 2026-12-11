import { describe, expect, it } from "vitest";
import { activeRevision, revisionHref } from "./revision-state";
import { customerQuotationLabel } from "./customer-decision";
import { canProcessQuotationSale } from "@/lib/quotation-types";
import { assertQuotationConvertible } from "@/lib/sales/checkout";

describe("quotation revision holds", () => {
  const accepted = { status: "Approved", effectiveAcceptanceId: "customer-acceptance" };
  it("blocks checkout consistently for database records and serialized rows without erasing acceptance", () => {
    const original = { ...accepted, revisionDrafts: [{ id: "revision-draft" }] };
    const revision = activeRevision(original);
    expect(revisionHref(revision!)).toBe("/estimator?draftId=revision-draft");
    expect(customerQuotationLabel(original)).toBe("Revision draft in progress");
    expect(canProcessQuotationSale(original)).toBe(false);
    expect(canProcessQuotationSale({ ...accepted, activeRevision: revision })).toBe(false);
    expect(() => assertQuotationConvertible(original)).toThrow(/on hold/);
    expect(original.effectiveAcceptanceId).toBe("customer-acceptance");
    expect(canProcessQuotationSale({ ...accepted, revisionDrafts: [], revisions: [] })).toBe(true);
  });
  it("keeps the original on hold after the draft becomes a proposed quotation", () => {
    const original = { ...accepted, revisions: [{ id: "proposed-quote", createdAt: "2026-11-07T00:00:00Z" }] };
    const revision = activeRevision(original)!;
    expect(revision.kind).toBe("quotation");
    expect(revisionHref(revision)).toBe("/quotations?quotationId=proposed-quote");
    expect(customerQuotationLabel(original)).toBe("Revision awaiting acceptance");
    expect(canProcessQuotationSale(original)).toBe(false);
  });
});
