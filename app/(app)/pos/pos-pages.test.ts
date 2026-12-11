import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import { previewInstallmentPayment, previewQuotationInitialPayment } from "@/lib/pos/cart";
import type { Quotation } from "@/lib/quotation-types";
import type { SaleDetail } from "@/lib/sales/types";
import POSPage from "./pos-client";
import QuotationSalesPage from "./quotations/quotations-client";

const scenario = vi.hoisted(() => ({ mode: "direct", locked: false, pending: false, preview: false, stateIndex: 0 }));
const navigation = vi.hoisted(() => ({ replace: vi.fn(), onSaleComplete: undefined as Parameters<typeof import("@/components/pos/use-pos-checkout").usePosCheckout>[0]["onSaleComplete"] }));
const material = { id: "screw", name: "Test screw", sku: "SCREW-1", category: "HARDWARE", unitType: "PIECE",
  availability: "AVAILABLE", fulfillmentMode: "STOCKED", stockQuantity: 10, pricePerMeter: 100 };
const quote: Quotation = { id: "quote-1", clientName: "Jamie", status: "Approved", effectiveAcceptanceId: "acceptance-fixture", totalAmount: 100,
  createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
  roofLength: 0, roofWidth: 0, pitchDegrees: 15, gutterRun: 0,
  items: [{ id: "line-1", materialId: material.id, quantity: 1, subtotal: 100, unitPriceSnapshot: 100, material }] };
const sale: SaleDetail = { id: "sale-1", invoiceNumber: "INV-1", customerName: "Jamie", createdAt: "2026-10-01T00:00:00Z",
  totalAmount: 100, amountPaid: 25, remainingBalance: 75, paymentMethod: "CASH", collectionState: "PARTIALLY_PAID",
  fulfillment: "PICKUP", deliveryFee: 0, quotationId: null, quotation: null, status: "COMPLETED", createdBy: null,
  itemCount: 1, changeDue: 0, paymentDueAt: null, payments: [], items: [], voidedAt: null, voidedBy: null, voidReason: null };

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState<T>(initial: T | (() => T)) {
    const index = scenario.stateIndex++;
    // Inject workspace data while leaving the real React renderer and UI components intact.
    const workspaceState: Record<number, unknown> = {
      0: [{ ...quote, itemCount: 1 }, { ...quote, itemCount: 1, id: "quote-2", clientName: "Alex" }],
      1: [sale, { ...sale, id: "sale-2", invoiceNumber: "INV-2", customerName: "Alex" }],
      4: false, 5: false, 7: scenario.locked,
      9: scenario.preview ? "quote-1" : null,
    };
    return actual.useState<T>(scenario.mode !== "direct" && index in workspaceState ? workspaceState[index] as T : initial);
  } };
});
// Simulate a cold preview chunk. It must not replace the already loaded workspace.
vi.mock("next/dynamic", () => ({ default: () => function ColdPreview() {
  throw new Promise<void>(() => {});
} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: navigation.replace }), useSearchParams: () => new URLSearchParams(
  scenario.mode === "approved" ? "quotationId=quote-1" : scenario.mode === "outstanding" ? "tab=outstanding&saleId=sale-1" : "",
) }));
vi.mock("@/components/user-preferences-provider", () => ({ useUserPreferences: () => ({ posQuotationsDefaultTab: "outstanding", tablePageSize: 20 }) }));
vi.mock("@/components/business-rules-provider", () => ({ useBusinessRules: () => DEFAULT_BUSINESS_RULES }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "user-1" }) }));
vi.mock("@/components/pos/use-pos-checkout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/pos/use-pos-checkout")>();
  return { usePosCheckout(options: Parameters<typeof actual.usePosCheckout>[0]) {
    navigation.onSaleComplete = options.onSaleComplete;
    const base = actual.usePosCheckout({ ...options, loadCatalog: false });
    const isQuotation = Boolean(options.quotationId);
    return { ...base, materials: [material], isLoadingCatalog: false,
      cart: scenario.pending ? [] : [{ material, quantity: 1, customPrice: 100, selectedColor: null }],
      totalAmount: 100, merchandiseTotal: 100, paymentMethod: "GCASH", amountPaid: "", insufficientFullCash: false,
      customerName: "Jamie", customerPhone: "09123456789", customerDetailsValid: true,
      loadedQuotation: isQuotation ? { ...quote, status: scenario.pending ? "Converted to Sale" : "Approved" } : null,
      quotationCheckoutActive: isQuotation && !scenario.pending, initialPaymentActive: isQuotation && !scenario.pending,
      quotationPaymentPreview: isQuotation ? previewQuotationInitialPayment({ invoiceTotal: 100, paymentMethod: "GCASH", amountPaid: 100, paymentOption: "FULL" }) : null,
      isProcessing: scenario.locked, controlsLocked: scenario.locked || scenario.pending,
      pendingCheckout: scenario.pending ? { idempotencyKey: "saved", body: "{}", summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 100 } } : null,
    };
  } };
});
vi.mock("@/components/pos/use-pos-installment", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/pos/use-pos-installment")>();
  return { usePosInstallment(options: Parameters<typeof actual.usePosInstallment>[0]) {
    const base = actual.usePosInstallment(options);
    return { ...base, sale: scenario.pending ? { ...sale, remainingBalance: 0, collectionState: "PAID" as const } : sale,
      isLoadingSale: false, paymentMethod: "GCASH", amountPaid: 25, isProcessing: scenario.locked,
      controlsLocked: scenario.locked || scenario.pending,
      paymentPreview: previewInstallmentPayment({ remainingBalance: 75, paymentMethod: "GCASH", amount: 25 }),
      pendingPayment: scenario.pending ? { idempotencyKey: "saved", body: "{}", summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 25 } } : null,
    };
  } };
});

describe("POS page wiring", () => {
  beforeEach(() => { scenario.mode = "direct"; scenario.locked = false; scenario.pending = false; scenario.preview = false; scenario.stateIndex = 0; navigation.replace.mockClear(); navigation.onSaleComplete = undefined; });

  it("keeps the queue and basket visible while the preview code is loading for the first time", () => {
    scenario.mode = "approved";
    scenario.preview = true;
    const html = renderToStaticMarkup(createElement(QuotationSalesPage));
    expect(html).toContain("Quotes sales &amp; balances");
    expect(html).toContain("Preview quotation QT-");
    expect(html).toContain("Collect payment");
    expect(html).not.toContain("Loading quotation sales...");
  });

  it("stays on accepted quotations after a sale when the preferred tab is outstanding", () => {
    scenario.mode = "approved";
    renderToStaticMarkup(createElement(QuotationSalesPage));
    expect(navigation.onSaleComplete).toBeDefined();
    navigation.onSaleComplete?.({ sale, paymentReceipt: null, itemNames: {}, wasQuotation: true });
    expect(navigation.replace).toHaveBeenCalledWith("/pos/quotations?tab=approved", { scroll: false });
  });

  it.each([false, true])("renders direct POS and locks catalog additions during processing: %s", (locked) => {
    scenario.locked = locked;
    const html = renderToStaticMarkup(createElement(POSPage));
    const addButton = html.match(/<button[^>]*aria-label="Add Test screw to basket"[^>]*>/)?.[0];
    expect(addButton).toBeDefined();
    expect(addButton?.includes('disabled=""')).toBe(locked);
    expect(html).toContain('id="customerPhone"');
    expect(html).toContain(locked ? "Processing sale..." : "Finalize sale");
  });

  it.each(["approved", "outstanding"])("locks selection links and tabs while the %s basket is processing", (mode) => {
    scenario.mode = mode;
    scenario.locked = true;
    const html = renderToStaticMarkup(createElement(QuotationSalesPage));
    expect(html.match(/<button[^>]*role="tab"[^>]*disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain(mode === "approved" ? "quotationId=quote-2" : "saleId=sale-2");
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
    if (mode === "approved") {
      const previews = html.match(/<button[^>]*aria-label="Preview quotation [^"]+"[^>]*>/g);
      expect(previews).toHaveLength(2);
      for (const preview of previews ?? []) expect(preview).toContain('disabled=""');
    }
    if (mode === "outstanding") {
      expect(html.match(/<button[^>]*aria-label="View transaction details for INV-2"[^>]*>/)?.[0]).toContain('disabled=""');
    }
  });

  it.each(["approved", "outstanding"])("renders %s checkout with selectable queue rows", (mode) => {
    scenario.mode = mode;
    const html = renderToStaticMarkup(createElement(QuotationSalesPage));
    expect(html).toContain(mode === "approved" ? "quotationId=quote-2" : "saleId=sale-2");
    expect(html.includes('id="customerPhone"')).toBe(mode === "approved");
    expect(html).toContain(mode === "approved" ? "Collect payment" : "Record payment");
    if (mode === "approved") {
      const previews = html.match(/<button[^>]*aria-label="Preview quotation [^"]+"[^>]*>/g);
      expect(previews).toHaveLength(2);
      for (const preview of previews ?? []) expect(preview).not.toContain('disabled=""');
    }
    if (mode === "outstanding") {
      const invoiceButton = html.match(/<button[^>]*aria-label="View transaction details for INV-2"[^>]*>/)?.[0];
      expect(invoiceButton).toBeDefined();
      expect(invoiceButton).not.toContain('disabled=""');
    }
  });

  it.each(["approved", "outstanding"])("keeps recovery accessible after the %s transaction has completed", (mode) => {
    scenario.mode = mode;
    scenario.pending = true;
    const html = renderToStaticMarkup(createElement(QuotationSalesPage));
    const action = mode === "approved" ? "Recover sale" : "Recover payment";
    expect(html).toContain(action);
    expect(html).not.toMatch(new RegExp(`<button[^>]*disabled=""[^>]*>${action}</button>`));
  });
});
