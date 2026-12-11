import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SaleReceiptPaper } from "./sale-receipt-dialog";
import { SaleDetailDialog } from "./sale-detail-dialog";
import { directSaleReceiptFixtures, saleReceiptFixtures } from "@/lib/sales/receipt.test-fixtures";
import { saleDetailToCompletedSale } from "@/lib/pos/cart";
import { CheckoutBasket } from "./checkout-basket";
import { usePosCheckout } from "./use-pos-checkout";
import { quotationPdfFixtures } from "@/lib/quotations/document.test-fixtures";
import { quotationToCartItems } from "@/lib/pos/cart";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import { formatCurrency } from "@/lib/formatters";

vi.mock("@/components/ui/dialog", () => Object.fromEntries(["Dialog", "DialogContent", "DialogDescription", "DialogFooter", "DialogHeader", "DialogTitle"]
  .map((name) => [name, ({ children }: { children: React.ReactNode }) => createElement("div", {}, children)])));
vi.mock("@/components/business-rules-provider", () => ({ useBusinessRules: () => DEFAULT_BUSINESS_RULES }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "user-1" }) }));

const fixtures = saleReceiptFixtures();
describe("sale order detail and printable receipt", () => {
  it.each(Object.entries(fixtures))("retains %s details on receipts and history reprints", (name, sale) => {
    const html = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(sale), itemNames: { "spandrel::White": "Changed catalog" } }));
    expect(html).not.toContain("Changed catalog");
    expect(html).not.toMatch(/FIRST_FIT|PANEL_COVERAGE|PERIMETER_PIECE/);
    expect(html).toContain(sale.invoiceNumber);
    for (const item of sale.items) {
      expect(html).toContain(item.nameSnapshot);
      for (const batch of item.panelRequirementSnapshot?.batches ?? []) {
        expect(html).toContain(batch.sourceTakeoffLabel);
        expect(html).toContain(`${batch.panelCount} × ${batch.panelLengthM} m`);
      }
    }
    if (name === "owner") {
      for (const text of ["515 panels", "309 linear meters billed", "65 pieces", "2 pieces", "Spandrel moulding", "Manual add-on", "80.00 / linear meter", "100.00 / piece"]) expect(html).toContain(text);
    }
    if (name === "missing") expect(html).toContain("Panel details not recorded");
  });

  it("shows complete panel order evidence in the sale detail dialog", () => {
    const html = renderToStaticMarkup(createElement(SaleDetailDialog, { open: true, onOpenChange: () => {}, sale: fixtures.mixed,
      isLoading: false, error: null, role: "OWNER", allowVoid: true, onVoided: () => {}, onReprint: () => {} }));
    for (const item of fixtures.mixed.items) for (const batch of item.panelRequirementSnapshot?.batches ?? []) expect(html).toContain(batch.sourceTakeoffLabel);
    expect(html).toContain("Decking takeoff");
    expect(html).toContain("Spandrel moulding");
    expect(html).toContain("Manual add-on");
  });

  it("shows generated/manual mouldings and all panel lengths in the locked quotation basket", () => {
    function Fixture() {
      const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
      return createElement(CheckoutBasket, { checkout: { ...checkout, quotationId: "owner", quotationCheckoutActive: true,
        cart: quotationToCartItems(quotationPdfFixtures().owner) }, emptyDescription: "Select quotation" });
    }
    const html = renderToStaticMarkup(createElement(Fixture));
    expect(html).toContain("Combined ceiling: 515 × 0.6 m");
    expect(html).toContain("515 panels");
    expect(html).toContain("309 linear meters billed");
    expect(html).toContain("65 pieces");
    expect(html).toContain("2 pieces");
    expect(html).toContain("Spandrel moulding");
    expect(html).toContain("Manual add-on");
  });

  it.each(Object.entries(directSaleReceiptFixtures()))("keeps frozen direct %s evidence in detail, receipt and reprint", (name, sale) => {
    const receipt = () => renderToStaticMarkup(createElement(SaleReceiptPaper, {
      sale: saleDetailToCompletedSale(JSON.parse(JSON.stringify(sale))),
      itemNames: { "direct-spandrel::White": "Changed catalog name" },
    }));
    const html = receipt();
    expect(receipt()).toBe(html);
    const detail = renderToStaticMarkup(createElement(SaleDetailDialog, { open: true, onOpenChange: () => {}, sale,
      isLoading: false, error: null, role: "EMPLOYEE", onVoided: () => {}, onReprint: () => {} }));
    for (const view of [html, detail]) {
      expect(view).not.toMatch(/Changed catalog|takeoff|FIRST_FIT|PANEL_COVERAGE|PERIMETER_PIECE|itemsDigest|direct-panel-/);
      expect(view).toContain(sale.invoiceNumber);
      expect(view).toContain(formatCurrency(sale.totalAmount));
      for (const item of sale.items) {
        expect(view).toContain(item.nameSnapshot);
        expect(view).toContain(formatCurrency(item.subtotal));
        expect(view).toContain(formatCurrency(item.priceSold));
        for (const batch of item.panelRequirementSnapshot?.batches ?? []) {
          expect(view).toContain(`${batch.sourceTakeoffLabel}: ${batch.panelCount} × ${batch.panelLengthM} m`);
        }
      }
    }
    const batches = sale.items.flatMap((item) => item.panelRequirementSnapshot?.batches ?? []);
    expect(html.match(/data-receipt-panel-group=""/g) ?? []).toHaveLength(batches.length);
    expect(html.match(/colSpan="3"/g) ?? []).toHaveLength(batches.length);
    if (name === "mixed" || name === "long") {
      for (const text of ["Spandrel panels", "Decking panels", "Supplier-order", "65 pieces", "Plain moulding 6-inch",
        "Panel customer", "09123456789", "Delivery fee", "Remaining balance", "Balance due"])
        expect(html).toContain(text);
    }
    if (name === "mixed") {
      for (const text of ["517 panels", "309.75 linear meters billed", "15 panels", "80 linear meters billed", "2 sheets", "12 ft"])
        expect(html).toContain(text);
    }
    if (name === "long") expect(batches).toHaveLength(64);
    if (name === "rounded") {
      expect(html).toContain("60.19");
      expect(html).not.toContain("60.18");
    }
    if (name === "missing") expect(html).toContain("Panel details not recorded");
    if (name === "legacy") {
      expect(html).toContain("309");
      expect(html).not.toContain("panels");
      expect(html).not.toContain("Length group");
    }
  });
});
