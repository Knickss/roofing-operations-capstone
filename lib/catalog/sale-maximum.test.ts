import { describe, expect, it } from "vitest";
import { parseSaleQuantityLimits } from "./material-input";
import { MAX_SALE_MINIMUM, minimumQuantityIssues, productMinimums, quotationMinimumMessage, readMinimumSnapshot, saleMaximum } from "./sale-minimum";
import { calculateEstimate } from "../estimator/calculate-estimate";
import { estimatorMaterial, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "../estimator/test-fixtures";
import { prepareDirectSale, type CheckoutMaterial } from "../sales/checkout";
import { getCartMinimumIssues, getCartQuantityError, type CartItem } from "../pos/cart";
import { customerQuotationLabel } from "../quotations/customer-decision";

const material = { id: "screw", name: "Screw", unitType: "PIECE", minimumSaleQuantity: 100, maximumSaleQuantity: 5000 };
const line = (quantity: number, materialId = material.id) => ({ materialId, quantity });

describe("optional maximum sale quantities", () => {
  it.each(["PIECE", "BOX"])("validates both ends of %s ranges, preserves omitted values and clears blank maximums", (unitType) => {
    expect(parseSaleQuantityLimits({ minimumSaleQuantity: "100", maximumSaleQuantity: "5000" }, unitType)).toEqual({ ok: true, minimum: 100, maximum: 5000 });
    expect(parseSaleQuantityLimits({}, unitType, material)).toEqual({ ok: true, minimum: 100, maximum: 5000 });
    expect(parseSaleQuantityLimits({ maximumSaleQuantity: "" }, unitType, material)).toEqual({ ok: true, minimum: 100, maximum: null });
    expect(parseSaleQuantityLimits({ maximumSaleQuantity: null }, unitType, material)).toEqual({ ok: true, minimum: 100, maximum: null });
    expect(parseSaleQuantityLimits({ maximumSaleQuantity: 100 }, unitType, material).ok).toBe(true);
    expect(parseSaleQuantityLimits({ maximumSaleQuantity: 99 }, unitType, material).ok).toBe(false);
    expect(parseSaleQuantityLimits({ minimumSaleQuantity: 5001 }, unitType, material).ok).toBe(false);
    expect(parseSaleQuantityLimits({ maximumSaleQuantity: MAX_SALE_MINIMUM }, unitType).ok).toBe(true);
    expect(saleMaximum({ unitType })).toBeNull();
  });
  it.each([0, -1, 1.5, NaN, Infinity, MAX_SALE_MINIMUM + 1, true, "bad", " "])("rejects directly submitted maximum %s", (maximumSaleQuantity) => {
    expect(parseSaleQuantityLimits({ maximumSaleQuantity }, "PIECE").ok).toBe(false);
  });
  it("ignores both settings for linear meters, even on unit transitions", () => {
    expect(parseSaleQuantityLimits({ minimumSaleQuantity: -1, maximumSaleQuantity: "bad" }, "METER", material)).toEqual({ ok: true, minimum: null, maximum: null });
    expect(saleMaximum({ ...material, unitType: "METER" })).toBeNull();
    expect(minimumQuantityIssues([line(5000.25)], [{ ...material, unitType: "METER" }])).toEqual([]);
  });
  it("enforces an inclusive aggregate cap across colors/lines, without pooling products or requiring packs", () => {
    for (const quantity of [100, 101, 4999, 5000]) expect(minimumQuantityIssues([line(quantity)], [material])).toEqual([]);
    expect(minimumQuantityIssues([line(2500), line(2501)], [material])[0]).toMatchObject({ code: "ABOVE_SALE_MAXIMUM", quantity: 5001, maximum: 5000 });
    expect(minimumQuantityIssues([line(3000), line(3000, "other")], [material, { ...material, id: "other" }])).toEqual([]);
    expect(minimumQuantityIssues([line(6000)], [{ ...material, maximumSaleQuantity: null }])).toEqual([]);
  });
  it("reads v1 as uncapped, captures v2 bounds and rejects invalid v2 provenance", () => {
    const products = productMinimums([line(3000)], [material]);
    expect(readMinimumSnapshot({ version: 1, products })?.[0]).not.toHaveProperty("maximum");
    expect(readMinimumSnapshot({ version: 2, products })?.[0]).toMatchObject({ maximum: 5000, quantity: 3000 });
    expect(readMinimumSnapshot({ version: 2, products: [{ ...products[0], maximum: null }] })).not.toBeNull();
    for (const maximum of [undefined, 0, 99, 1.5, 2999, MAX_SALE_MINIMUM + 1, "5000"]) {
      expect(readMinimumSnapshot({ version: 2, products: [{ ...products[0], maximum }] })).toBeNull();
    }
  });
  it("requires revision for unaccepted over-limit quotations while retaining genuinely accepted agreements", () => {
    const q = { status: "Pending", items: [{ ...line(5001), material }] };
    expect(quotationMinimumMessage(q)).toMatch(/above current maximum/);
    expect(customerQuotationLabel(q)).toBe("Needs revision — quantity above current maximum");
    expect(quotationMinimumMessage({ ...q, effectiveAcceptanceId: "signed" })).toBeNull();
    expect(quotationMinimumMessage({ ...q, sale: {} })).toBeNull();
  });
});

describe("estimator and POS maximum enforcement", () => {
  const screw = estimatorMaterial({ ...material, category: "HARDWARE", allowedColors: ["Red", "Blue"], unitPrice: 1 });
  const estimate = (a: number, b: number) => calculateEstimate({ materials: [screw], manualAddOns: [
    { id: "red", ...line(a), selectedColor: "Red" }, { id: "blue", ...line(b), selectedColor: "Blue" },
  ] });
  it("validates estimator totals and snapshots without introducing a stock cap", () => {
    expect(estimate(2500, 2500).snapshot.materials[0].maximumSaleQuantity).toBe(5000);
    expect(() => estimate(2500, 2501)).toThrow(/maximum 5000.*entered 5001/);
  });
  it("counts calculated mouldings and manual additions together", () => {
    const moulding = mouldingMaterial({ maximumSaleQuantity: 100 });
    const calculate = (quantity: number) => calculateEstimate({ materials: [spandrelMaterial(), moulding], spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: moulding.id } })], manualAddOns: [{ id: "extra", materialId: moulding.id, quantity }] });
    expect(calculate(35).commercialLines.filter((item) => item.materialId === moulding.id).reduce((sum, item) => sum + item.quantity, 0)).toBe(100);
    expect(() => calculate(36)).toThrow(/maximum 100.*entered 101/);
  });
  const stocked: CheckoutMaterial = { ...material, sku: "SCREW", category: "HARDWARE", availability: "AVAILABLE", pricePerMeter: 1, stockQuantity: 10000, fulfillmentMode: "STOCKED", allowedColors: ["Red", "Blue"] };
  it.each(["PIECE", "BOX"])("blocks over-limit %s API sales, independently of stock", (unitType) => {
    const sale = (a: number, b: number, stockQuantity = 10000) => prepareDirectSale({ customerName: "Customer", paymentMethod: "CASH", amountPaid: 10000, materials: [{ ...stocked, unitType, stockQuantity }], items: [{ ...line(a), selectedColor: "Red" }, { ...line(b), selectedColor: "Blue" }] });
    expect(sale(2500, 2500).items.reduce((sum, item) => sum + item.quantity, 0)).toBe(5000);
    expect(() => sale(2500, 2501)).toThrow(/maximum 5000.*entered 5001/);
    expect(() => sale(2500, 2500, 4999)).toThrow(/Stock shortfall/);
  });
  it("keeps over-limit baskets correctable and exposes a finalization blocker", () => {
    const cart: CartItem[] = [{ material: stocked, quantity: 3000, customPrice: 1, selectedColor: "Red" }, { material: stocked, quantity: 2500, customPrice: 1, selectedColor: "Blue" }];
    expect(getCartMinimumIssues(cart)[0].code).toBe("ABOVE_SALE_MAXIMUM");
    expect(getCartQuantityError(cart, "screw::Red", 2500)).toBeNull();
    expect(getCartMinimumIssues([{ ...cart[0], quantity: 2500 }, cart[1]])).toEqual([]);
  });
});
