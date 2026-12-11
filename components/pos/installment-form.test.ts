import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { InstallmentForm } from "./installment-form";
import { previewInstallmentPayment } from "@/lib/pos/cart";
import type { PendingPosRequest } from "@/lib/pos/pending-request";

const session = vi.hoisted(() => ({ processing: false, pending: null as PendingPosRequest | null, balance: 75_000 }));
vi.mock("@/components/pos/use-pos-installment", () => ({ usePosInstallment: () => ({
  acceptedPaymentMethods: ["CASH"], paymentSettingsAvailable: true, saleId: "sale-1", loadError: null, isLoadingSale: false,
  sale: { id: "sale-1", customerName: "Legacy buyer", invoiceNumber: "INV-1", remainingBalance: session.balance,
    totalAmount: 100_000, amountPaid: 100_000 - session.balance, paymentDueAt: null, collectionState: session.balance ? "PARTIALLY_PAID" : "PAID", status: "COMPLETED", payments: [] },
  paymentMethod: "CASH", paymentOption: "PARTIAL", amountPaid: 10_000, isProcessing: session.processing,
  controlsLocked: session.processing || Boolean(session.pending), pendingPayment: session.pending, recoveryStorageError: null,
  paymentPreview: previewInstallmentPayment({ remainingBalance: session.balance, paymentMethod: "CASH", amount: 10_000 }),
  setPaymentMethod: vi.fn(), setPaymentOption: vi.fn(), setAmountPaid: vi.fn(), handleCollectPayment: vi.fn(),
}) }));
afterEach(() => { session.processing = false; session.pending = null; session.balance = 75_000; });
function markup() {
  return renderToStaticMarkup(createElement(InstallmentForm, { saleId: "sale-1", clearHref: "/pos/quotations?tab=outstanding", onPaymentComplete: vi.fn() }));
}
it("does not imply settlement for a partial payment on an invoice without a due date", () => {
  expect(markup()).toContain("No due date is recorded");
  expect(markup()).not.toContain("This payment will settle the invoice.");
  expect(markup()).not.toContain('id="customerPhone"');
});
it("locks payment controls and Clear while collecting", () => {
  session.processing = true;
  const html = markup();
  expect(html).toMatch(/<fieldset[^>]*disabled=""/);
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Clear<\/button>/);
});
it("keeps recovery available after an uncertain payment has settled the balance", () => {
  session.balance = 0;
  session.pending = { idempotencyKey: "key", body: "{}", summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 75_000 } };
  const html = markup();
  expect(html).toContain("Recover payment");
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Recover payment<\/button>/);
  expect(html).not.toContain("Record payment");
});
