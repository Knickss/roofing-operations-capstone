import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./estimator/calculate-estimate";
import { estimatorMaterial } from "./estimator/test-fixtures";
import { quotationToCartItems, buildSaleCheckoutPayload } from "./pos/cart";
import { prepareQuotationSale, type CheckoutMaterial } from "./sales/checkout";
import { serializeSaleDetail, type SaleDetailRecord } from "./sales/serialize";
import type { Quotation } from "./quotation-types";
import {
  parseRoofSheetSnapshot, resolveQuotationRoofSheets, resolveSaleRoofSheets, formatRoofSheetRequirement,
  roofSheetAuditPreview, MAX_ROOF_SHEET_BATCHES, type RoofSheetSnapshot, type RoofSheetLine,
} from "./roof-sheet-requirements";

const material = estimatorMaterial({ id: "roof-1", name: "Ribtype 0.4 mm", category: "ROOFING", unitType: "METER",
  unitPrice: 350, effectiveCoverage: 1, allowedColors: ["Red", "Blue"], ffdEligible: false });
const takeoff = (id = "front", widthM = 15, lengthM = 10, selectedColor = "Red", materialId = material.id) => ({
  id, label: id, materialId, widthM, lengthM, selectedColor, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" as const,
});
const estimate = () => calculateEstimate({ materials: [material], roofTakeoffs: [takeoff()] });
const roof = (): RoofSheetSnapshot => estimate().commercialLines[0].roofSheetSnapshot!;
const line = (): RoofSheetLine => ({ materialId: material.id, selectedColor: "Red", quantity: 150, unitTypeSnapshot: "METER", material });
const quote = (): Quotation => ({ id: "quote-1", clientName: "Customer", status: "Approved", effectiveAcceptanceId: "acceptance-fixture", totalAmount: 52500,
  roofLength: 10, roofWidth: 15, pitchDegrees: 0, gutterRun: 0, createdAt: "2026-10-04T00:00:00Z", updatedAt: "2026-10-04T00:00:00Z",
  calculationSnapshot: estimate().snapshot,
  items: [{ ...line(), id: "item-1", subtotal: 52500, unitPriceSnapshot: 350, roofSheetSnapshot: roof(),
    material: { ...material, allowedColors: [...material.allowedColors], pricePerMeter: 999, stockQuantity: 0, fulfillmentMode: "MADE_TO_ORDER" } }],
});

describe("roof sheet requirements", () => {
  it("preserves the 15 sheets × 10 m / 150 billing meters / ₱350 / ₱52,500 example", () => {
    const result = estimate();
    expect(result.snapshot.snapshotVersion).toBe("1.5.0");
    expect(result.snapshot.algorithm.version).toBe("1.0.0");
    expect(result.commercialLines[0]).toMatchObject({ quantity: 150, unitPrice: 350, subtotal: 52500,
      roofSheetSnapshot: { totalSheetCount: 15, totalLinearMeters: 150 } });
    const resolved = resolveQuotationRoofSheets({ ...line(), roofSheetSnapshot: roof() });
    expect(formatRoofSheetRequirement(resolved!, 150)).toMatchObject({ physicalQuantityText: "15 sheets",
      lengthText: "15 × 10 m", billingQuantityText: "150 linear meters billed" });
  });

  it("keeps every batch in order without mixing products or normalized colors", () => {
    const other = { ...material, id: "roof-2" };
    const result = calculateEstimate({ materials: [material, other], roofTakeoffs: [
      takeoff("front", 12, 6), takeoff("rear", 8, 4, " red "), takeoff("blue", 2, 10, "Blue"),
      takeoff("other", 3, 7, "Red", other.id),
    ] });
    expect(result.commercialLines).toHaveLength(3);
    const first = result.commercialLines[0];
    expect(first.quantity).toBe(104);
    expect(first.roofSheetSnapshot).toMatchObject({ totalSheetCount: 20, batches: [
      { sourceRoofId: "front", sheetCount: 12, sheetLengthM: 6, totalLinearMeters: 72 },
      { sourceRoofId: "rear", sheetCount: 8, sheetLengthM: 4, totalLinearMeters: 32 },
    ] });
    expect(parseRoofSheetSnapshot(first.roofSheetSnapshot, { ...line(), quantity: 104 })).not.toBeNull();
    expect(result.commercialLines[1].roofSheetSnapshot?.totalSheetCount).toBe(2);
    expect(result.commercialLines[2].roofSheetSnapshot?.totalSheetCount).toBe(3);
  });

  it("retains pitch-derived billing precision and does not reapply pitch to slope inputs", () => {
    const result = calculateEstimate({ materials: [material], roofTakeoffs: [{ ...takeoff("pitch", 14, 6), pitchDegrees: 30, lengthMode: "HORIZONTAL_RUN" }] });
    const item = result.commercialLines[0];
    expect(item.quantity).toBe(96.995);
    expect(item.roofSheetSnapshot?.batches[0].sheetLengthM).toBe(6.928);
    const requirement = resolveQuotationRoofSheets({ ...line(), quantity: item.quantity, roofSheetSnapshot: item.roofSheetSnapshot });
    expect(formatRoofSheetRequirement(requirement!, item.quantity)).toMatchObject({ billingQuantityText: "96.995 linear meters billed",
      roundingText: expect.stringContaining("three decimals") });
    expect(calculateEstimate({ materials: [material], roofTakeoffs: [{ ...takeoff(), pitchDegrees: 30 }] }).commercialLines[0].quantity).toBe(150);
  });

  it.each([
    { version: 2 }, { totalSheetCount: 14 }, { totalSheetCount: Number.MAX_SAFE_INTEGER + 1 },
    { totalLinearMeters: 151 }, { materialId: "another" }, { selectedColor: "Blue" },
    { batches: [] }, { batches: Array(MAX_ROOF_SHEET_BATCHES + 1).fill(roof().batches[0]) },
    { batches: [{ ...roof().batches[0], sheetCount: 1.5 }] },
    { batches: [{ ...roof().batches[0], sheetLengthM: 9 }] },
    { batches: [{ ...roof().batches[0], totalLinearMeters: Infinity }] },
    { batches: [{ ...roof().batches[0], sourceRoofLabel: "x".repeat(201) }] },
    { batches: [{ ...roof().batches[0], sourceRoofLabel: "bad\nlabel" }] },
  ])("rejects unsupported, conflicting or unbounded JSON: %j", (change) => {
    expect(parseRoofSheetSnapshot({ ...roof(), ...change }, line())).toBeNull();
  });

  it.each(["1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.5.0"])("reads compatible saved %s results without rewriting them", (snapshotVersion) => {
    const result = estimate().snapshot;
    const calculation = snapshotVersion === "1.0.0" ? { snapshotVersion, roofResult: result.roofResults[0] } : { ...result, snapshotVersion };
    const before = JSON.stringify(calculation);
    expect(resolveQuotationRoofSheets(line(), calculation)).toMatchObject({ evidence: "SAVED_CALCULATION", snapshot: roof() });
    expect(JSON.stringify(calculation)).toBe(before);
    expect(resolveQuotationRoofSheets({ ...line(), quantity: 149 }, calculation)).toEqual({ evidence: "MISSING", snapshot: null });
  });

  it("prefers valid item metadata and never invents missing or piece-priced requirements", () => {
    expect(resolveQuotationRoofSheets({ ...line(), roofSheetSnapshot: roof() }, { invalid: true })?.evidence).toBe("ITEM_SNAPSHOT");
    expect(resolveQuotationRoofSheets(line())).toEqual({ snapshot: null, evidence: "MISSING" });
    expect(resolveQuotationRoofSheets({ ...line(), unitTypeSnapshot: "PIECE", roofSheetSnapshot: roof() }, estimate().snapshot)).toBeNull();
    expect(resolveQuotationRoofSheets({ ...line(), material: { category: "HARDWARE" } })).toBeNull();
    expect(resolveQuotationRoofSheets(line(), { ...estimate().snapshot, snapshotVersion: "future" })).toEqual({ snapshot: null, evidence: "MISSING" });
  });

  it("does not allocate one calculation to duplicate legacy commercial lines", () => {
    const siblings = [line(), line()];
    expect(resolveQuotationRoofSheets(line(), estimate().snapshot, siblings)).toEqual({ snapshot: null, evidence: "MISSING" });
    expect(resolveQuotationRoofSheets({ ...line(), roofSheetSnapshot: roof() }, estimate().snapshot, siblings)?.evidence).toBe("ITEM_SNAPSHOT");
  });

  it("identifies missing roofing from the saved catalog after the current catalog changes", () => {
    expect(resolveQuotationRoofSheets({ ...line(), material: { category: "HARDWARE" } }, {
      ...estimate().snapshot, roofResults: [],
    })).toEqual({ snapshot: null, evidence: "MISSING" });
  });

  it("requires sale/quotation identity, unit and meter agreement and labels the legacy source", () => {
    const saved = quote();
    const requirement = resolveSaleRoofSheets(line(), saved);
    expect(requirement).toMatchObject({ evidence: "SAVED_QUOTATION", snapshot: roof() });
    expect(formatRoofSheetRequirement(requirement!, 150).evidenceText).toContain("saved quotation");
    expect(resolveSaleRoofSheets({ ...line(), quantity: 149 }, saved)?.snapshot).toBeNull();
    expect(resolveSaleRoofSheets({ ...line(), selectedColor: "Blue" }, saved)?.snapshot).toBeNull();
    expect(resolveSaleRoofSheets({ ...line(), unitTypeSnapshot: "PIECE" }, saved)).toBeNull();
    expect(resolveSaleRoofSheets(line(), { ...saved, items: [...saved.items, ...saved.items] })?.snapshot).toBeNull();
  });

  it("keeps meter billing through cart, trusted preparation, sale serialization and replay DTOs", () => {
    const saved = quote();
    const cart = quotationToCartItems(saved);
    expect(cart[0]).toMatchObject({ quantity: 150, customPrice: 350, roofSheetRequirement: { snapshot: roof() } });
    expect(buildSaleCheckoutPayload({ quotationCheckoutActive: true, quotationId: saved.id, paymentMethod: "CASH",
      amountPaid: 15000, fulfillment: "PICKUP", deliveryFee: 0, customerName: saved.clientName, cart })).not.toHaveProperty("items");
    const checkoutMaterial: CheckoutMaterial = { ...saved.items[0].material, sku: "RIB", category: "ROOFING", unitType: "METER",
      fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0, availability: "AVAILABLE", allowedColors: ["Red"] };
    const prepared = prepareQuotationSale({ clientName: saved.clientName, quotationId: saved.id, status: saved.status, effectiveAcceptanceId: "acceptance-fixture",
      quotedTotalAmount: saved.totalAmount,
      customerPhone: "09123456789",
      paymentMethod: "CASH", amountPaid: 15000, lines: [{ ...saved.items[0], unitPriceSnapshot: 350, material: checkoutMaterial }] });
    expect(prepared.items[0]).toMatchObject({ quantity: 150, priceSold: 350, subtotal: 52500, roofSheetSnapshot: roof() });
    expect(prepared.totalAmount).toBe(52500);
    const record: SaleDetailRecord = { id: "sale-1", invoiceNumber: "INV-1", createdAt: new Date(), customerName: saved.clientName,
      paymentMethod: "CASH", totalAmount: 52500, amountPaid: 15000, changeDue: 0, fulfillment: "PICKUP", deliveryFee: 0,
      quotationId: saved.id, quotation: saved, status: "COMPLETED", createdBy: null, voidedBy: null, voidedAt: null, voidReason: null,
      items: [{ id: "sale-line", materialId: material.id, quantity: 150, priceSold: 350, subtotal: 52500, selectedColor: "Red",
        nameSnapshot: material.name, skuSnapshot: "RIB", unitTypeSnapshot: "METER", roofSheetSnapshot: prepared.items[0].roofSheetSnapshot }] };
    saved.items[0].material.pricePerMeter = 1000;
    expect(serializeSaleDetail(record).items[0]).toMatchObject({ quantity: 150, priceSold: 350, roofSheetSnapshot: roof(),
      roofSheetRequirement: { evidence: "ITEM_SNAPSHOT" } });
    expect(serializeSaleDetail({ ...record, status: "VOIDED" }).items[0].roofSheetSnapshot).toEqual(roof());
    expect(serializeSaleDetail({ ...record, items: [{ ...record.items[0], roofSheetSnapshot: null }] }).items[0].roofSheetRequirement?.evidence).toBe("SAVED_QUOTATION");
    const historicalSale = { ...record, quotationId: null, quotation: null,
      items: [{ ...record.items[0], roofSheetSnapshot: null, material: { category: "ROOFING" } }] };
    expect(serializeSaleDetail(historicalSale).items[0].roofSheetRequirement).toEqual({ snapshot: null, evidence: "MISSING" });
    expect(serializeSaleDetail({ ...historicalSale, items: [{ ...historicalSale.items[0], material: { category: "HARDWARE" } }] }).items[0].roofSheetRequirement).toBeNull();
  });

  it("bounds audit batch previews while retaining complete totals", () => {
    const result = calculateEstimate({ materials: [material], roofTakeoffs: Array.from({ length: 8 }, (_, i) => takeoff(`roof-${i}`, 1, i + 1)) });
    expect(roofSheetAuditPreview(result.commercialLines[0].roofSheetSnapshot).roofSheets).toMatchObject({
      totalSheetCount: 8, totalLinearMeters: 36, batchCount: 8, batchesPreview: expect.any(Array),
    });
    expect(roofSheetAuditPreview(result.commercialLines[0].roofSheetSnapshot).roofSheets?.batchesPreview).toHaveLength(3);
  });
});
