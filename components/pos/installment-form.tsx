"use client";
import { statusTextClasses } from "@/lib/ui-tones";

import Link from "next/link";
import { Banknote } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency, formatDateShort } from "@/lib/formatters";
import {
  canCollectInstallment,
  type PaymentReceipt,
} from "@/lib/pos/cart";
import { formatCollectionState, formatSalePaymentMethod } from "@/lib/sales/payment";
import type { SaleDetail } from "@/lib/sales/types";
import { cn } from "@/lib/utils";
import {
  usePosInstallment,
  type PosInstallmentSession,
} from "@/components/pos/use-pos-installment";

export function InstallmentForm({
  saleId,
  onPaymentComplete,
  clearHref,
  onProcessingChange,
}: {
  saleId: string | null;
  onProcessingChange?: (processing: boolean) => void;
  onPaymentComplete: (result: {
    receipt: PaymentReceipt;
    sale: SaleDetail;
  }) => void;
  clearHref: string;
}) {
  const installment = usePosInstallment({
    saleId,
    onPaymentComplete,
    onProcessingChange,
  });

  return (
    <InstallmentFormPanel
      installment={installment}
      clearHref={clearHref}
    />
  );
}

function InstallmentFormPanel({
  installment,
  clearHref,
}: {
  installment: PosInstallmentSession;
  clearHref: string;
}) {
  const {
    acceptedPaymentMethods,
    paymentSettingsAvailable,
    saleId,
    sale,
    loadError,
    isLoadingSale,
    paymentMethod,
    setPaymentMethod,
    amountPaid,
    setAmountPaid,
    paymentOption,
    setPaymentOption,
    isProcessing,
    controlsLocked,
    pendingPayment,
    recoveryStorageError,
    paymentPreview,
    handleCollectPayment,
  } = installment;

  const collectible = sale ? canCollectInstallment(sale) : false;
  const isCash = paymentMethod === "CASH";
  const dueDateLabel =
    sale?.paymentDueAt && sale.remainingBalance > 0
      ? formatDateShort(sale.paymentDueAt)
      : null;
  const emptyDescription = saleId
    ? isLoadingSale
      ? "Invoice totals and the remaining balance will appear here after the sale loads."
      : (loadError ??
        (sale && !collectible
          ? sale.status === "VOIDED"
            ? "This sale has been voided. Payment rows are kept for audit, but no further collections can be recorded."
            : "This invoice is already paid in full."
          : "Invoice details will appear here when a sale with a remaining balance is selected."))
    : "Select an outstanding invoice to collect a follow-up payment.";

  return (
    <aside className="lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-hidden">
      <Card className="flex max-h-[inherit] min-h-0 flex-col gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
        <div className="shrink-0 bg-summary px-4 py-4 text-summary-foreground">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-summary-muted">
                <Banknote className="size-4" />
                Balance collection
              </p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(sale?.remainingBalance ?? 0)}
              </p>
              <p className="mt-1 text-xs text-ink-faint">Remaining balance</p>
            </div>
            {saleId ? (
              <Button
                asChild={!controlsLocked}
                disabled={controlsLocked}
                variant="outline"
                size="sm"
                className="h-7 border-summary-line bg-transparent px-2.5 text-xs text-summary-foreground hover:bg-summary-hover hover:text-summary-foreground"
              >
                {controlsLocked ? "Clear" : <Link href={clearHref}>Clear</Link>}
              </Button>
            ) : null}
          </div>
        </div>

        <CardContent className="flex min-h-0 flex-1 flex-col overflow-y-auto p-0">
          {sale && collectible ? (
            <div className="min-h-40 max-h-[min(20rem,45dvh)] shrink-0 space-y-3 overflow-y-auto p-4">
              <div>
                <p className="text-sm font-semibold text-ink">
                  {sale.customerName}
                </p>
                <p className="mt-0.5 font-mono text-xs text-ink-muted">
                  {sale.invoiceNumber}
                </p>
              </div>

              <dl className="space-y-1.5 text-xs text-ink-body">
                <div className="flex justify-between gap-3">
                  <dt>Invoice total</dt>
                  <dd className="tabular-nums text-ink-strong">
                    {formatCurrency(sale.totalAmount)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Paid to date</dt>
                  <dd className="tabular-nums text-ink-strong">
                    {formatCurrency(sale.amountPaid)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Collection status</dt>
                  <dd
                    className={cn(
                      "font-medium",
                      statusTextClasses(sale.collectionState),
                    )}
                  >
                    {formatCollectionState(sale.collectionState)}
                  </dd>
                </div>
                {dueDateLabel ? (
                  <div className="flex justify-between gap-3">
                    <dt>Balance due</dt>
                    <dd className="tabular-nums text-ink-strong">
                      {dueDateLabel}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {sale.collectionState === "OVERDUE" ? (
                <p className="text-xs text-ink-muted">
                  Overdue is informational only. You can still record a payment.
                </p>
              ) : null}

              {sale.payments.length > 0 ? (
                <div className="space-y-1.5 border-t border-line-subtle pt-3">
                  <p className="text-xs font-medium text-ink-label">
                    Payments recorded
                  </p>
                  <ul className="space-y-1">
                    {sale.payments.map((payment) => (
                      <li
                        key={payment.id}
                        className="flex items-center justify-between gap-3 text-xs text-ink-body"
                      >
                        <span className="min-w-0 truncate">
                          {formatSalePaymentMethod(payment.paymentMethod)}
                          <span className="text-ink-faint">
                            {" "}
                            · {payment.paymentNumber}
                          </span>
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatCurrency(payment.amountApplied)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="m-4 shrink-0 rounded-xl border border-dashed border-line bg-surface-subtle/70 px-4 py-6 text-center">
              <p className="text-sm font-semibold text-ink">
                {saleId && isLoadingSale
                  ? "Loading invoice"
                  : "No invoice selected"}
              </p>
              <p className="mt-1 text-sm text-ink-muted">{emptyDescription}</p>
            </div>
          )}

          {pendingPayment ? <div className="space-y-3 p-4">
            <p role="alert" className="text-sm text-ink-body">A {formatCurrency(pendingPayment.summary.amount)} payment for {pendingPayment.summary.customerName} may already have saved. Recover its result before recording another payment.</p>
            <Button variant="brand" className="w-full" disabled={isProcessing || Boolean(recoveryStorageError)} onClick={() => void handleCollectPayment()}>{isProcessing ? "Recovering payment..." : "Recover payment"}</Button>
          </div> : null}
          {recoveryStorageError ? <p role="alert" className="p-4 text-xs text-danger">{recoveryStorageError}</p> : null}
          {sale && collectible && !pendingPayment ? (
            <div className="shrink-0 space-y-3 border-t border-line-subtle bg-surface-subtle/40 p-3">
              <fieldset disabled={controlsLocked} className="min-w-0 space-y-3">
              <div className="space-y-1.5">
                <p className="text-xs text-ink-label">Payment option</p>
                <SegmentedControl
                  aria-label="Balance payment option"
                  className="w-full [&>button]:flex-1"
                  value={paymentOption}
                  disabled={controlsLocked}
                  options={[{ value: "FULL", label: "Pay remaining balance" }, { value: "PARTIAL", label: "Partial payment" }]}
                  onValueChange={(value) => { setPaymentOption(value); setAmountPaid(""); }}
                />
                <p className="text-xs text-ink-muted">
                  {paymentOption === "PARTIAL" ? "Collect part of the balance now and record further installments later." : "Collect the entire remaining balance."}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="installmentMethod" className="text-xs text-ink-label">
                  Payment method
                </Label>
                <Select value={paymentMethod} onValueChange={setPaymentMethod} disabled={controlsLocked}>
                  <SelectTrigger
                    id="installmentMethod"
                    className="h-8 w-full border-control bg-surface"
                  >
                    <SelectValue placeholder="Select method" />
                  </SelectTrigger>
                  <SelectContent>
                    {acceptedPaymentMethods.map((method) => <SelectItem key={method} value={method}>{formatSalePaymentMethod(method)}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              {paymentOption === "PARTIAL" || isCash ? <div className="space-y-1.5">
                <Label htmlFor="installmentAmount" className="text-xs text-ink-label">
                  {isCash ? "Cash received" : "Amount collected"}
                </Label>
                <NumberInput
                  id="installmentAmount"
                  numberLabel="payment amount"
                  min={paymentOption === "FULL" ? sale.remainingBalance : 0.01}
                  step="0.01"
                  placeholder="0.00"
                  className="h-8 border-control bg-surface"
                  value={amountPaid}
                  aria-invalid={Boolean(
                    paymentPreview?.exceedsBalance ||
                      paymentPreview?.invalidAmount ||
                      paymentPreview?.belowMinimum,
                  )}
                  aria-describedby={
                    paymentPreview?.exceedsBalance || paymentPreview?.belowMinimum
                      ? "installmentAmount-error"
                      : undefined
                  }
                  onValueChange={(value) =>
                    setAmountPaid(
                      value === ""
                        ? ""
                        : Number(value),
                    )
                  }
                />
                {paymentPreview?.belowMinimum ? <p id="installmentAmount-error" className="text-xs text-brand-text">Enter at least {formatCurrency(sale.remainingBalance)} to settle the balance.</p> : null}
                {paymentPreview?.exceedsBalance ? (
                  <p
                    id="installmentAmount-error"
                    className="text-xs text-brand-text"
                  >
                    GCash and bank transfer cannot exceed the remaining
                    balance.
                  </p>
                ) : null}
              </div> : null}

              <div className="space-y-1.5 border-t border-line pt-3 text-xs">
                <div className="flex justify-between text-ink-body">
                  <span>Amount applied</span>
                  <span className="tabular-nums">
                    {formatCurrency(paymentPreview?.amountApplied ?? 0)}
                  </span>
                </div>
                {isCash ? (
                  <div className="flex justify-between text-ink-body">
                    <span>Change due</span>
                    <span className="tabular-nums text-ink-strong">
                      {formatCurrency(paymentPreview?.changeDue ?? 0)}
                    </span>
                  </div>
                ) : null}
                <div className="flex justify-between text-ink-body">
                  <span>Balance after this payment</span>
                  <span className="tabular-nums">
                    {formatCurrency(
                      paymentPreview?.nextRemainingBalance ??
                        sale.remainingBalance,
                    )}
                  </span>
                </div>
                {(paymentPreview?.nextRemainingBalance ?? sale.remainingBalance) > 0 ? (dueDateLabel ? (
                  <p className="pt-1 text-ink-muted">
                    The due date stays {dueDateLabel}. It is not extended when a
                    later installment is recorded.
                  </p>
                ) : <p className="pt-1 text-ink-muted">This payment reduces the balance. No due date is recorded on this invoice.</p>) : (
                  <p className="pt-1 text-ink-muted">
                    This payment will settle the invoice.
                  </p>
                )}
              </div>

              {paymentMethod === "GCASH" || paymentMethod === "BANK_TRANSFER" ? (
                <p className="text-xs text-ink-muted">
                  {paymentOption === "FULL"
                    ? `Confirm receipt of ${formatCurrency(sale.remainingBalance)} before recording the payment.`
                    : typeof amountPaid === "number" && Number.isFinite(amountPaid) && amountPaid > 0
                      ? `Confirm receipt of ${formatCurrency(amountPaid)} before recording the payment.`
                      : "Confirm the payment was received before recording it."}
                </p>
              ) : null}
              {!paymentSettingsAvailable ? <p role="alert" className="text-xs text-danger">Payment settings are unavailable. Refresh before collecting a payment.</p> : null}
              <Button
                variant="brand" className="h-9 w-full shadow-sm"
                onClick={() => void handleCollectPayment()}
                disabled={
                  controlsLocked || !paymentSettingsAvailable ||
                  Boolean(
                    paymentPreview &&
                      (paymentPreview.missingAmount ||
                        paymentPreview.invalidAmount ||
                        paymentPreview.exceedsBalance ||
                        paymentPreview.belowMinimum),
                  )
                }
              >
                {isProcessing ? "Recording payment..." : "Record payment"}
              </Button>
              </fieldset>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </aside>
  );
}
