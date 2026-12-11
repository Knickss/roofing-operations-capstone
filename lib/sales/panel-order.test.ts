import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaleItemDetails, SaleItemQuantity } from "@/components/pos/sale-item-order";
import { quotationPdfFixtures } from "@/lib/quotations/document.test-fixtures";
import { buildSaleCheckoutPayload, quotationToCartItems, getQuotationCheckoutBlocker, getCartLineSubtotal } from "@/lib/pos/cart";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { spandrelMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";
import type { Quotation } from "@/lib/quotation-types";
import { prepareQuotationSale, SaleCheckoutError } from "./checkout";
import { readSaleItemOrder } from "./item-order";
import { serializeSaleDetail, type SaleDetailRecord } from "./serialize";
import { saleSnapshot } from "./audit";
import type { SaleItem } from "@/lib/generated/prisma/client";
import { validateAuditValue } from "@/lib/audit/schema";
import { AUDIT_ACTIONS } from "@/lib/audit/registry";

vi.mock("server-only", () => ({}));
const fixtures = quotationPdfFixtures();

function quotedSale(name: keyof typeof fixtures) {
  const quote = fixtures[name];
  const lines = quote.items.map((item) => ({ ...item, unitPriceSnapshot: item.unitPriceSnapshot!,
    nameSnapshot: "Frozen name", skuSnapshot: "FROZEN-SKU",
    material: { ...item.material, unitType: item.unitTypeSnapshot!, sku: "CHANGED", name: "Changed current name",
      pricePerMeter: 999, category: "HARDWARE", availability: "AVAILABLE", fulfillmentMode: "MADE_TO_ORDER",
      stockQuantity: 0, allowedColors: [] } }));
  return { quote, lines, prepare: () => prepareQuotationSale({ clientName: quote.clientName, customerPhone: "09123456789",
    quotedTotalAmount: quote.totalAmount,
    quotationId: quote.id, status: "Approved", effectiveAcceptanceId: "acceptance-fixture", paymentMethod: "CASH", amountPaid: quote.totalAmount, lines }) };
}

function record(name: keyof typeof fixtures): SaleDetailRecord {
  const prepared = quotedSale(name).prepare();
  return { ...prepared, id: "sale", invoiceNumber: "INV-FROZEN", createdAt: new Date("2026-10-13T00:00:00Z"),
    paymentTermsSnapshot: { version: 1, ...prepared.paymentTermsSnapshot },
    quotation: null, status: "COMPLETED", createdBy: null, voidedAt: null, voidReason: null, voidedBy: null,
    items: prepared.items.map((item, index) => ({ ...item, id: `item-${index}`, nameSnapshot: item.name,
      skuSnapshot: item.sku, unitTypeSnapshot: item.unitType })), payments: [] };
}

describe("frozen sale panel order adapters", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(fixtures.owner.createdAt) });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([80.25, 80.23])("preserves independently rounded merged subtotals at a quoted rate of %s", (unitPrice) => {
    const material = spandrelMaterial({ unitPrice });
    const calculation = calculateEstimate({ materials: [material], spandrelTakeoffs: ["a", "b"].map((id) =>
      spandrelTakeoff({ id, widthM: 0.14, panelLengthM: 0.375 })) });
    const quote: Quotation = { ...fixtures.owner, status: "Approved", effectiveAcceptanceId: "acceptance-fixture", totalAmount: calculation.totals.totalAmount,
      calculationSnapshot: calculation.snapshot, items: calculation.commercialLines.map((line) => ({
        ...line, id: line.key, unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType,
        material: { ...fixtures.owner.items[0].material, id: material.id, pricePerMeter: 999, unitType: "METER",
          allowedColors: [], stockQuantity: 100, fulfillmentMode: "STOCKED" },
      })) };
    expect(quote.totalAmount).toBe(60.18);
    expect(getQuotationCheckoutBlocker(quote)).toBeNull();
    const cart = quotationToCartItems(quote);
    expect(cart[0]).toMatchObject({ quantity: 0.75, quotedSubtotal: 60.18 });
    expect(getCartLineSubtotal(cart[0])).toBe(60.18);
    for (const paymentMethod of ["CASH", "GCASH", "BANK_TRANSFER"] as const) {
      for (const deliveryFee of [0, 10]) {
        const sale = prepareQuotationSale({ clientName: quote.clientName, customerPhone: "09123456789",
          quotationId: quote.id, quotedTotalAmount: quote.totalAmount, status: quote.status, effectiveAcceptanceId: "acceptance-fixture",
          paymentOption: "FULL", paymentMethod, amountPaid: 60.18 + deliveryFee,
          fulfillment: deliveryFee ? "DELIVERY" : "PICKUP", deliveryFee,
          lines: quote.items.map((item) => ({ ...item, unitPriceSnapshot: item.unitPriceSnapshot!,
            material: { ...item.material, name: "Changed catalog name", sku: null, unitType: "METER",
              category: "SPANDREL", fulfillmentMode: "STOCKED", availability: "AVAILABLE", stockQuantity: 100, allowedColors: [] } })),
        });
        expect(sale).toMatchObject({ merchandiseTotal: 60.18, totalAmount: 60.18 + deliveryFee,
          amountApplied: 60.18 + deliveryFee, changeDue: 0 });
        expect(sale.items[0]).toMatchObject({ subtotal: 60.18, priceSold: unitPrice,
          panelRequirementSnapshot: { totalPanelCount: 2, totalLinearMeters: 0.75 } });
      }
    }
    const payload = buildSaleCheckoutPayload({ quotationCheckoutActive: true, quotationId: quote.id,
      paymentMethod: "CASH", amountPaid: 60.18, fulfillment: "PICKUP", deliveryFee: 0,
      customerName: quote.clientName, cart });
    expect(payload).not.toHaveProperty("items");
    expect(payload).not.toHaveProperty("quotedTotalAmount");
  });

  it.each(["owner", "decking", "mixed", "long", "legacy"] as const)("keeps %s order evidence and commercial values through checkout and serialization", (name) => {
    const { quote, lines, prepare } = quotedSale(name);
    const prepared = prepare();
    const sale = serializeSaleDetail(record(name));
    expect(prepared.totalAmount).toBe(quote.totalAmount);
    sale.items.forEach((item, index) => {
      expect(item.quantity).toBe(lines[index].quantity);
      expect(item.priceSold).toBe(lines[index].unitPriceSnapshot);
      expect(item.panelRequirementSnapshot).toEqual(lines[index].panelRequirementSnapshot ?? null);
      expect(item.commercialSourceSnapshot).toEqual(lines[index].commercialSourceSnapshot ?? null);
      expect(item.nameSnapshot).toBe("Frozen name");
      const html = renderToStaticMarkup(createElement("div", {}, createElement(SaleItemDetails, { item }), createElement(SaleItemQuantity, { item })));
      for (const batch of item.panelRequirementSnapshot?.batches ?? []) expect(html).toContain(batch.sourceTakeoffLabel);
      if (item.panelRequirementSnapshot) {
        expect(html).toContain(`${item.panelRequirementSnapshot.totalPanelCount} panels`);
        expect(html).toMatch(/linear meters? billed/);
      }
    });
  });

  it("keeps generated and manual mouldings as distinct basket rows with frozen names", () => {
    const quote = { ...fixtures.owner, status: "Approved", effectiveAcceptanceId: "acceptance-fixture", items: fixtures.owner.items.map((item) => ({ ...item,
      material: { ...item.material, unitType: item.unitTypeSnapshot } })) };
    expect(getQuotationCheckoutBlocker(quote)).toBeNull();
    const cart = quotationToCartItems(quote);
    expect(new Set(cart.map((line) => line.quotationItemId)).size).toBe(3);
    expect(cart.map((line) => line.commercialSourceSnapshot?.source)).toEqual(["SPANDREL_TAKEOFF", "SPANDREL_MOULDING", "MANUAL_ADD_ON"]);
    expect(cart.map((line) => line.quantity)).toEqual([309, 65, 2]);
    expect(cart[0].material.name).toBe("Plain spandrel 0.40 mm");
    const payload = buildSaleCheckoutPayload({ quotationCheckoutActive: true, quotationId: quote.id,
      paymentMethod: "CASH", amountPaid: quote.totalAmount, fulfillment: "PICKUP", deliveryFee: 0,
      customerName: quote.clientName, cart });
    expect(payload).not.toHaveProperty("items");
    expect(JSON.stringify(payload)).not.toContain("panelRequirementSnapshot");
  });

  it("does not reconstruct absent historical panel evidence from a quotation or changed catalog", () => {
    const saved = record("owner");
    const quotation = fixtures.owner;
    const detail = serializeSaleDetail({ ...saved, quotation: { id: quotation.id, clientName: quotation.clientName,
      calculationSnapshot: quotation.calculationSnapshot, items: quotation.items },
      items: saved.items.map((item) => ({ ...item, panelRequirementSnapshot: null, commercialSourceSnapshot: null,
        material: { category: "SPANDREL" } })) });
    expect(detail.items.every((item) => item.panelRequirementSnapshot === null && item.commercialSourceSnapshot === null)).toBe(true);
  });

  it.each(["count", "quantity", "source", "ids", "version", "missing"])("blocks conflicting %s evidence before conversion", (conflict) => {
    const { lines, prepare } = quotedSale("owner");
    const item = lines[0];
    if (conflict === "count") item.panelRequirementSnapshot = { ...item.panelRequirementSnapshot!, totalPanelCount: 1 };
    if (conflict === "quantity") item.quantity++;
    if (conflict === "source") item.commercialSourceSnapshot = { ...item.commercialSourceSnapshot!, source: "MANUAL_ADD_ON", sourceTakeoffIds: [] };
    if (conflict === "ids") item.commercialSourceSnapshot = { ...item.commercialSourceSnapshot!, sourceTakeoffIds: ["wrong"] };
    if (conflict === "version") item.panelRequirementSnapshot = { ...item.panelRequirementSnapshot!, version: 2 as 1 };
    if (conflict === "missing") item.panelRequirementSnapshot = null;
    expect(prepare).toThrow(SaleCheckoutError);
    const order = readSaleItemOrder(item);
    expect(order.panelRequirementSnapshot).toBeNull();
    expect(order.panelDetailsMissing).toBe(true);
    const html = renderToStaticMarkup(createElement(SaleItemDetails, { item: { ...item, ...order } }));
    expect(html).toContain("Panel details not recorded");
  });

  it("fingerprints every saved batch and source ID while bounding audit previews", () => {
    const saved = record("long");
    saved.items.sort((a, b) => Number(Boolean(b.panelRequirementSnapshot)) - Number(Boolean(a.panelRequirementSnapshot)));
    const auditSale = { ...saved, paymentDueAt: null, items: saved.items as SaleItem[] } as unknown as Parameters<typeof saleSnapshot>[0];
    const snapshot = saleSnapshot(auditSale);
    expect(snapshot.itemsPreview).toHaveLength(3);
    expect(snapshot.itemsPreview[0].panels?.batchCount).toBe(32);
    expect(snapshot.itemsPreview[0].panels?.batchesPreview).toHaveLength(3);
    const first = saved.items[0];
    const panels = readSaleItemOrder({ ...first, material: undefined }).panelRequirementSnapshot!;
    const changed = { ...auditSale, items: auditSale.items.map((item, index) => index === 0 ? { ...item,
      panelRequirementSnapshot: JSON.parse(JSON.stringify({ ...panels, batches: panels.batches.map((batch, i) => i === 31 ? { ...batch, sourceTakeoffLabel: "Last changed" } : batch) })) } : item) };
    expect(saleSnapshot(changed).itemsPreview).toEqual(snapshot.itemsPreview);
    expect(saleSnapshot(changed).itemsDigest).not.toBe(snapshot.itemsDigest);
    const changedSource = { ...auditSale, items: auditSale.items.map((item, index) => index === 1 ? { ...item,
      commercialSourceSnapshot: JSON.parse(JSON.stringify({ ...readSaleItemOrder({ ...first, material: undefined }).commercialSourceSnapshot!, sourceTakeoffIds: ["other"] })) } : item) };
    expect(saleSnapshot(changedSource).itemsDigest).not.toBe(snapshot.itemsDigest);
    const unicode = { ...auditSale, customerName: "🟣".repeat(100), items: auditSale.items.map((item) => ({ ...item,
      nameSnapshot: "🟣".repeat(100), skuSnapshot: "🟣".repeat(64) })) };
    const bounded = saleSnapshot(unicode);
    expect(Buffer.byteLength(JSON.stringify({ before: bounded, after: bounded }))).toBeLessThan(16000);
    expect(() => validateAuditValue(bounded, AUDIT_ACTIONS.SALE_VOIDED.details.properties.before)).not.toThrow();
    expect(bounded.itemCount).toBe(saved.items.length);
    expect(bounded.itemsDigest).toHaveLength(64);
    const legacy = saleSnapshot({ ...auditSale, items: auditSale.items.map((item) => ({ ...item, panelRequirementSnapshot: null, commercialSourceSnapshot: null })) });
    expect(legacy.itemsPreview[0]).not.toHaveProperty("panels");
    expect(legacy.itemsPreview[0]).not.toHaveProperty("commercialSource");
  });
});
