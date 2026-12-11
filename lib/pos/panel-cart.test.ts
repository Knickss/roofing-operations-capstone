import { describe, expect, it } from "vitest";
import { DIRECT_PANEL_LIMITS, type PanelCut } from "@/lib/direct-panel-requirements";
import { parseSaleCheckoutRequest, prepareDirectSale } from "@/lib/sales/checkout";
import { readSaleItemOrder } from "@/lib/sales/item-order";
import {
  buildSaleCheckoutPayload, cartLineKey, getCartLineSubtotal, getCartQuantityError,
  getCartStockError, upsertPanelCartLine, upsertRoofingCartLine, type CartItem, type POSMaterial,
} from "./cart";

const spandrel: POSMaterial = { id: "spandrel", name: "Plain spandrel", category: "SPANDREL", unitType: "METER",
  pricePerMeter: 80, canSellDirectly: true, availability: "AVAILABLE", fulfillmentMode: "STOCKED",
  stockQuantity: 1000, allowedColors: ["White", "Blue"] };
const decking: POSMaterial = { ...spandrel, id: "decking", name: "Webdeck", category: "STEEL_DECKING",
  pricePerMeter: 550, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0, allowedColors: [] };
const ownerCuts = [{ panelCount: 515, panelLengthM: 0.6 }];
const deckCuts = [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }];
const smallCut = [{ panelCount: 1, panelLengthM: 0.125 }];
const supplier = { ...spandrel, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0 };
const ordinary: CartItem = { material: { id: "moulding", name: "Moulding", category: "SPANDREL", unitType: "PIECE",
  pricePerMeter: 100, fulfillmentMode: "STOCKED", stockQuantity: 100 }, quantity: 65, customPrice: 100, selectedColor: null };
const payload = (cart: readonly CartItem[]) => buildSaleCheckoutPayload({ quotationCheckoutActive: false, quotationId: null,
  paymentMethod: "GCASH", amountPaid: "", fulfillment: "PICKUP", deliveryFee: "", customerName: "Jamie", cart });

describe("direct panel basket orders", () => {
  it.each([spandrel, { ...spandrel, id: "woodseries", name: "Woodseries spandrel", pricePerMeter: 105 }])(
    "keeps the known count, length and current rate for $name without adding mouldings", (product) => {
      const cart = upsertPanelCartLine([], product, ownerCuts, "White");
      expect(cart).toHaveLength(1);
      expect(cart[0]).toMatchObject({ quantity: 309, customPrice: product.pricePerMeter, panelCuts: ownerCuts,
        panelRequirementSnapshot: { kind: "SPANDREL", totalPanelCount: 515, totalLinearMeters: 309,
          batches: [{ panelCount: 515, panelLengthM: 0.6, sourceTakeoffLabel: "Length group 1" }] } });
      expect(getCartLineSubtotal(cart[0])).toBe(309 * product.pricePerMeter);
      expect(cart[0]).not.toHaveProperty("quotedSubtotal");
      expect(cart[0]).not.toHaveProperty("commercialSourceSnapshot");
    });

  it("preserves mixed decking lengths and a separately entered whole moulding quantity", () => {
    const cart = upsertPanelCartLine([ordinary], decking, deckCuts, null);
    expect(cart[0]).toBe(ordinary);
    expect(cart[1]).toMatchObject({ quantity: 80, panelCuts: deckCuts,
      panelRequirementSnapshot: { kind: "DECKING", totalPanelCount: 15, totalLinearMeters: 80 } });
    expect(getCartLineSubtotal(cart[1])).toBe(44000);
    expect(payload(cart)).toMatchObject({ items: [{ materialId: "moulding", quantity: 65 }, { materialId: "decking", panelCuts: deckCuts }] });
    expect(readSaleItemOrder({ ...cart[1], materialId: decking.id, unitTypeSnapshot: "METER" }))
      .toMatchObject({ panelRequirementSnapshot: cart[1].panelRequirementSnapshot, commercialSourceSnapshot: null, panelDetailsMissing: false });
  });

  it("merges canonical product/color entries by concatenating every group, including equal lengths", () => {
    const first = upsertPanelCartLine([], spandrel, smallCut, " white ");
    const second = upsertPanelCartLine(first, spandrel, smallCut, "WHITE");
    const cart = upsertPanelCartLine(second, spandrel, deckCuts, "Blue");
    expect(cart).toHaveLength(2);
    expect(cart[0]).toMatchObject({ selectedColor: "White", panelCuts: [...smallCut, ...smallCut], quantity: 0.25 });
    expect(cart[1]).toMatchObject({ selectedColor: "Blue", panelCuts: deckCuts, quantity: 80 });
    expect(first[0].panelCuts).toEqual(smallCut);
  });

  it("replaces the original cuts once when an unchanged color is edited", () => {
    const cart = upsertPanelCartLine([], spandrel, ownerCuts, "White");
    const edited = upsertPanelCartLine(cart, spandrel, deckCuts, "White", cartLineKey(spandrel.id, "White"));
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ panelCuts: deckCuts, quantity: 80,
      panelRequirementSnapshot: { totalPanelCount: 15, totalLinearMeters: 80 } });
    expect(cart[0].panelCuts).toEqual(ownerCuts);
  });

  it("removes the old color before merging the edited order with its destination", () => {
    const first = upsertPanelCartLine([], spandrel, ownerCuts, "White");
    const cart = upsertPanelCartLine(first, spandrel, smallCut, "Blue");
    const edited = upsertPanelCartLine(cart, spandrel, deckCuts, "Blue", cartLineKey(spandrel.id, "White"));
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ selectedColor: "Blue", panelCuts: [...smallCut, ...deckCuts], quantity: 80.125,
      panelRequirementSnapshot: { totalPanelCount: 16 } });
    expect(edited[0].panelRequirementSnapshot?.batches.map((batch) => batch.sourceTakeoffId))
      .toEqual(["direct-panel-1", "direct-panel-2", "direct-panel-3"]);
  });

  it("can replace a product without carrying its old specification or duplicating the destination", () => {
    const first = upsertPanelCartLine([], spandrel, ownerCuts, "White");
    const cart = upsertPanelCartLine(first, decking, smallCut, null);
    const edited = upsertPanelCartLine(cart, decking, deckCuts, null, cartLineKey(spandrel.id, "White"));
    expect(edited).toHaveLength(1);
    expect(edited[0]).toMatchObject({ material: decking, panelCuts: [...smallCut, ...deckCuts], quantity: 80.125 });
  });

  it.each([
    { product: { ...spandrel, canSellDirectly: false }, color: "White", error: /disabled/ },
    { product: { ...spandrel, availability: "UNAVAILABLE" }, color: "White", error: /archived/ },
    { product: { ...spandrel, category: "ROOFING" }, color: "White", error: /does not support/ },
    { product: { ...spandrel, unitType: "PIECE" }, color: "White", error: /does not support/ },
    { product: spandrel, color: null, error: /catalog-listed color/ },
    { product: spandrel, color: "Red", error: /catalog-listed color/ },
    { product: decking, color: "Blue", error: /catalog-listed color/ },
  ])("rejects incompatible products or colors before changing the cart", ({ product, color, error }) => {
    expect(() => upsertPanelCartLine([], product, smallCut, color)).toThrow(error);
  });

  it("rejects missing edited lines and collisions with scalar or quotation orders", () => {
    expect(() => upsertPanelCartLine([], spandrel, smallCut, "White", "missing")).toThrow(/no longer/);
    const scalar = { material: spandrel, quantity: 1, customPrice: 80, selectedColor: "White" };
    expect(() => upsertPanelCartLine([scalar], spandrel, smallCut, "White")).toThrow(/cannot be merged/);
    expect(() => upsertPanelCartLine([scalar], spandrel, smallCut, "White", cartLineKey(spandrel.id, "White"))).toThrow(/no longer/);
    const [direct] = upsertPanelCartLine([], spandrel, smallCut, "White");
    expect(() => upsertPanelCartLine([{ ...direct, quotationItemId: "quoted" }], spandrel, smallCut, "White")).toThrow(/cannot be merged/);
  });

  it("uses exact aggregated meter stock across colors and excludes the replaced order", () => {
    const stock = { ...spandrel, stockQuantity: 0.3 };
    const first = upsertPanelCartLine([], stock, [{ panelCount: 1, panelLengthM: 0.1 }], "White");
    const cart = upsertPanelCartLine(first, stock, [{ panelCount: 1, panelLengthM: 0.2 }], "Blue");
    expect(getCartStockError(cart)).toBeNull();
    expect(() => upsertPanelCartLine(cart, stock, [{ panelCount: 1, panelLengthM: 0.3 }], "White", cartLineKey(stock.id, "Blue")))
      .toThrow(/Only 0.3/);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("accepts the remaining %s stock after an earlier fractional sale", (category) => {
    const product = { ...spandrel, category, stockQuantity: 0.3 - 0.1 };
    const cuts = [{ panelCount: 1, panelLengthM: 0.2 }];
    expect(getCartStockError(upsertPanelCartLine([], product, cuts, "White"))).toBeNull();
    for (const stockQuantity of [0.199, 0.1995, 0.1999999]) {
      expect(() => upsertPanelCartLine([], { ...product, stockQuantity }, cuts, "White")).toThrow(/available/);
    }
  });

  it("preserves the original groups when a color edit exceeds shared stock", () => {
    const stock = { ...spandrel, stockQuantity: 0.3 };
    const first = upsertPanelCartLine([], stock, [{ panelCount: 1, panelLengthM: 0.1 }], "White");
    const cart = upsertPanelCartLine(first, stock, [{ panelCount: 1, panelLengthM: 0.2 }], "Blue");
    expect(() => upsertPanelCartLine(cart, stock, [{ panelCount: 1, panelLengthM: 0.201 }], "Blue", cartLineKey(stock.id, "Blue")))
      .toThrow(/Only 0.3/);
    expect(cart.map((item) => item.quantity)).toEqual([0.1, 0.2]);
    const merged = upsertPanelCartLine(cart, stock, [{ panelCount: 1, panelLengthM: 0.2 }], "White", cartLineKey(stock.id, "Blue"));
    expect(merged).toHaveLength(1);
    expect(merged[0].quantity).toBe(0.3);
    expect(getCartStockError(merged)).toBeNull();
    expect(() => upsertPanelCartLine(merged, stock, smallCut, "Blue")).toThrow(/across all colors/);
  });

  it("keeps groups out of scalar editing and prices the final line once at the current rate", () => {
    const product = { ...spandrel, pricePerMeter: 80.25 };
    const cuts = [{ panelCount: 1, panelLengthM: 0.375 }];
    const first = upsertPanelCartLine([], product, cuts, "White");
    expect(getCartLineSubtotal(first[0])).toBe(30.09);
    const [merged] = upsertPanelCartLine(first, product, cuts, "White");
    expect(merged.quantity).toBe(0.75);
    expect(getCartLineSubtotal(merged)).toBe(60.19);
    expect(getCartLineSubtotal({ ...merged, quotedSubtotal: 60.18 })).toBe(60.19);
    expect(getCartLineSubtotal({ ...merged, quotationItemId: "issued", quotedSubtotal: 60.18 })).toBe(60.18);
    expect(getCartQuantityError([merged], cartLineKey(product.id, "White"), 100)).toMatch(/cannot be edited/);
  });

  it("posts only copied validated raw groups, identity and stale-catalog expectations", () => {
    const [line] = upsertPanelCartLine([], spandrel, ownerCuts, "White");
    const request = payload([{ ...line, quantity: 1, quotedSubtotal: 1 }]);
    expect(request).toMatchObject({ items: [{ materialId: spandrel.id, selectedColor: "White", expectedUnitPrice: 80,
      expectedUnitType: "METER", panelCuts: ownerCuts }] });
    if (!("items" in request)) throw new Error("Expected direct request");
    if (!("panelCuts" in request.items[0])) throw new Error("Expected raw panel groups");
    expect(Object.keys(request.items[0]).sort()).toEqual(["expectedUnitPrice", "expectedUnitType", "materialId", "panelCuts", "selectedColor"]);
    expect(request.items[0].panelCuts).not.toBe(line.panelCuts);
    const input = parseSaleCheckoutRequest({ ...request, idempotencyKey: "basket-server-contract" });
    if (input.mode !== "DIRECT") throw new Error("Expected direct checkout");
    const prepared = prepareDirectSale({ ...input, materials: [{ ...spandrel, sku: null, unitType: "METER", category: "SPANDREL",
      fulfillmentMode: "STOCKED", stockQuantity: 1000, allowedColors: ["White", "Blue"], availability: "AVAILABLE" }] });
    expect(prepared.items[0]).toMatchObject({ quantity: 309, subtotal: 24720, panelRequirementSnapshot: line.panelRequirementSnapshot });
  });

  it("validates closed raw groups again at submission without trusting previews", () => {
    const [line] = upsertPanelCartLine([], spandrel, smallCut, "White");
    const extra = [{ ...smallCut[0], totalLinearMeters: 99 }];
    expect(() => payload([{ ...line, panelCuts: extra }])).toThrow(/contain only/);
    expect(() => payload([{ ...line, panelCuts: [{ panelCount: 1, panelLengthM: 0.1401 }] }])).toThrow(/three decimal/);
    expect(() => payload([{ ...line, roofingCuts: [{ sheetCount: 1, length: 1, lengthUnit: "METER" }] }])).toThrow(/both panel and roofing/);
  });

  it("accepts 32 merged groups and rejects a 33rd without modifying either source", () => {
    const groups: PanelCut[] = Array.from({ length: DIRECT_PANEL_LIMITS.groupsPerLine }, () => smallCut[0]);
    const cart = upsertPanelCartLine([], spandrel, groups, "White");
    expect(cart[0].panelCuts).toHaveLength(32);
    expect(() => upsertPanelCartLine(cart, spandrel, smallCut, "White")).toThrow(/between 1 and 32/);
    expect(cart[0].panelCuts).toHaveLength(32);
    expect(groups).toHaveLength(32);
    const edited = upsertPanelCartLine(cart, spandrel, groups, "White", cartLineKey(spandrel.id, "White"));
    expect(edited[0].panelCuts).toHaveLength(32);
  });

  it("enforces aggregate counts, meters, ordinary line count and combined roofing groups", () => {
    const hugeGroup = { panelCount: 100000, panelLengthM: 0.001 };
    const first = upsertPanelCartLine([], supplier, Array.from({ length: 16 }, () => hugeGroup), "White");
    expect(() => upsertPanelCartLine(first, supplier, Array.from({ length: 17 }, () => hugeGroup), "Blue")).toThrow(/Panel count/);
    const million = upsertPanelCartLine([], supplier, [{ panelCount: 100000, panelLengthM: 10 }], "White");
    expect(() => upsertPanelCartLine(million, supplier, smallCut, "Blue")).toThrow(/billing quantity/);
    const ordinaryLines = Array.from({ length: 1000 }, (_, index) => ({ ...ordinary, material: { ...ordinary.material, id: `manual-${index}` } }));
    expect(() => upsertPanelCartLine(ordinaryLines, supplier, smallCut, "White")).toThrow(/1000 basket lines/);
    const panels = upsertPanelCartLine([], supplier, Array.from({ length: 32 }, () => smallCut[0]), "White");
    const roof = { ...supplier, id: "roof", category: "ROOFING", allowedColors: [] };
    const roofCut = { sheetCount: 1, length: 1, lengthUnit: "METER" as const };
    const full = upsertRoofingCartLine(panels, roof, Array.from({ length: 968 }, () => roofCut), null);
    expect(() => upsertRoofingCartLine(full, roof, [roofCut], null)).toThrow(/combined panel\/roofing/);
    expect(() => upsertPanelCartLine(full, supplier, smallCut, "Blue")).toThrow(/combined panel\/roofing/);
  });
});
