import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RoofSheetDetails, RoofSheetQuantity } from "@/components/roof-sheet-requirement";
import { canSellMaterialDirectly, defaultCanSellDirectly } from "@/lib/catalog/constants";
import { parseCanSellDirectly } from "@/lib/catalog/material-input";
import { parseRoofSheetSnapshot, roofingCutsSnapshot, formatRoofSheetRequirement, MAX_ROOF_SHEET_BATCHES } from "@/lib/roof-sheet-requirements";
import { buildSaleCheckoutPayload, previewQuotationInitialPayment, upsertRoofingCartLine, cartLineKey } from "@/lib/pos/cart";
import { parseSaleCheckoutRequest, prepareDirectSale, type CheckoutMaterial } from "./checkout";
import { roundMoney } from "./money";
import type { RoofingCut } from "@/lib/roof-sheet-requirements";

const roof: CheckoutMaterial = { id: "roof", name: "Ribtype 0.4 mm", sku: null, category: "ROOFING", unitType: "METER",
  pricePerMeter: 350, stockQuantity: 0, fulfillmentMode: "MADE_TO_ORDER", availability: "AVAILABLE", canSellDirectly: true, allowedColors: ["Red", "Blue"] };
const cuts = [{ sheetCount: 10, length: 4.5, lengthUnit: "METER" as const }, { sheetCount: 6, length: 3, lengthUnit: "METER" as const }];
const options = { customerName: "Jamie", customerPhone: "09171234567", paymentMethod: "CASH" as const, amountPaid: 5512.5,
  paymentOption: "DEPOSIT" as const, materials: [roof], items: [{ materialId: "roof", selectedColor: "Red", roofingCuts: cuts }], now: new Date("2026-10-04T00:00:00Z") };

describe("direct roofing and deposits", () => {
  it.each([
    { cuts: [{ sheetCount: 1, length: 12.125, lengthUnit: "FOOT" }], price: 350, expected: 1293.5 },
    { cuts: [{ sheetCount: 1, length: 3.375, lengthUnit: "FOOT" }], price: 350, expected: 360.05 },
    { cuts: [{ sheetCount: 10, length: 4.35, lengthUnit: "METER" }], price: 399.99, expected: 17399.57 },
  ] satisfies { cuts: RoofingCut[]; price: number; expected: number }[])("keeps basket and checkout half-cent rounding consistent: $expected", ({ cuts, price, expected }) => {
    const material = { ...roof, pricePerMeter: price };
    const cart = upsertRoofingCartLine([], material, cuts, "Red");
    const payload = buildSaleCheckoutPayload({ quotationCheckoutActive: false, quotationId: null,
      paymentMethod: "CASH", amountPaid: expected, paymentOption: "FULL", customerName: "Jamie",
      customerPhone: "09171234567", fulfillment: "PICKUP", deliveryFee: "", idempotencyKey: "rounding-test", cart });
    const request = parseSaleCheckoutRequest(payload);
    if (request.mode !== "DIRECT") throw new Error("Expected direct checkout.");
    const sale = prepareDirectSale({ ...request, materials: [material] });
    expect(roundMoney(cart[0].quantity * cart[0].customPrice)).toBe(expected);
    expect(sale.items[0].subtotal).toBe(expected);
    expect(sale.totalAmount).toBe(expected);
    expect(sale.changeDue).toBe(0);
  });

  it("records 16 sheets, 63 metres and current catalog pricing with the configured deposit and due date", () => {
    const sale = prepareDirectSale(options);
    expect(sale).toMatchObject({ totalAmount: 22050, amountPaid: 5512.5, quotationId: null, customerPhone: "09171234567" });
    expect(sale.totalAmount - sale.amountPaid).toBe(16537.5);
    expect(sale.paymentDueAt?.toISOString()).toBe("2026-11-03T00:00:00.000Z");
    expect(sale.items[0]).toMatchObject({ quantity: 63, subtotal: 22050, fulfillmentModeSnapshot: "MADE_TO_ORDER",
      roofSheetSnapshot: { totalSheetCount: 16, totalLinearMeters: 63, batches: [{ requestedLength: 4.5, sheetCount: 10 }, { requestedLength: 3, sheetCount: 6 }] } });
    const line = sale.items[0];
    expect(parseRoofSheetSnapshot(line.roofSheetSnapshot, { ...line, unitTypeSnapshot: "METER" })).toEqual(line.roofSheetSnapshot);
  });

  it("converts feet without rounding before billing and retains the requested specification", () => {
    const snapshot = roofingCutsSnapshot("roof", "Blue", [{ sheetCount: 10, length: 12, lengthUnit: "FOOT" }]);
    expect(snapshot.totalLinearMeters).toBeCloseTo(36.576, 10);
    expect(snapshot.batches[0]).toMatchObject({ requestedLength: 12, requestedLengthUnit: "FOOT" });
    expect(snapshot.batches[0].sheetLengthM).toBeCloseTo(3.6576, 10);
    const sale = prepareDirectSale({ ...options, amountPaid: 20000, items: [{ materialId: "roof", selectedColor: "Blue", roofingCuts: [{ sheetCount: 10, length: 12, lengthUnit: "FOOT" }] }] });
    expect(sale.totalAmount).toBe(12801.6);
    const requirement = { snapshot, evidence: "ITEM_SNAPSHOT" as const };
    const details = renderToStaticMarkup(createElement(RoofSheetDetails, { requirement, quantity: snapshot.totalLinearMeters }));
    expect(details).toContain("10 × 12 ft");
    const summary = renderToStaticMarkup(createElement(RoofSheetQuantity, { requirement, quantity: snapshot.totalLinearMeters }));
    expect(summary).toContain("10 sheets");
    expect(summary).toContain("36.576 linear meters billed");
    const smallCut = roofingCutsSnapshot("roof", "Red", [{ sheetCount: 1, length: 0.001, lengthUnit: "FOOT" }]);
    expect(formatRoofSheetRequirement({ snapshot: smallCut, evidence: "ITEM_SNAPSHOT" }, smallCut.totalLinearMeters).billingQuantityText).toBe("0.0003048 linear meters billed");
  });

  it("requires an explicit deposit with every method and calculates minimums against delivery too", () => {
    for (const paymentMethod of ["CASH", "GCASH", "BANK_TRANSFER"]) {
      expect(() => parseSaleCheckoutRequest({ paymentMethod, paymentOption: "DEPOSIT", items: [{ materialId: "x", quantity: 1 }] })).toThrow(/explicit/);
    }
    expect(() => prepareDirectSale({ ...options, fulfillment: "DELIVERY", deliveryFee: 1000 })).toThrow(/at least/);
    const sale = prepareDirectSale({ ...options, amountPaid: 9220, fulfillment: "DELIVERY", deliveryFee: 1000, paymentTerms: { initialPaymentPercent: 40, balanceDueDays: 14 } });
    expect(sale.amountPaid).toBe(9220);
    expect(sale.paymentDueAt?.toISOString()).toBe("2026-10-18T00:00:00.000Z");
    const preview = previewQuotationInitialPayment({ invoiceTotal: sale.totalAmount, paymentMethod: "GCASH", amountPaid: 9220, paymentTerms: sale.paymentTermsSnapshot });
    expect(preview.remainingBalance).toBe(13830);
    expect(() => prepareDirectSale({ ...options, paymentMethod: "GCASH", amountPaid: 23000 })).toThrow(/exceeds/);
    expect(prepareDirectSale({ ...options, amountPaid: 23000 }).changeDue).toBe(950);
  });

  it("requires customer contact for deposits and supplier orders while allowing paid walk-ins", () => {
    expect(() => prepareDirectSale({ ...options, customerName: "Walk-in Customer" })).toThrow(/customer name/);
    expect(() => prepareDirectSale({ ...options, customerPhone: "123" })).toThrow(/mobile/);
    expect(() => prepareDirectSale({ ...options, customerPhone: null, paymentOption: "FULL", amountPaid: 22050 })).toThrow(/mobile/);
    expect(prepareDirectSale({ ...options, customerName: "Walk-in Customer", customerPhone: null, paymentOption: "FULL", amountPaid: 22050,
      materials: [{ ...roof, stockQuantity: 100, fulfillmentMode: "STOCKED" }] }).amountPaid).toBe(22050);
  });

  it.each([
    [], [{ sheetCount: 1.1, length: 4, lengthUnit: "METER" }], [{ sheetCount: Number.MAX_SAFE_INTEGER + 1, length: 4, lengthUnit: "METER" }],
    [{ sheetCount: 1, length: -1, lengthUnit: "METER" }], [{ sheetCount: 1, length: 1.0001, lengthUnit: "METER" }],
    [{ sheetCount: 1, length: Infinity, lengthUnit: "METER" }], [{ sheetCount: 1, length: 4, lengthUnit: "YARD" }],
    [{ sheetCount: 1, length: 0.00000000001, lengthUnit: "METER" }],
    [{ sheetCount: 1, length: 1.00000000001, lengthUnit: "FOOT" }],
    Array.from({ length: MAX_ROOF_SHEET_BATCHES + 1 }, () => ({ sheetCount: 1, length: 1, lengthUnit: "METER" })),
  ].map((invalid) => [invalid]))("rejects malformed or unbounded cut lists", (invalid) => {
    expect(() => roofingCutsSnapshot("roof", null, invalid)).toThrow();
  });

  it("groups sheets by product/color and edits cut groups without losing other colors", () => {
    let cart = upsertRoofingCartLine([], roof, [cuts[0]], "Red");
    cart = upsertRoofingCartLine(cart, roof, [cuts[1]], "Red");
    cart = upsertRoofingCartLine(cart, roof, [cuts[1]], "Blue");
    expect(cart).toHaveLength(2);
    expect(cart[0].quantity).toBe(63);
    const editedCuts = [{ ...cuts[0], length: 5 }, cuts[1]];
    cart = upsertRoofingCartLine(cart, roof, editedCuts, "Red", cartLineKey(roof.id, "Red"));
    expect(cart.find((line) => line.selectedColor === "Red")).toMatchObject({ quantity: 68, roofingCuts: editedCuts });
    expect(cart.find((line) => line.selectedColor === "Blue")).toMatchObject({ quantity: 18, roofingCuts: [cuts[1]] });
    expect(() => upsertRoofingCartLine(cart, roof, Array.from({ length: MAX_ROOF_SHEET_BATCHES }, () => cuts[0]), "Red")).toThrow(/1000/);
    expect(cart.find((line) => line.selectedColor === "Red")?.quantity).toBe(68);
  });

  it("rejects inappropriate cuts, fractional pieces, invalid colors, archived and disabled products", () => {
    expect(() => prepareDirectSale({ ...options, materials: [{ ...roof, category: "ACCESSORIES", unitType: "PIECE" }] })).toThrow(/does not support/);
    expect(() => prepareDirectSale({ ...options, materials: [{ ...roof, category: "ACCESSORIES", unitType: "PIECE" }], items: [{ materialId: "roof", selectedColor: "Red", quantity: 1.5 }] })).toThrow(/safe integers/);
    expect(() => prepareDirectSale({ ...options, items: [{ ...options.items[0], selectedColor: "Yellow" }] })).toThrow(/Color/);
    expect(() => prepareDirectSale({ ...options, materials: [{ ...roof, canSellDirectly: false }] })).toThrow(/cannot be sold/);
    expect(() => prepareDirectSale({ ...options, materials: [{ ...roof, availability: "UNAVAILABLE" }] })).toThrow(/unavailable/);
  });

  it("submits cuts without a client billing quantity and preserves direct retry identity", () => {
    const snapshot = roofingCutsSnapshot("roof", "Red", cuts);
    const payload = buildSaleCheckoutPayload({ quotationCheckoutActive: false, quotationId: null, paymentMethod: "GCASH", amountPaid: 5512.5,
      paymentOption: "DEPOSIT", customerName: "Jamie", customerPhone: "09171234567", fulfillment: "PICKUP", deliveryFee: "", idempotencyKey: "stable-key",
      cart: [{ material: roof, selectedColor: "Red", roofingCuts: cuts, quantity: snapshot.totalLinearMeters, customPrice: 1 }] });
    expect(payload).toMatchObject({ idempotencyKey: "stable-key", paymentOption: "DEPOSIT", amountPaid: 5512.5 });
    if (!("items" in payload)) throw new Error("Expected direct checkout payload.");
    expect(payload.items[0]).toEqual({ materialId: "roof", expectedUnitType: "METER", expectedUnitPrice: 1, selectedColor: "Red", roofingCuts: cuts });
    expect(() => parseSaleCheckoutRequest({ ...payload, items: [{ ...payload.items[0], quantity: 1 }] })).toThrow(/billing quantity/);
  });

  it("defaults eligibility by supported catalog unit and honors manual overrides", () => {
    expect(defaultCanSellDirectly("ROOFING", "METER")).toBe(true);
    expect(defaultCanSellDirectly("ACCESSORIES", "PIECE")).toBe(true);
    expect(defaultCanSellDirectly("ACCESSORIES", "METER")).toBe(false);
    expect(defaultCanSellDirectly("HARDWARE", "BOX")).toBe(true);
    expect(canSellMaterialDirectly({ ...roof, canSellDirectly: false })).toBe(false);
    expect(parseCanSellDirectly(undefined, false)).toBe(false);
    expect(parseCanSellDirectly("true", false)).toBeNull();
  });
});
