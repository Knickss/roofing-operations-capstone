import { describe, expect, it } from "vitest";
import { panelCutsSnapshot } from "@/lib/direct-panel-requirements";
import { aggregateSaleStockQuantities, availableSaleStock, saleStockDeduction } from "./stock-quantities";

describe("panel stock at floating-point boundaries", () => {
  it.each([[0.3 - 0.1, 0.2], [0.1 + 0.1 + 0.1, 0.3], [0.6 + 0.3, 0.9], [3 - 0.6 - 0.6 - 0.6 - 0.6, 0.6]])(
    "recognizes millimeter stock despite arithmetic residue: %s", (stock, expected) => {
      expect(availableSaleStock(stock, true)).toBe(expected);
      expect(availableSaleStock(stock, false)).toBe(stock);
    });

  it.each([0.199, 0.1995, 0.1999999, 0.3048, 0.9147048])("preserves real shortages and higher-precision stock: %s", (stock) => {
    expect(availableSaleStock(stock, true)).toBe(stock);
    expect(saleStockDeduction(stock, 0.2, true)).toBe(0.2);
  });

  it.each([[0.3 - 0.1, 0.2, 0.1], [0.2 + 0.1, 0.3, 0.2]])("consumes the actual remainder while preserving exact audit arithmetic: %s", (stock, ordered, partialRemaining) => {
    const deduction = saleStockDeduction(stock, ordered, true);
    expect(stock - deduction).toBe(0);
    expect(saleStockDeduction(stock, ordered, false)).toBe(ordered);
    const partial = saleStockDeduction(stock, 0.1, true);
    expect(availableSaleStock(stock - partial, true)).toBe(partialRemaining);
  });

  it.each([10, 100, 1000])("exhausts %s m through repeated 0.1 m sales without accumulated shortages or phantom stock", (initialStock) => {
    let stock = initialStock;
    for (let sale = 0; sale < initialStock * 10; sale++) {
      expect(availableSaleStock(stock, true)).toBeGreaterThanOrEqual(0.1);
      stock -= saleStockDeduction(stock, 0.1, true);
    }
    expect(stock).toBe(0);
  });

  it("recognizes cancellation residue after a large valid panel deduction", () => {
    const stock = 999999.999;
    const remaining = stock - saleStockDeduction(stock, 999999.998, true);
    expect(availableSaleStock(remaining, true)).toBe(0.001);
    expect(remaining - saleStockDeduction(remaining, 0.001, true)).toBe(0);
  });

  it("requires validated panel evidence for every line of one material", () => {
    const material = { id: "panel", category: "SPANDREL", unitType: "METER" };
    const panel = { materialId: material.id, selectedColor: null, quantity: 0.1, unitTypeSnapshot: "METER",
      panelRequirementSnapshot: panelCutsSnapshot(material, null, [{ panelCount: 1, panelLengthM: 0.1 }]) };
    const legacy = { ...panel, quantity: 0.2, panelRequirementSnapshot: null };
    expect(aggregateSaleStockQuantities([panel])).toEqual([{ materialId: material.id, quantity: 0.1, panelPrecision: true }]);
    expect(aggregateSaleStockQuantities([panel, legacy])).toEqual([{ materialId: material.id,
      quantity: 0.1 + 0.2, panelPrecision: false }]);
  });
});
