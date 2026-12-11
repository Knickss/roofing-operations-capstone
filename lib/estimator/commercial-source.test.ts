import { describe, expect, it } from "vitest";
import { assertEstimatorAmountBounds } from "./numeric-bounds";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { COMMERCIAL_LINE_SOURCES, commercialLineIdentity, commercialLineTotals,
  createCommercialSourceSnapshot, parseCommercialSourceSnapshot } from "./commercial-source";
import type { CommercialLine } from "./types";

const line = { materialId: "moulding", selectedColor: "Red" };
const snapshot = () => createCommercialSourceSnapshot("SPANDREL_MOULDING", line.materialId, "Red", ["ceiling-1"]);
const commercialLines = (): CommercialLine[] => COMMERCIAL_LINE_SOURCES.map((source, index) => ({
  key: commercialLineIdentity(source, "material"), materialId: "material", materialName: "Product", sku: null,
  source, unitType: "PIECE", quantity: 1, unitPrice: (index + 1) * 100, subtotal: (index + 1) * 100,
}));

describe("immutable commercial sources and separate subtotals", () => {
  it("keeps generated and manual mouldings distinct while merging normalized product/color identities", () => {
    expect(commercialLineIdentity("SPANDREL_MOULDING", "moulding", "Red")).not.toBe(commercialLineIdentity("MANUAL_ADD_ON", "moulding", "Red"));
    expect(commercialLineIdentity("SPANDREL_TAKEOFF", "panel", " Dark  Red ")).toBe(commercialLineIdentity("SPANDREL_TAKEOFF", "panel", "dark red"));
    expect(commercialLineIdentity("SPANDREL_TAKEOFF", "a::b", "c")).not.toBe(commercialLineIdentity("SPANDREL_TAKEOFF", "a", "b::c"));
    expect(commercialLineIdentity("SPANDREL_TAKEOFF", "panel", "Red")).not.toBe(commercialLineIdentity("DECKING_TAKEOFF", "panel", "Red"));
  });

  it("freezes copied source IDs and closes unknown JSON fields", () => {
    const ids = ["ceiling-1"];
    const saved = createCommercialSourceSnapshot("SPANDREL_MOULDING", line.materialId, "Red", ids);
    ids.push("ceiling-2");
    expect(saved.sourceTakeoffIds).toEqual(["ceiling-1"]);
    expect(Object.isFrozen(saved)).toBe(true);
    expect(Object.isFrozen(saved.sourceTakeoffIds)).toBe(true);
    expect(parseCommercialSourceSnapshot({ ...saved, extra: true }, line)).toEqual(saved);
    expect(createCommercialSourceSnapshot("MANUAL_ADD_ON", "moulding", "Red", []).sourceTakeoffIds).toEqual([]);
  });

  it.each([
    { version: 2 }, { source: "UNKNOWN" }, { materialId: "other" }, { selectedColor: "Blue" },
    { sourceTakeoffIds: [] }, { sourceTakeoffIds: ["same", "same"] }, { sourceTakeoffIds: ["bad\nID"] },
    { sourceTakeoffIds: ["x".repeat(limits.id + 1)] }, { sourceTakeoffIds: Array(limits.panelTakeoffs + 1).fill("entry") },
  ])("rejects incompatible sources and identities: %j", (change) => {
    expect(parseCommercialSourceSnapshot({ ...snapshot(), ...change }, line)).toBeNull();
  });

  it("checks expected source, normalized color and manual ID rules", () => {
    expect(parseCommercialSourceSnapshot(snapshot(), { ...line, selectedColor: " red " })).toEqual(snapshot());
    expect(parseCommercialSourceSnapshot(snapshot(), { ...line, source: "MANUAL_ADD_ON" })).toBeNull();
    expect(() => createCommercialSourceSnapshot("MANUAL_ADD_ON", "moulding", "Red", ["ceiling-1"])).toThrow();
    expect(parseCommercialSourceSnapshot(null, line)).toBeNull();
  });

  it("places every line in one subtotal and adds each charge exactly once", () => {
    const lines = commercialLines();
    const before = JSON.stringify(lines);
    expect(commercialLineTotals(lines)).toEqual({ roofSubtotal: 100, fixedRunSubtotal: 200, manualAddOnSubtotal: 300,
      spandrelSubtotal: 400, mouldingSubtotal: 500, deckingSubtotal: 600, totalAmount: 2100 });
    expect(JSON.stringify(lines)).toBe(before);
    expect(commercialLineTotals([lines[4]])).toMatchObject({ roofSubtotal: 0, mouldingSubtotal: 500, totalAmount: 500 });
  });

  it.each([NaN, Infinity, -1, limits.totalAmount + 1])("bounds derived subtotal amounts: %s", (subtotal) => {
    expect(() => commercialLineTotals([{ ...commercialLines()[3], subtotal }])).toThrow();
  });

  it("bounds the combined grand total and rejects zero totals", () => {
    const lines = commercialLines();
    expect(() => commercialLineTotals([{ ...lines[3], subtotal: limits.totalAmount }, lines[4]])).toThrow();
    expect(() => commercialLineTotals([{ ...lines[3], subtotal: 0 }])).toThrow();
    expect(() => commercialLineTotals([{ ...lines[3], subtotal: limits.totalAmount }])).not.toThrow();
  });

  it("validates all new subtotal fields while allowing absent legacy totals", () => {
    const totals = commercialLineTotals(commercialLines());
    for (const field of ["spandrelSubtotal", "mouldingSubtotal", "deckingSubtotal"] as const) {
      expect(() => assertEstimatorAmountBounds({ ...totals, [field]: NaN }, commercialLines())).toThrow();
    }
    expect(() => assertEstimatorAmountBounds({ roofSubtotal: 1, fixedRunSubtotal: 0, totalAmount: 1 }, [
      { ...commercialLines()[0], subtotal: 1 },
    ])).not.toThrow();
  });
});
