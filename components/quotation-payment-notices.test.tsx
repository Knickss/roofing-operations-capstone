import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { QuotationPreviewDialog } from "./quotation-preview-dialog";
import type { Quotation, QuotationSaleRef } from "@/lib/quotation-types";
import { formatCurrency, formatDateTime } from "@/lib/formatters";

vi.mock("@/components/ui/dialog", () => {
  const Content = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return { Dialog: Content, DialogContent: Content, DialogHeader: Content, DialogFooter: Content,
    DialogTitle: Content, DialogDescription: Content };
});

const quotation: Quotation = {
  id: "quote", clientName: "Customer", status: "Approved", totalAmount: 1000,
  createdAt: "2026-10-14T00:00:00Z", updatedAt: "2026-10-14T00:00:00Z",
  validUntil: "2100-10-21T00:00:00Z", paymentTermsSnapshot: { version: 1, initialPaymentPercent: 25, balanceDueDays: 1 },
  roofLength: 0, roofWidth: 0, pitchDegrees: 0, gutterRun: 0, items: [],
};
const sale: QuotationSaleRef = {
  id: "sale", invoiceNumber: "INV-1", createdAt: quotation.createdAt, status: "COMPLETED",
  totalAmount: 1000, amountPaid: 250, remainingBalance: 750,
  paymentDueAt: "2026-10-15T00:00:00Z", collectionState: "PARTIALLY_PAID",
};
const render = (patch: Partial<Quotation> = {}) => renderToStaticMarkup(
  <QuotationPreviewDialog quotation={{ ...quotation, ...patch }} open onOpenChange={() => {}} />,
);

describe("quotation validity and payment notices", () => {
  it.each([1, 30])("shows conditional saved terms and validity before conversion (%s days)", (days) => {
    const html = render({ paymentTermsSnapshot: { version: 1, initialPaymentPercent: 40, balanceDueDays: days } });
    expect(html).toContain("Valid until:");
    expect(html).toContain(`Payment terms: Minimum 40% downpayment. Balance payable within ${days} ${days === 1 ? "day" : "days"} after the first payment.`);
    expect(html).toContain("The payment deadline has not started.");
    expect(html).not.toContain("Invoice payment status");
  });

  it("retains expiry notices and omits missing historical payment terms before conversion", () => {
    expect(render({ validUntil: "2000-01-01T00:00:00Z" })).toContain("Expired:");
    const html = render({ validUntil: null, paymentTermsSnapshot: null });
    expect(html).toContain("No expiration");
    expect(html).not.toContain("Payment terms:");
    expect(html).not.toContain("The payment deadline has not started.");
  });

  it.each(["PARTIALLY_PAID", "OVERDUE"] as const)("shows the invoice's balance and actual due date for %s", (collectionState) => {
    const html = render({ sale: { ...sale, collectionState }, validUntil: "2000-01-01T00:00:00Z" });
    expect(html).toContain("Invoice: INV-1");
    expect(html).toContain(collectionState === "OVERDUE" ? "Payment overdue" : "Partially paid");
    expect(html).toContain(`Remaining balance: ${formatCurrency(750)}`);
    expect(html).toContain(`Balance due: ${formatDateTime(sale.paymentDueAt!)}`);
    expect(html).not.toMatch(/Expired:|Valid until:|No expiration|Payment terms:|The payment deadline has not started/);
  });

  it("shows Paid in full without a historical due date or expiry notice", () => {
    const html = render({ status: "Converted to Sale", sale: { ...sale, amountPaid: 1000, remainingBalance: 0, collectionState: "PAID" } });
    expect(html).toContain("Paid in full");
    expect(html).not.toMatch(/Balance due:|Remaining balance:|Valid until:|No expiration|Payment terms:|The payment deadline has not started/);
  });

  it("does not describe a voided invoice as paid or owing a balance", () => {
    const html = render({ sale: { ...sale, status: "VOIDED", collectionState: "VOIDED", remainingBalance: 0 } });
    expect(html).toContain("Invoice voided");
    expect(html).not.toMatch(/Paid in full|Balance due:|Remaining balance:/);
  });

  it("does not invent payment details or revive expiry for converted quotations without an invoice reference", () => {
    const html = render({ status: "Converted to Sale" });
    expect(html).toContain("Invoice payment details are unavailable.");
    expect(html).not.toMatch(/Paid in full|Balance due:|Valid until:|No expiration|Payment terms:|The payment deadline has not started/);
  });
});
