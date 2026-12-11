"use client";
import { SaleItemDetails, SaleItemQuantity } from "./sale-item-order";
import { resolveSaleRoofSheets, formatBillingUnit } from "@/lib/roof-sheet-requirements";

import { Fragment, useId } from "react";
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
import { cartLineKey, formatCartItemName, type CompletedSale } from "@/lib/pos/cart";
import { formatCurrency, formatDateTime, formatDateShort } from "@/lib/formatters";
import { formatPanelRequirementBatch } from "@/lib/panel-requirements";
import { readSaleItemOrder } from "@/lib/sales/item-order";
import {
  formatSaleFulfillment,
  formatSalePaymentMethod,
  saleLineDisplayName,
} from "@/lib/sales/types";

export function SaleReceiptDialog({
  open,
  onOpenChange,
  sale,
  itemNames,
  title = "Transaction complete",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sale: CompletedSale | null;
  itemNames: Record<string, string>;
  title?: string;
}) {
  const printId = useId();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] max-w-md flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-center text-xl font-semibold">
            {title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Official receipt and summary of the POS transaction.
          </DialogDescription>
        </DialogHeader>

        <SaleReceiptPaper id={printId} sale={sale} itemNames={itemNames} />

        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <ReceiptDownloadButton elementId={printId} filename={`Sales-receipt-${sale?.invoiceNumber ?? "receipt"}.pdf`} disabled={!sale} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/** Shared printable receipt used for downloads and frozen-order regression checks. */
export function SaleReceiptPaper({ sale, itemNames, id }: {
  sale: CompletedSale | null;
  itemNames: Record<string, string>;
  id?: string;
}) {
  const document = resolveBusinessDocument(sale?.documentSnapshot);
  return (
        <div
          id={id}
          data-receipt-paper
          className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800"
        >
          <div className="border-b border-dashed border-slate-300 pb-4 text-center">
            <BusinessReceiptBranding document={document} />
            <p className="text-xs text-slate-500">Official sales receipt</p>
            {sale?.status === "VOIDED" ? (
              <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-red-700">
                Voided
              </p>
            ) : null}
            <p className="mt-1 text-xs">Inv #: {sale?.invoiceNumber}</p>
            <p className="text-xs">
              Date: {sale ? formatDateTime(sale.createdAt) : ""}
            </p>
          </div>

          <div className="space-y-2 border-b border-dashed border-slate-300 pb-4">
            <p>
              <strong>Customer:</strong> {sale?.customerName}
            </p>
            {sale?.customerPhone ? <p><strong>Phone:</strong> {sale.customerPhone}</p> : null}
            <p>
              <strong>Payment:</strong>{" "}
              {sale ? formatSalePaymentMethod(sale.paymentMethod) : ""}
            </p>
            <p>
              <strong>Fulfillment:</strong>{" "}
              {formatSaleFulfillment(sale?.fulfillment ?? "PICKUP")}
            </p>
            {sale?.quotationId || sale?.quotation ? (
              <p>
                <strong>Quotation:</strong>{" "}
                {sale.quotation?.clientName ?? sale.quotationId}
              </p>
            ) : null}
          </div>

          <table className="w-full table-fixed text-xs">
            <thead>
              <tr className="border-b border-slate-300 text-left">
                <th className="w-[45%] pb-1">Item</th>
                <th className="w-[30%] pb-1 text-center">Qty</th>
                <th className="w-[25%] pb-1 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sale?.items.map((item, idx) => {
                const mappedName =
                  itemNames[cartLineKey(item.materialId, item.selectedColor)];
                const materialName =
                  (item.nameSnapshot ? saleLineDisplayName(item) : mappedName) ||
                  saleLineDisplayName(item) ||
                  formatCartItemName("Purchased Item", item.selectedColor);
                const panels = readSaleItemOrder(item).panelRequirementSnapshot;
                return (
                  <Fragment key={idx}>
                    <tr>
                      <td className="max-w-40 whitespace-normal break-words py-2 align-top [&_p]:text-slate-800">
                        {materialName}
                        {item.fulfillmentModeSnapshot === "MADE_TO_ORDER" ? <p className="text-xs">Supplier-order</p> : null}
                        <SaleItemDetails includePanelLengths={false} item={{ ...item, roofSheetRequirement: item.roofSheetRequirement ?? resolveSaleRoofSheets(item) }} />
                        <p className="mt-1 text-xs">{formatCurrency(item.priceSold ?? item.subtotal / item.quantity)} / {formatBillingUnit(item.unitTypeSnapshot)}</p>
                      </td>
                      <td className="break-words py-2 text-center align-top tabular-nums [&_p]:text-slate-800">
                        <SaleItemQuantity item={{ ...item, roofSheetRequirement: item.roofSheetRequirement ?? resolveSaleRoofSheets(item) }} />
                      </td>
                      <td className="break-words py-2 text-right align-top tabular-nums">
                        {formatCurrency(item.subtotal)}
                      </td>
                    </tr>
                    {/* Each group keeps its frozen identity when the receipt crosses a page. */}
                    {panels?.batches.map((batch) => (
                      <tr key={batch.sourceTakeoffId} data-receipt-panel-group="">
                        <td colSpan={3} className="whitespace-normal break-words py-2 align-top">
                          <p className="text-slate-500">{materialName}</p>
                          <p>{batch.sourceTakeoffLabel}: {formatPanelRequirementBatch(batch)}</p>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>

          <div data-receipt-totals className="space-y-1 pt-2 text-right">
            {sale?.fulfillment === "DELIVERY" ? (
              <p className="tabular-nums">
                Delivery fee: {formatCurrency(sale.deliveryFee ?? 0)}
              </p>
            ) : null}
            <p>
              Total:{" "}
              <strong className="tabular-nums">
                {sale ? formatCurrency(sale.totalAmount) : ""}
              </strong>
            </p>
            <p className="tabular-nums">
              Amount paid: {sale ? formatCurrency(sale.amountPaid) : ""}
            </p>
            <p className="tabular-nums">Remaining balance: {sale ? formatCurrency(sale.remainingBalance ?? Math.max(0, sale.totalAmount - sale.amountPaid)) : ""}</p>
            {sale?.paymentDueAt ? <p>Balance due: {formatDateShort(sale.paymentDueAt)}</p> : null}
            <p className="tabular-nums">
              Change: {sale ? formatCurrency(sale.changeDue) : ""}
            </p>
          </div>
          {document.receiptFooter ? <p data-receipt-footer className="whitespace-pre-wrap break-words border-t border-dashed border-slate-300 pt-4 text-center text-xs text-slate-500">{document.receiptFooter}</p> : null}
        </div>
  );
}
