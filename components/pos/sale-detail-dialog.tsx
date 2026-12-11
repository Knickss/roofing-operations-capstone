"use client";
import { SaleItemDetails, SaleItemQuantity } from "./sale-item-order";
import { resolveSaleRoofSheets, formatBillingUnit } from "@/lib/roof-sheet-requirements";
import { statusClasses } from "@/lib/ui-tones";

import { useState } from "react";
import Link from "next/link";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { PaymentReceiptDialog } from "@/components/pos/payment-receipt-dialog";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { formatStockUnitLabel } from "@/lib/catalog/constants";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { formatCurrency, formatDateShort, formatDateTime } from "@/lib/formatters";
import { canVoidSales } from "@/lib/auth/policy";
import { posQuotationCollectionHref, toPaymentReceiptFromRecordedPayment } from "@/lib/pos/cart";
import { formatCollectionState } from "@/lib/sales/payment";
import { cn } from "@/lib/utils";
import {
  canVoidCompletedSale,
  cashierLabel,
  formatSaleFulfillment,
  formatSalePaymentMethod,
  formatSaleSource,
  formatSaleStatus,
  saleLineDisplayName,
  type SaleDetail,
  type SalePaymentDto,
} from "@/lib/sales/types";
import type { AppRole } from "@/lib/navigation";

export function SaleDetailDialog({
  open,
  onOpenChange,
  sale,
  isLoading,
  error,
  role,
  allowVoid = false,
  onVoided,
  onReprint,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: SaleDetail | null;
  isLoading: boolean;
  error: string | null;
  role: AppRole;
  allowVoid?: boolean;
  onVoided: (sale: SaleDetail) => void;
  onReprint: (sale: SaleDetail) => void;
}) {
  const [showVoidForm, setShowVoidForm] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [isVoiding, setIsVoiding] = useState(false);
  const [voidConfirmation, setVoidConfirmation] = useState<{ saleId: string; reason: string } | null>(null);
  const [reprintPayment, setReprintPayment] = useState<SalePaymentDto | null>(
    null,
  );

  const canVoid =
    allowVoid &&
    sale !== null &&
    canVoidSales(role) &&
    canVoidCompletedSale(sale.status);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen && isVoiding) return;
    if (!nextOpen) {
      setShowVoidForm(false);
      setVoidReason("");
      setReprintPayment(null);
      setVoidConfirmation(null);
    }
    onOpenChange(nextOpen);
  }

  function requestVoidConfirmation() {
    if (!open || !sale || !canVoid || isVoiding || isLoading || error) return;
    const reason = voidReason.trim();
    if (!reason) {
      toast.error("Enter a reason before voiding this sale.");
      return;
    }
    setVoidConfirmation({ saleId: sale.id, reason });
  }

  async function confirmVoid() {
    if (!open || !sale || !canVoid || isVoiding || isLoading || error || voidConfirmation?.saleId !== sale.id) return;
    const reason = voidConfirmation.reason;

    setIsVoiding(true);
    try {
      const response = await fetch(
        `/api/sales/${encodeURIComponent(sale.id)}/void`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        },
      );
      const result = await readJsonObjectResponse<SaleDetail>(
        response,
        "Failed to void this sale.",
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Invoice ${result.data.invoiceNumber} was voided.`);
      setShowVoidForm(false);
      setVoidReason("");
      setVoidConfirmation(null);
      onVoided(result.data);
    } catch {
      toast.error("Failed to void this sale.");
    } finally {
      setIsVoiding(false);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] grid-cols-1 overflow-x-hidden overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Transaction details</DialogTitle>
          <DialogDescription>
            Historical invoice, collection state, and payment snapshot for this
            sale. Sale status and collection status are tracked separately.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className="py-8 text-center text-sm text-ink-muted">
            Loading transaction...
          </p>
        ) : error ? (
          <p className="py-8 text-center text-sm text-brand-text">{error}</p>
        ) : sale ? (
          <div className="min-w-0 space-y-6 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-lg font-semibold text-ink-strong [overflow-wrap:anywhere]">
                  {sale.invoiceNumber}
                </p>
                <p className="text-sm text-ink-muted">
                  {formatDateTime(sale.createdAt)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
                    statusClasses(sale.status),
                  )}
                >
                  {formatSaleStatus(sale.status)}
                </span>
                {sale.status !== "VOIDED" ? (
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
                      statusClasses(sale.collectionState),
                    )}
                  >
                    {formatCollectionState(sale.collectionState)}
                  </span>
                ) : null}
              </div>
            </div>

            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <DetailField label="Customer" value={sale.customerName} />
              {sale.customerPhone ? <DetailField label="Phone number" value={sale.customerPhone} /> : null}
              <DetailField
                label="Cashier"
                value={cashierLabel(sale.createdBy)}
              />
              <DetailField
                label="Source"
                value={formatSaleSource(sale.quotationId)}
              />
              <DetailField
                label="Payment"
                value={formatSalePaymentMethod(sale.paymentMethod)}
              />
              <DetailField
                label="Fulfillment"
                value={formatSaleFulfillment(sale.fulfillment)}
              />
              {sale.quotation ? (
                <DetailField
                  label="Quotation"
                  value={sale.quotation.clientName}
                />
              ) : null}
            </dl>

            <div className="min-w-0 overflow-hidden rounded-lg border border-line">
              <div aria-hidden className="hidden gap-4 border-b border-line bg-surface-subtle/80 px-3 py-3 font-medium sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]">
                <span>Item</span>
                <span className="text-right">Qty</span>
                <span className="text-right">Unit price</span>
                <span className="text-right">Subtotal</span>
              </div>
              <ul aria-label="Purchased items" className="divide-y divide-line-subtle">
                {sale.items.map((item) => (
                  <li key={item.id} className="grid min-w-0 gap-3 px-3 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.1fr)_minmax(0,1.1fr)_minmax(0,1.1fr)] sm:gap-4">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <p className="font-medium text-ink">
                        {saleLineDisplayName(item)}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {item.skuSnapshot ? `SKU ${item.skuSnapshot} · ` : ""}
                        {formatStockUnitLabel(item.unitTypeSnapshot, item.quantity)}
                      </p>
                      <SaleItemDetails item={{ ...item, roofSheetRequirement: item.roofSheetRequirement ?? resolveSaleRoofSheets(item) }} />
                      {item.fulfillmentModeSnapshot === "MADE_TO_ORDER" ? <p className="text-xs text-info-strong">Supplier-order</p> : null}
                    </div>
                    <dl className="grid min-w-0 grid-cols-2 gap-3 sm:contents">
                      <div className="min-w-0 sm:text-right">
                        <dt className="mb-1 text-xs text-ink-muted sm:sr-only">Qty</dt>
                        <dd>
                          <SaleItemQuantity item={{ ...item, roofSheetRequirement: item.roofSheetRequirement ?? resolveSaleRoofSheets(item) }} />
                        </dd>
                      </div>
                      <div className="min-w-0 text-right tabular-nums [overflow-wrap:anywhere]">
                        <dt className="mb-1 text-xs text-ink-muted sm:sr-only">Unit price</dt>
                        <dd>
                          <p>{formatCurrency(item.priceSold)}</p>
                          <p className="mt-1 text-xs text-ink-muted">/ {formatBillingUnit(item.unitTypeSnapshot)}</p>
                        </dd>
                      </div>
                      <div className="col-span-2 flex min-w-0 justify-between gap-3 tabular-nums sm:col-span-1 sm:block sm:text-right [overflow-wrap:anywhere]">
                        <dt className="text-xs text-ink-muted sm:sr-only">Subtotal</dt>
                        <dd className="font-medium">{formatCurrency(item.subtotal)}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1 text-sm">
              {sale.fulfillment === "DELIVERY" ? (
                <p className="flex justify-between text-ink-body">
                  <span>Delivery fee</span>
                  <span className="tabular-nums">
                    {formatCurrency(sale.deliveryFee)}
                  </span>
                </p>
              ) : null}
              <p className="flex justify-between font-semibold text-ink-strong">
                <span>Invoice total</span>
                <span className="tabular-nums">
                  {formatCurrency(sale.totalAmount)}
                </span>
              </p>
              <p className="flex justify-between text-ink-body">
                <span>Collected</span>
                <span className="tabular-nums">
                  {formatCurrency(sale.amountPaid)}
                </span>
              </p>
              {sale.status !== "VOIDED" ? (
                <>
                  <p className="flex justify-between text-ink-body">
                    <span>Outstanding balance</span>
                    <span className="tabular-nums">
                      {formatCurrency(sale.remainingBalance)}
                    </span>
                  </p>
                  {sale.remainingBalance > 0 && sale.paymentDueAt ? (
                    <p className="flex justify-between text-ink-body">
                      <span>Balance due</span>
                      <span>{formatDateShort(sale.paymentDueAt)}</span>
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-ink-strong">
                Payment history
              </h3>
              {sale.payments.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No payment records are on file for this invoice.
                </p>
              ) : (
                <ul className="divide-y divide-line-subtle overflow-hidden rounded-lg border border-line">
                  {sale.payments.map((payment) => {
                    const isCash = payment.paymentMethod === "CASH";
                    return (
                      <li
                        key={payment.id}
                        className="flex flex-wrap items-start justify-between gap-3 px-3 py-3"
                      >
                        <div className="min-w-0 flex-1 basis-48 space-y-0.5 [overflow-wrap:anywhere]">
                          <p className="font-mono text-sm font-medium text-ink">
                            {payment.paymentNumber}
                          </p>
                          <p className="text-xs text-ink-muted">
                            {formatDateTime(payment.paidAt)} ·{" "}
                            {formatSalePaymentMethod(payment.paymentMethod)} ·{" "}
                            {cashierLabel(payment.recordedBy)}
                          </p>
                          {isCash ? (
                            <p className="text-xs text-ink-muted">
                              Tendered {formatCurrency(payment.amountTendered)}
                              {payment.changeDue > 0
                                ? ` · Change ${formatCurrency(payment.changeDue)}`
                                : ""}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold tabular-nums text-ink-strong">
                            {formatCurrency(payment.amountApplied)}
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="border-line"
                            onClick={() => setReprintPayment(payment)}
                          >
                            <Printer />
                            Reprint
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {sale.status === "VOIDED" ? (
              <div className="rounded-lg border border-brand-line bg-brand-soft px-3 py-2 text-sm text-brand-emphasis">
                <p className="font-medium">Voided</p>
                <p>
                  {sale.voidedAt ? formatDateTime(sale.voidedAt) : ""}
                  {sale.voidedBy
                    ? ` · ${cashierLabel(sale.voidedBy)}`
                    : ""}
                </p>
                {sale.voidReason ? (
                  <p className="mt-1 text-brand-emphasis">{sale.voidReason}</p>
                ) : null}
              </div>
            ) : null}

            {showVoidForm && canVoid ? (
              <div className="space-y-3 rounded-lg border border-line bg-surface-subtle p-3">
                <Label htmlFor="void-reason">Reason for void</Label>
                <textarea
                  id="void-reason"
                  value={voidReason}
                  onChange={(event) => setVoidReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  disabled={isVoiding}
                  placeholder="Describe why this invoice is being voided."
                  className="w-full rounded-lg border border-control bg-surface px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <p className="text-xs text-ink-muted">
                  Voiding cancels this sale and restores stocked inventory once.
                  The sale and its recorded payments are excluded from sales and
                  collection totals in Analytics, dashboard KPIs, and Sales History.
                  The invoice, line items, and payment history are kept for audit.
                  No refund is issued or recorded.
                </p>
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className={cn("sm:justify-between")}>
          <div className="flex flex-wrap gap-2">
            {sale && sale.status !== "VOIDED" && sale.remainingBalance > 0 ? <Button asChild variant="brand"><Link href={posQuotationCollectionHref(sale.id)} onNavigate={() => handleOpenChange(false)}>Collect payment</Link></Button> : null}
            {sale ? (
              <Button variant="outline" onClick={() => onReprint(sale)}>
                <Printer />
                Reprint receipt
              </Button>
            ) : null}
            {canVoid && !showVoidForm ? (
              <Button
                variant="destructive"
                onClick={() => setShowVoidForm(true)}
              >
                Void sale
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {showVoidForm && canVoid ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowVoidForm(false);
                    setVoidReason("");
                    setVoidConfirmation(null);
                  }}
                  disabled={isVoiding}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={requestVoidConfirmation}
                  disabled={isVoiding}
                >
                  {isVoiding ? "Voiding..." : "Void sale"}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => handleOpenChange(false)}>
                Close
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
      <CatalogConfirmDialog
        open={open && canVoid && !isLoading && !error && voidConfirmation !== null && voidConfirmation.saleId === sale?.id}
        pending={isVoiding}
        title="Void this sale?"
        description={`Void invoice ${sale?.invoiceNumber ?? ""}? This restores stocked inventory and excludes the sale and its recorded payments from sales and collection totals. No refund is issued or recorded. This cannot be undone.`}
        confirmLabel="Confirm void"
        pendingLabel="Voiding..."
        confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
        onOpenChange={(nextOpen) => { if (!nextOpen && !isVoiding) setVoidConfirmation(null); }}
        onConfirm={() => void confirmVoid()}
      >
        <dl className="space-y-3 text-sm">
          <DetailField label="Invoice total" value={sale ? formatCurrency(sale.totalAmount) : ""} />
          <DetailField label="Reason for void" value={voidConfirmation?.reason ?? ""} />
        </dl>
      </CatalogConfirmDialog>
      <PaymentReceiptDialog
        open={reprintPayment !== null && sale !== null}
        onOpenChange={(open) => {
          if (!open) setReprintPayment(null);
        }}
        receipt={
          reprintPayment && sale
            ? toPaymentReceiptFromRecordedPayment(reprintPayment, sale)
            : null
        }
        title="Payment receipt"
      />
    </>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <dt className="text-xs uppercase tracking-wide text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-ink">{value}</dd>
    </div>
  );
}
