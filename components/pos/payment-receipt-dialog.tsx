"use client";

import { useId } from "react";
import { BusinessReceiptBranding } from "@/components/business-receipt-branding";
import { resolveBusinessDocument } from "@/lib/business-settings/types";
import { ReceiptDownloadButton } from "@/components/pos/receipt-download-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PaymentReceipt } from "@/lib/pos/cart";
import { formatCurrency, formatDateShort, formatDateTime } from "@/lib/formatters";
import { formatCollectionState } from "@/lib/sales/payment";
import { formatSalePaymentMethod } from "@/lib/sales/types";

export function PaymentReceiptDialog({
  open,
  onOpenChange,
  receipt,
  title = "Payment recorded",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  receipt: PaymentReceipt | null;
  title?: string;
}) {
  const printId = useId();
  const document = resolveBusinessDocument(receipt?.documentSnapshot);
  const isCash = receipt?.paymentMethod === "CASH";
  const dueDateLabel =
    receipt && receipt.remainingBalance > 0 && receipt.paymentDueAt
      ? formatDateShort(receipt.paymentDueAt)
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-center text-xl font-semibold">
            {title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Receipt for the payment collected on this invoice.
          </DialogDescription>
        </DialogHeader>

        <div
          id={printId}
          data-receipt-paper
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800"
        >
          <div className="border-b border-dashed border-slate-300 pb-4 text-center">
            <BusinessReceiptBranding document={document} />
            <p className="text-xs text-slate-500">Payment receipt</p>
            <p className="mt-1 text-xs">Inv #: {receipt?.invoiceNumber}</p>
            <p className="text-xs">
              Payment #: {receipt?.paymentNumber || "—"}
            </p>
            <p className="text-xs">
              Date: {receipt ? formatDateTime(receipt.paidAt) : ""}
            </p>
          </div>

          <div className="space-y-2 border-b border-dashed border-slate-300 pb-4">
            <p>
              <strong>Customer:</strong> {receipt?.customerName}
            </p>
            <p>
              <strong>Staff:</strong> {receipt?.staffName}
            </p>
            <p>
              <strong>Payment method:</strong>{" "}
              {receipt ? formatSalePaymentMethod(receipt.paymentMethod) : ""}
            </p>
            <p>
              <strong>Collection status:</strong>{" "}
              {receipt ? formatCollectionState(receipt.collectionState) : ""}
            </p>
          </div>

          <div className="space-y-1 text-right">
            <p className="tabular-nums">
              Amount applied:{" "}
              {receipt ? formatCurrency(receipt.amountApplied) : ""}
            </p>
            {isCash ? (
              <>
                <p className="tabular-nums">
                  Cash tendered:{" "}
                  {receipt ? formatCurrency(receipt.amountTendered) : ""}
                </p>
                <p className="tabular-nums">
                  Change: {receipt ? formatCurrency(receipt.changeDue) : ""}
                </p>
              </>
            ) : null}
            <p className="tabular-nums">
              Current invoice paid:{" "}
              {receipt ? formatCurrency(receipt.cumulativePaid) : ""}
            </p>
            <p>
              Current invoice balance:{" "}
              <strong className="tabular-nums">
                {receipt ? formatCurrency(receipt.remainingBalance) : ""}
              </strong>
            </p>
            {dueDateLabel ? <p>Balance due: {dueDateLabel}</p> : null}
            <p className="pt-2">
              Invoice total:{" "}
              <strong className="tabular-nums">
                {receipt ? formatCurrency(receipt.totalAmount) : ""}
              </strong>
            </p>
          </div>
          {document.receiptFooter ? <p data-receipt-footer className="whitespace-pre-wrap break-words border-t border-dashed border-slate-300 pt-4 text-center text-xs text-slate-500">{document.receiptFooter}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <ReceiptDownloadButton elementId={printId} filename={`Payment-receipt-${receipt?.paymentNumber || receipt?.invoiceNumber || "receipt"}.pdf`} disabled={!receipt} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
