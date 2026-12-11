import { describe, expect, it } from "vitest";
import { MAX_ROOF_SHEET_BATCHES } from "@/lib/roof-sheet-requirements";
import { aggregateSaleQuantities } from "./stock-quantities";
import { stockQuantitiesToRestore } from "./void-sale";
import { parseSaleCheckoutRequest, prepareDirectSale, type CheckoutMaterial } from "./checkout";

const spandrel: CheckoutMaterial = { id: "spandrel", name: "Plain panel", sku: "SP-040", category: "SPANDREL",
  unitType: "METER", pricePerMeter: 80, stockQuantity: 1000, fulfillmentMode: "STOCKED", availability: "AVAILABLE",
  allowedColors: ["White", "Blue"], canSellDirectly: true };
const deck: CheckoutMaterial = { ...spandrel, id: "deck", name: "Webdeck", category: "STEEL_DECKING",
  pricePerMeter: 550, allowedColors: [], fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0 };
const moulding: CheckoutMaterial = { ...spandrel, id: "moulding", name: "Moulding", unitType: "PIECE", stockQuantity: 100 };
const cut = (panelCount = 1, panelLengthM = 1) => ({ panelCount, panelLengthM });
const line = (panelCuts = [cut(515, 0.6)], selectedColor = "White") => ({ materialId: spandrel.id, selectedColor,
  expectedUnitType: "METER", expectedUnitPrice: 80, panelCuts });
function prepare(items: unknown[] = [line()], materials = [spandrel, deck, moulding], extras = {}) {
  const input = parseSaleCheckoutRequest({ paymentMethod: "GCASH", customerName: "Jamie", customerPhone: "09123456789", items, ...extras });
  if (input.mode !== "DIRECT") throw new Error("Expected direct input.");
  return prepareDirectSale({ ...input, materials });
}

describe("authoritative direct panel checkout", () => {
  it("bills known counts in meters and keeps manually ordered mouldings separate", () => {
    const sale = prepare([line(), { materialId: moulding.id, selectedColor: "White", quantity: 65 },
      { materialId: deck.id, panelCuts: [cut(10, 6), cut(5, 4)] }]);
    expect(sale).toMatchObject({ quotationId: null, totalAmount: 73920 });
    expect(sale.items[0]).toMatchObject({ quantity: 309, priceSold: 80, subtotal: 24720,
      panelRequirementSnapshot: { kind: "SPANDREL", totalPanelCount: 515, totalLinearMeters: 309,
        batches: [{ sourceTakeoffId: "direct-panel-1", sourceTakeoffLabel: "Length group 1", panelCount: 515, panelLengthM: 0.6 }] } });
    expect(sale.items[1]).toMatchObject({ quantity: 65, subtotal: 5200, unitType: "PIECE" });
    expect(sale.items[1].panelRequirementSnapshot).toBeUndefined();
    expect(sale.items[2]).toMatchObject({ quantity: 80, subtotal: 44000,
      panelRequirementSnapshot: { kind: "DECKING", totalPanelCount: 15, batches: [
        { panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }] } });
    expect(sale.items.every((item) => item.commercialSourceSnapshot === undefined)).toBe(true);
    expect(prepare().items).toHaveLength(1);
  });

  it("merges canonical product/color groups before rounding once and retains other colors", () => {
    const panel = { ...spandrel, pricePerMeter: 80.25 };
    const sale = prepare([line([cut(1, 0.375)], " white "), line([cut(1, 0.375)], "WHITE"), line([cut(3, 0.125)], "Blue")]
      .map((item) => ({ ...item, expectedUnitPrice: 80.25 })), [panel]);
    expect(sale.items).toHaveLength(2);
    expect(sale.items[0]).toMatchObject({ selectedColor: "White", quantity: 0.75, subtotal: 60.19,
      panelRequirementSnapshot: { totalPanelCount: 2, batches: [{ sourceTakeoffId: "direct-panel-1" }, { sourceTakeoffId: "direct-panel-2" }] } });
    expect(sale.items[1]).toMatchObject({ selectedColor: "Blue", quantity: 0.375, subtotal: 30.09 });
  });

  it("uses locked catalog identity, permission, rate and units while excluding forged results", () => {
    const sale = prepare([{ ...line(), kind: "DECKING", totalLinearMeters: 1, priceSold: 1, subtotal: 1,
      panelRequirementSnapshot: { kind: "DECKING", totalPanelCount: 1 }, commercialSourceSnapshot: { source: "DECKING_TAKEOFF" } }]);
    expect(sale.items[0]).toMatchObject({ quantity: 309, priceSold: 80, subtotal: 24720, panelRequirementSnapshot: { kind: "SPANDREL" } });
    expect(() => prepare([line()], [{ ...spandrel, pricePerMeter: 81 }])).toThrow(/price.*changed/);
    expect(() => prepare([line()], [{ ...spandrel, unitType: "PIECE" }])).toThrow(/unit.*changed/);
    expect(() => prepare([line()], [{ ...spandrel, canSellDirectly: false }])).toThrow(/cannot be sold/);
    expect(() => prepare([line()], [{ ...spandrel, availability: "UNAVAILABLE" }])).toThrow(/unavailable/);
    expect(() => prepare([line([], "Red")])).toThrow();
    expect(() => prepare([{ materialId: deck.id, selectedColor: "White", panelCuts: [cut()] }])).toThrow(/color selection/);
    expect(() => prepare([line()], [])).toThrow(/not found/);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("requires counts/lengths for new %s scalar attempts", (category) => {
    expect(() => prepare([{ materialId: spandrel.id, selectedColor: "White", quantity: 309 }], [{ ...spandrel, category }]))
      .toThrow(/panel counts and lengths/);
    expect(() => prepare([{ ...line(), panelCuts: undefined, roofingCuts: [{ sheetCount: 1, length: 1, lengthUnit: "METER" }] }], [{ ...spandrel, category }]))
      .toThrow(/panel counts and lengths/);
  });

  it.each(["ROOFING", "ACCESSORIES", "HARDWARE"])("rejects panel cuts on incompatible %s products", (category) => {
    expect(() => prepare([line()], [{ ...spandrel, category }])).toThrow(/does not support panel cuts/);
  });

  it.each([
    { quantity: 1 }, { roofingCuts: [{ sheetCount: 1, length: 1, lengthUnit: "METER" }] },
    { panelCuts: [] }, { panelCuts: [cut(1.5)] }, { panelCuts: [cut(1, 0.1401)] },
    { panelCuts: [{ ...cut(), totalLinearMeters: 1 }] },
  ])("rejects mixed, tampered or invalid panel inputs before preparing a sale: %j", (invalid) => {
    expect(() => prepare([{ ...line(), ...invalid }])).toThrow();
  });

  it("enforces final merged groups and basket-wide count, meter and combined cut budgets", () => {
    expect(() => prepare([line(Array.from({ length: 32 }, () => cut())), line([cut()])])).toThrow(/32/);
    expect(() => prepare([line([cut(10000, 100)]), line([cut()], "Blue")], [{ ...spandrel, stockQuantity: 2000000 }])).toThrow(/1000000/);
    expect(() => prepare([line(Array.from({ length: 32 }, () => cut(100000, 0.001))), line([cut()], "Blue")])).toThrow(/3200000/);
    const roof = { ...deck, id: "roof", category: "ROOFING" };
    expect(() => prepare([line([cut()]), { materialId: roof.id, roofingCuts: Array.from({ length: MAX_ROOF_SHEET_BATCHES },
      () => ({ sheetCount: 1, length: 1, lengthUnit: "METER" })) }], [spandrel, roof])).toThrow(/combined/);
  });

  it("checks and deducts exact aggregated millimeters across colors and restores the same quantity", () => {
    const sale = prepare([line([cut(1, 0.1)]), line([cut(1, 0.2)], "Blue")], [{ ...spandrel, stockQuantity: 0.3 }]);
    const saved = sale.items.map((item) => ({ ...item, unitTypeSnapshot: item.unitType }));
    expect(aggregateSaleQuantities(saved)).toEqual([{ materialId: spandrel.id, quantity: 0.3 }]);
    expect(stockQuantitiesToRestore(saved.map((item) => ({ ...item, fulfillmentMode: item.fulfillmentModeSnapshot }))))
      .toEqual([{ materialId: spandrel.id, quantity: 0.3 }]);
    expect(() => prepare([line([cut(1, 0.1)]), line([cut(1, 0.2)], "Blue")], [{ ...spandrel, stockQuantity: 0.299 }])).toThrow(/Stock shortfall/);
    expect(aggregateSaleQuantities(saved.map((item) => ({ ...item, panelRequirementSnapshot: null }))))
      .toEqual([{ materialId: spandrel.id, quantity: 0.1 + 0.2 }]);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("accepts a remaining %s panel order despite stored floating-point residue", (category) => {
    const product = { ...spandrel, category, stockQuantity: 0.3 - 0.1 };
    expect(prepare([line([cut(1, 0.2)])], [product]).items[0].quantity).toBe(0.2);
    for (const stockQuantity of [0.199, 0.1995, 0.1999999]) {
      expect(() => prepare([line([cut(1, 0.2)])], [{ ...product, stockQuantity }])).toThrow(/Stock shortfall/);
    }
  });

  it("keeps the exact legacy parsed shape used by committed scalar and roofing fingerprints", () => {
    const legacy = { paymentMethod: "GCASH", items: [{ materialId: "spandrel", quantity: 309, expectedUnitType: "METER" }] };
    expect(JSON.stringify(parseSaleCheckoutRequest(legacy))).toBe('{"mode":"DIRECT","customerName":"Walk-in Customer","customerPhone":null,"paymentOption":"FULL","idempotencyKey":null,"paymentMethod":"GCASH","fulfillment":"PICKUP","deliveryFee":0,"items":[{"materialId":"spandrel","expectedUnitType":"METER","quantity":309,"selectedColor":null}]}');
    const roof = parseSaleCheckoutRequest({ paymentMethod: "GCASH", items: [{ materialId: "roof", roofingCuts: [{ sheetCount: 1, length: 12, lengthUnit: "FOOT" }] }] });
    expect(JSON.stringify(roof)).toBe('{"mode":"DIRECT","customerName":"Walk-in Customer","customerPhone":null,"paymentOption":"FULL","idempotencyKey":null,"paymentMethod":"GCASH","fulfillment":"PICKUP","deliveryFee":0,"items":[{"materialId":"roof","roofingCuts":[{"sheetCount":1,"length":12,"lengthUnit":"FOOT"}],"selectedColor":null}]}');
  });
});
