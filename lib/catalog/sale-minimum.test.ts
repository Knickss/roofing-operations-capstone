import { describe, expect, it } from "vitest";
import { minimumQuantityIssues, productMinimums, quotationMinimumMessage, readMinimumSnapshot, saleMinimum, MAX_SALE_MINIMUM } from "./sale-minimum";
import { parseMinimumSaleQuantity } from "./material-input";
import { calculateEstimate } from "../estimator/calculate-estimate";
import { estimatorMaterial, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "../estimator/test-fixtures";
import { prepareDirectSale, type CheckoutMaterial } from "../sales/checkout";
import { getCartMinimumIssues, getCartQuantityError, getCartStockError, type CartItem } from "../pos/cart";

const material = { id: "screw", name: "Screw", unitType: "PIECE", minimumSaleQuantity: 100 };
const line = (quantity: number, materialId = material.id) => ({ materialId, quantity });

describe("configurable product minimums", () => {
  it.each([1, 25, 75, 100, MAX_SALE_MINIMUM])("accepts minimum %s with freely chosen larger quantities", (minimum) => {
    expect(parseMinimumSaleQuantity(String(minimum), "PIECE")).toEqual({ ok: true, value: minimum });
    for (const quantity of [minimum, minimum + 1, minimum + 50]) expect(minimumQuantityIssues([line(quantity)], [{ ...material, minimumSaleQuantity: minimum }])).toEqual([]);
  });
  it.each([0, -1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, MAX_SALE_MINIMUM + 1, "bad", true, " "])("rejects invalid minimum %s", (value) => {
    expect(parseMinimumSaleQuantity(value, "BOX").ok).toBe(false);
  });
  it("defaults to one and consistently ignores meter settings, including unit transitions", () => {
    expect(parseMinimumSaleQuantity(undefined, "PIECE")).toEqual({ ok: true, value: null });
    expect(saleMinimum({ unitType: "BOX" })).toBe(1);
    expect(parseMinimumSaleQuantity(undefined, "BOX", 75)).toEqual({ ok: true, value: 75 });
    for (const value of [100, -1, NaN, undefined]) expect(parseMinimumSaleQuantity(value, "METER", 100)).toEqual({ ok: true, value: null });
    expect(minimumQuantityIssues([line(0.125)], [{ ...material, unitType: "METER" }])).toEqual([]);
  });
  it("aggregates duplicate and colored lines per product, without pooling SKUs", () => {
    expect(minimumQuantityIssues([line(60), line(40)], [material])).toEqual([]);
    expect(minimumQuantityIssues([line(40), line(40)], [material])[0]).toMatchObject({ minimum: 100, quantity: 80 });
    expect(minimumQuantityIssues([line(60), line(40, "other")], [material, { ...material, id: "other" }])).toHaveLength(2);
    expect(minimumQuantityIssues([line(50.5), line(49.5)], [material])[0].message).toMatch(/whole/);
    expect(minimumQuantityIssues([line(Number.MAX_SAFE_INTEGER), line(1)], [material])).toHaveLength(1);
  });
  it("requires revision for unaccepted and legacy Approved documents, preserving genuine earlier acceptance and sales", () => {
    const q = { status: "Approved", items: [{ ...line(2), material }] };
    expect(quotationMinimumMessage(q)).toMatch(/Needs revision — quantity below current minimum/);
    expect(quotationMinimumMessage({ ...q, effectiveAcceptanceId: "real-event" })).toBeNull();
    expect(quotationMinimumMessage({ ...q, sale: { id: "historical" } })).toBeNull();
  });
  it("captures explicit product provenance and rejects malformed snapshots", () => {
    const products = productMinimums([line(60), line(40)], [material]);
    expect(readMinimumSnapshot({ version: 1, products })).toEqual([{ materialId: "screw", unitType: "PIECE", minimum: 100, quantity: 100 }]);
    for (const value of [null, {}, { version: 1, products: [{}] }, { version: 1, products: [...products, ...products] }, { version: 1, products: [{ ...products[0], quantity: 80 }] }]) expect(readMinimumSnapshot(value)).toBeNull();
  });
});

describe("estimator and POS share minimums", () => {
  const screw = estimatorMaterial({ ...material, category: "HARDWARE", allowedColors: ["Red", "Blue"], unitPrice: 1 });
  const estimate = (a: number, b: number) => calculateEstimate({ materials: [screw], manualAddOns: [
    { id: "red", ...line(a), selectedColor: "Red" }, { id: "blue", ...line(b), selectedColor: "Blue" },
  ] });
  it("rejects below-minimum estimates and preserves valid whole totals without a stock cap", () => {
    expect(() => estimate(40, 40)).toThrow(/minimum 100.*entered 80/);
    expect(estimate(60, 40).commercialLines.map((item) => item.quantity)).toEqual([60, 40]);
    expect(estimate(100, 50).totals.totalAmount).toBe(150);
    expect(estimate(60, 40).snapshot.materials[0].minimumSaleQuantity).toBe(100);
    expect(() => estimate(10_001, 1)).toThrow();
  });
  it("combines computed mouldings with manual additions for the same product", () => {
    const moulding = mouldingMaterial({ minimumSaleQuantity: 100 });
    const result = calculateEstimate({ materials: [spandrelMaterial(), moulding], spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: moulding.id } })], manualAddOns: [{ id: "extra", materialId: moulding.id, quantity: 35 }] });
    expect(result.commercialLines.filter((item) => item.materialId === moulding.id).reduce((sum, item) => sum + item.quantity, 0)).toBe(100);
  });
  const stocked: CheckoutMaterial = { ...material, sku: "SCREW", category: "HARDWARE", pricePerMeter: 1, stockQuantity: 150, availability: "AVAILABLE", fulfillmentMode: "STOCKED", allowedColors: ["Red", "Blue"] };
  const sale = (a: number, b: number, product = stocked) => prepareDirectSale({ customerName: "Customer", paymentMethod: "CASH", amountPaid: 1000, materials: [product], items: [{ ...line(a), selectedColor: "Red" }, { ...line(b), selectedColor: "Blue" }] });
  it("enforces minima in direct server checkout along with aggregate stock", () => {
    expect(() => sale(40, 40)).toThrow(/minimum 100.*entered 80/);
    expect(sale(60, 41).items.reduce((sum, item) => sum + item.quantity, 0)).toBe(101);
    expect(() => sale(100, 51)).toThrow(/Stock shortfall/);
    expect(() => sale(50.5, 49.5)).toThrow(/safe integers/);
    expect(() => prepareDirectSale({ customerName: "Customer", paymentMethod: "CASH", amountPaid: 1000, materials: [stocked], items: [{ ...line(50.5), selectedColor: "Red" }, { ...line(49.5), selectedColor: "Red" }] })).toThrow(/safe integers/);
    expect(() => sale(40, 40, { ...stocked, unitType: "BOX" })).toThrow(/100 boxes/);
  });
  it("allows correction/removal under the minimum while marking the basket invalid", () => {
    const cart: CartItem[] = [{ material: stocked, quantity: 60, customPrice: 1, selectedColor: "Red" }, { material: stocked, quantity: 40, customPrice: 1, selectedColor: "Blue" }];
    expect(getCartMinimumIssues(cart)).toEqual([]);
    expect(getCartQuantityError(cart, "screw::Red", 40)).toBeNull();
    expect(getCartMinimumIssues([{ ...cart[0], quantity: 40 }, cart[1]])[0].quantity).toBe(80);
    expect(getCartMinimumIssues(cart.slice(0, 1))[0].quantity).toBe(60);
    expect(getCartStockError([{ ...cart[0], quantity: 120 }, cart[1]])).toMatch(/across all colors/);
  });
});
