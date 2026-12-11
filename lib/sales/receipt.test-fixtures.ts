import { quotationPdfFixtures } from "@/lib/quotations/document.test-fixtures";
import { buildQuotationItemPreview } from "@/lib/quotation-preview";
import { readSaleItemOrder } from "./item-order";
import type { SaleDetail } from "./types";
import { parseSaleCheckoutRequest, prepareDirectSale, type CheckoutMaterial } from "./checkout";
import { serializeSaleDetail, type SaleDetailRecord } from "./serialize";
import { roundMoney } from "./money";

/** Saved in-memory sales for receipt/reprint checks; no live database or catalog. */
export function saleReceiptFixtures() {
  return Object.fromEntries(Object.entries(quotationPdfFixtures()).map(([name, quotation]) => {
    const sale: SaleDetail = {
      id: `sale-${name}`, invoiceNumber: `INV-${name.toUpperCase()}`, createdAt: quotation.createdAt,
      customerName: quotation.clientName, customerPhone: quotation.clientPhone,
      documentSnapshot: quotation.documentSnapshot, totalAmount: quotation.totalAmount,
      amountPaid: quotation.totalAmount, changeDue: 0, paymentMethod: "CASH", paymentDueAt: null,
      remainingBalance: 0, collectionState: "PAID", fulfillment: "PICKUP", deliveryFee: 0,
      quotationId: quotation.id, quotation: { id: quotation.id, clientName: quotation.clientName },
      status: "COMPLETED", createdBy: null, itemCount: quotation.items.length,
      voidedAt: null, voidedBy: null, voidReason: null, payments: [],
      items: quotation.items.map((item) => {
        const preview = buildQuotationItemPreview(item, quotation.calculationSnapshot, quotation.items);
        return { ...readSaleItemOrder(item), id: item.id, materialId: item.materialId,
          quantity: item.quantity, subtotal: item.subtotal, priceSold: preview.unitPrice,
          nameSnapshot: preview.materialName, skuSnapshot: preview.sku ?? null, unitTypeSnapshot: preview.unit,
          selectedColor: item.selectedColor ?? null, fulfillmentModeSnapshot: "MADE_TO_ORDER",
          roofSheetSnapshot: preview.roofRequirement?.snapshot ?? null, roofSheetRequirement: preview.roofRequirement };
      }),
    };
    return [name, sale];
  })) as Record<"owner" | "decking" | "mixed" | "long" | "legacy" | "missing", SaleDetail>;
}

/** Raw direct checkout -> frozen saved rows, with a deliberately changed catalog. */
export function directSaleReceiptRecords() {
  const panel: CheckoutMaterial = { id: "direct-spandrel", name: "Plain spandrel 0.40 mm", sku: "SPAN-040",
    category: "SPANDREL", unitType: "METER", pricePerMeter: 80, stockQuantity: 10000,
    fulfillmentMode: "STOCKED", availability: "AVAILABLE", allowedColors: ["White", "Blue"], canSellDirectly: true };
  const deck: CheckoutMaterial = { ...panel, id: "direct-deck", name: "Webdeck 1.0 mm", sku: "WEB-100",
    category: "STEEL_DECKING", pricePerMeter: 550, fulfillmentMode: "MADE_TO_ORDER", allowedColors: [] };
  const moulding: CheckoutMaterial = { ...panel, id: "direct-moulding", name: "Plain moulding 6-inch",
    sku: "MOULD-6", unitType: "PIECE", pricePerMeter: 100 };
  const roof: CheckoutMaterial = { ...panel, id: "direct-roof", name: "Ribtype roof", category: "ROOFING",
    pricePerMeter: 350, allowedColors: [] };
  const cut = (panelCount: number, panelLengthM: number) => ({ panelCount, panelLengthM });
  const make = (name: string, items: unknown[], rounded = false): SaleDetailRecord => {
    const input = parseSaleCheckoutRequest({ items, customerName: "Panel customer", customerPhone: "09123456789",
      paymentMethod: "GCASH", paymentOption: "FULL",
      ...(rounded ? {} : { fulfillment: "DELIVERY", deliveryFee: 100 }) });
    if (input.mode !== "DIRECT") throw new Error("Expected direct fixture.");
    const options = { ...input, materials: [{ ...panel, pricePerMeter: rounded ? 80.25 : 80 }, deck, moulding, roof],
      now: new Date("2026-10-13T00:00:00Z") };
    const full = prepareDirectSale(options);
    const saved = rounded ? full : prepareDirectSale({ ...options, paymentOption: "DEPOSIT", amountPaid: roundMoney(full.totalAmount / 2) });
    const actor = { userId: "staff", displayName: "Saved staff" };
    return { ...saved, id: `sale-direct-${name}`, invoiceNumber: `INV-DIRECT-${name.toUpperCase()}`,
      createdAt: saved.paidAt, quotation: null, status: "COMPLETED", createdBy: actor,
      paymentTermsSnapshot: { version: 1, ...saved.paymentTermsSnapshot },
      documentSnapshot: quotationPdfFixtures().owner.documentSnapshot,
      voidedAt: null, voidedBy: null, voidReason: null,
      items: saved.items.map((item, index) => ({ ...item, id: `direct-${name}-${index}`,
        nameSnapshot: item.name, skuSnapshot: item.sku, unitTypeSnapshot: item.unitType,
        material: { category: "HARDWARE" } })),
      payments: [{ id: `payment-${name}`, saleId: `sale-direct-${name}`, paymentNumber: `PAY-${name.toUpperCase()}`,
        sequence: 1, paymentMethod: saved.paymentMethod, amountApplied: saved.amountApplied,
        amountTendered: saved.amountTendered, changeDue: saved.changeDue, paidAt: saved.paidAt, recordedBy: actor }],
    };
  };
  const mixed = make("mixed", [
    { materialId: panel.id, selectedColor: "White", panelCuts: [cut(515, 0.6)] },
    { materialId: panel.id, selectedColor: "White", panelCuts: [cut(2, 0.375)] },
    { materialId: panel.id, selectedColor: "Blue", panelCuts: [cut(3, 0.125)] },
    { materialId: deck.id, panelCuts: [cut(10, 6), cut(5, 4)] },
    { materialId: moulding.id, selectedColor: "White", quantity: 65 },
    { materialId: roof.id, roofingCuts: [{ sheetCount: 2, length: 12, lengthUnit: "FOOT" }] },
  ]);
  const long = make("long", [
    { materialId: panel.id, selectedColor: "White", panelCuts: Array.from({ length: 32 }, (_, index) => cut(index + 1, (index + 1) / 8)) },
    { materialId: deck.id, panelCuts: Array.from({ length: 32 }, (_, index) => cut(index + 1, (index + 1) / 4)) },
    { materialId: moulding.id, selectedColor: "White", quantity: 65 },
  ]);
  const rounded = make("rounded", [
    { materialId: panel.id, selectedColor: "White", panelCuts: [cut(1, 0.375)] },
    { materialId: panel.id, selectedColor: "White", panelCuts: [cut(1, 0.375)] },
  ], true);
  const missing: SaleDetailRecord = { ...rounded, id: "sale-direct-missing", invoiceNumber: "INV-DIRECT-MISSING",
    items: rounded.items.map((item) => ({ ...item, panelRequirementSnapshot: { version: 2 } })) };
  const legacy: SaleDetailRecord = { ...rounded, id: "sale-direct-legacy", invoiceNumber: "INV-DIRECT-LEGACY",
    totalAmount: 24720, amountPaid: 24720, payments: [],
    items: rounded.items.map((item) => ({ ...item, quantity: 309, priceSold: 80, subtotal: 24720,
      panelRequirementSnapshot: null, commercialSourceSnapshot: null })) };
  return { mixed, long, rounded, missing, legacy };
}

export function directSaleReceiptFixtures() {
  const records = directSaleReceiptRecords();
  return Object.fromEntries(Object.entries(records).map(([name, record]) => [name,
    serializeSaleDetail(record, new Date("2026-10-13T00:00:00Z"))])) as Record<keyof typeof records, SaleDetail>;
}
