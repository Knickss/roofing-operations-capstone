import "server-only";

import type { AuditActor } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import type { Material, Sale, SaleItem, SalePayment } from "@/lib/generated/prisma/client";
import { quotationItemsDigest } from "@/lib/quotations/audit";
import { SALE_PAYMENT_METHODS } from "./checkout";
import { calculateRemainingBalance } from "./payment-status";
import { parseRoofSheetSnapshot, roofSheetAuditPreview } from "@/lib/roof-sheet-requirements";
import { resolvePaymentTerms } from "@/lib/business-settings/rules";
import { itemMetadataAuditPreview } from "@/lib/estimator/item-audit";
import { boundAuditPreview } from "@/lib/audit/bounded-preview";

export type SaleStockEffect = AuditDetails<"SALE_CHECKED_OUT">["stockEffects"][number];
type AuditSale = Pick<Sale, "id" | "invoiceNumber" | "customerName" | "status" | "totalAmount" | "amountPaid" |
  "paymentDueAt" | "fulfillment" | "deliveryFee"> & Partial<Pick<Sale, "customerPhone" | "paymentTermsSnapshot">> & { items: readonly SaleItem[]; payments: readonly { id: string }[] };

// Historical catalog/customer labels may predate today's bounds. Store readable
// snapshots, never raw ORM relations or request bodies.
export function saleAuditLabel(value: string | null, maximum: number): string | null {
  const clean = value?.replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  return clean ? Array.from(clean).slice(0, maximum).join("") : null;
}

export function saleInvoiceSnapshot(sale: Pick<Sale, "id" | "invoiceNumber" | "customerName" | "totalAmount">) {
  return { id: sale.id, reference: sale.invoiceNumber, customerName: saleAuditLabel(sale.customerName, 200) ?? "Walk-in Customer", totalAmount: sale.totalAmount };
}

export function saleBalanceSnapshot(sale: Pick<Sale, "amountPaid" | "totalAmount">) {
  return { amountPaid: sale.amountPaid, remainingBalance: calculateRemainingBalance(sale.totalAmount, sale.amountPaid) };
}

export function saleSnapshot(sale: AuditSale): AuditDetails<"SALE_CHECKED_OUT">["sale"] {
  const lines = sale.items.map((item) => ({ materialId: item.materialId, name: item.nameSnapshot, sku: item.skuSnapshot,
    fulfillmentMode: item.fulfillmentModeSnapshot ?? null,
    roofSheetSnapshot: parseRoofSheetSnapshot(item.roofSheetSnapshot, item),
    panelRequirementSnapshot: item.panelRequirementSnapshot,
    commercialSourceSnapshot: item.commercialSourceSnapshot,
    unitType: item.unitTypeSnapshot, quantity: item.quantity, priceSold: item.priceSold, subtotal: item.subtotal, selectedColor: item.selectedColor }));
  return boundAuditPreview({ ...saleInvoiceSnapshot(sale), ...saleBalanceSnapshot(sale), status: sale.status,
    customerPhone: sale.customerPhone ?? null,
    ...(sale.paymentTermsSnapshot ? { paymentTerms: resolvePaymentTerms(sale.paymentTermsSnapshot) } : {}),
    fulfillment: sale.fulfillment, deliveryFee: sale.deliveryFee, paymentDueAt: sale.paymentDueAt?.toISOString() ?? null,
    paymentCount: sale.payments.length, itemCount: lines.length, itemsDigest: quotationItemsDigest(lines),
    itemsPreview: lines.slice(0, 3).map(({ roofSheetSnapshot, panelRequirementSnapshot, commercialSourceSnapshot, ...line }) => ({ ...line,
      ...roofSheetAuditPreview(roofSheetSnapshot), ...itemMetadataAuditPreview({ ...line, unitTypeSnapshot: line.unitType, panelRequirementSnapshot, commercialSourceSnapshot }),
      name: saleAuditLabel(line.name, 100) ?? "Not recorded",
      sku: saleAuditLabel(line.sku, 64), unitType: saleAuditLabel(line.unitType, 64) ?? "Not recorded", selectedColor: saleAuditLabel(line.selectedColor, 100) })) }, "itemsPreview");
}

export function salePaymentSnapshot(payment: Pick<SalePayment, "id" | "paymentNumber" | "sequence" | "paymentMethod" |
  "amountApplied" | "amountTendered" | "changeDue" | "paidAt">): AuditDetails<"SALE_CHECKED_OUT">["initialPayment"] {
  const method = SALE_PAYMENT_METHODS.find((value) => value === payment.paymentMethod);
  if (!method) throw new Error("Unsupported recorded payment method.");
  return { id: payment.id, reference: payment.paymentNumber, sequence: payment.sequence, method,
    amountApplied: payment.amountApplied, amountTendered: payment.amountTendered, changeDue: payment.changeDue, paidAt: payment.paidAt.toISOString() };
}

export function saleStockEffect(material: Material, quantity: number, newQuantity: number): SaleStockEffect {
  return { materialId: material.id, materialName: saleAuditLabel(material.name, 100) ?? "Not recorded", sku: saleAuditLabel(material.sku, 64),
    unitType: saleAuditLabel(material.unitType, 64) ?? "Not recorded", oldQuantity: material.stockQuantity,
    newQuantity, quantityDelta: newQuantity - material.stockQuantity, quantity };
}

export function saleAuditContext(actor: AuditActor, invoice: ReturnType<typeof saleInvoiceSnapshot>, eventKey: string) {
  return { actor, subject: null, target: { type: "SALE" as const, id: invoice.id, reference: invoice.reference, name: invoice.customerName },
    outcome: "SUCCESS" as const, source: "APP" as const, eventKey };
}
