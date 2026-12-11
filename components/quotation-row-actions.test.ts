import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { QuotationListItem } from "@/lib/quotation-types";
import { QuotationRowActions } from "./quotation-row-actions";

// An eager PDF import or a closed preview being rendered makes this regression fail.
vi.mock("@react-pdf/renderer", () => { throw new Error("PDF renderer loaded while rendering rows"); });
vi.mock("@/components/quotation-preview-dialog", () => ({
  QuotationPreviewDialog: () => { throw new Error("Closed preview rendered"); },
}));

describe("quotation table rendering", () => {
  it("offers resume and cancellation for a held original instead of checkout or another new draft", () => {
    const quotation: QuotationListItem = { id: "q-1", clientName: "Customer", status: "Approved", effectiveAcceptanceId: "acceptance",
      totalAmount: 100, createdAt: "2026-10-07", updatedAt: "2026-10-07", itemCount: 2,
      activeRevision: { id: "existing-draft", kind: "draft", reference: null } };
    const html = renderToStaticMarkup(createElement(QuotationRowActions, { quotation, onUpdated: vi.fn() }));
    expect(html).toContain("Resume revision");
    expect(html).toContain("Cancel revision");
    expect(html).toContain("/estimator?draftId=existing-draft");
    expect(html).not.toContain("Proceed to POS");
    expect(html).not.toContain("Customer actions");
  });
  it.each(["Pending", "Approved", "Rejected", "Converted to Sale"])("renders %s actions without document data or eager PDF generation", (status) => {
    const quotation: QuotationListItem = { id: "q-1", clientName: "Customer", status, totalAmount: 100,
      createdAt: "2026-10-07", updatedAt: "2026-10-07", itemCount: 2,
      sale: status === "Converted to Sale" ? { id: "sale-1", invoiceNumber: "INV-1", status: "COMPLETED",
        createdAt: "2026-10-07", totalAmount: 100, amountPaid: 25, remainingBalance: 75,
        paymentDueAt: null, collectionState: "PARTIALLY_PAID" } : null };
    const html = renderToStaticMarkup(createElement(QuotationRowActions, { quotation, onUpdated: vi.fn(), onOpenInvoice: vi.fn() }));
    expect(html).toContain("More actions for Customer");
    expect(html).not.toContain("quotation-pdf-");
    expect(html).not.toContain("Download quotation PDF");
    if (status === "Approved") expect(html).not.toContain("Proceed to POS");
    if (status === "Converted to Sale") expect(html).toContain("Collect");
  });
});
