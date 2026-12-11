import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./calculate-estimate";
import { commercialLineIdentity, parseCommercialSourceSnapshot } from "./commercial-source";
import { savedPanelCalculationResults } from "./panel-snapshot";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { assertEstimatorWorkload } from "./workload";
import { deckingMaterial, deckingTakeoff, estimatorMaterial, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "./test-fixtures";
import type { EstimatorMaterial } from "./types";

describe("authoritative panel estimates", () => {
  it("uses each moulding's catalog length and preserves issued evidence after edits", () => {
    const takeoff = spandrelTakeoff({ moulding: { materialId: "moulding" } });
    const original = calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial()], spandrelTakeoffs: [takeoff] });
    const edited = calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial({ mouldingUsableLengthMm: 2000 })], spandrelTakeoffs: [takeoff] });
    expect(edited.mouldingResults[0]).toMatchObject({ usableLengthM: 2, pieceCount: 73 });
    expect(edited.commercialLines.find((line) => line.source === "SPANDREL_MOULDING")).toMatchObject({ quantity: 73, subtotal: 7300 });
    expect(edited.spandrelResults).toEqual(original.spandrelResults);
    expect(savedPanelCalculationResults(original.snapshot).mouldingResults[0]).toMatchObject({ usableLengthM: 2.25, pieceCount: 65 });
  });
  it("does not fall back to 2.25 m when catalog configuration is missing", () => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial({ mouldingUsableLengthMm: null })],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })] })).toThrow("Usable moulding length");
  });
  it.each([["Plain", 80, 24720], ["Woodseries", 120, 37080]])("reproduces the %s spandrel owner example without moulding", (name, unitPrice, subtotal) => {
    const result = calculateEstimate({ materials: [spandrelMaterial({ name, unitPrice })], spandrelTakeoffs: [spandrelTakeoff()] });
    expect(result.spandrelResults[0]).toMatchObject({ panelCount: 515, totalLinearMeters: 309, effectiveCoverageM: 0.14,
      calculationMethod: "PANEL_COVERAGE_CEILING" });
    expect(result.commercialLines).toHaveLength(1);
    expect(result.commercialLines[0]).toMatchObject({ source: "SPANDREL_TAKEOFF", quantity: 309, unitPrice, subtotal });
    expect(result.totals).toEqual({ roofSubtotal: 0, fixedRunSubtotal: 0, manualAddOnSubtotal: 0,
      spandrelSubtotal: subtotal, mouldingSubtotal: 0, deckingSubtotal: 0, totalAmount: subtotal });
    expect(result.mouldingResults).toEqual([]);
    expect(result.groupPlans).toEqual([]);
    expect(result.roofTakeoffs).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("prices 65 selected mouldings separately using the configured divisor exactly once", () => {
    const moulding = mouldingMaterial({ unitPrice: 135, stockLengthMm: 9999, overlapMm: 8888, minimumReusableOffcutMm: 7777 });
    const takeoff = spandrelTakeoff({ selectedColor: " red ", moulding: { materialId: moulding.id, selectedColor: "blue" } });
    const input = { materials: [spandrelMaterial({ allowedColors: ["Red"] }), { ...moulding, allowedColors: ["Blue"] }], spandrelTakeoffs: [takeoff] };
    const before = JSON.stringify(input);
    const result = calculateEstimate(input);
    expect(result.mouldingResults).toEqual([{ calculationMethod: "PERIMETER_PIECE_CEILING", sourceTakeoffId: "ceiling",
      sourceTakeoffLabel: "Ceiling", materialId: "moulding", selectedColor: "Blue", widthM: 72, panelLengthM: 0.6,
      perimeterM: 145.2, usableLengthM: 2.25, pieceCount: 65 }]);
    expect(result.commercialLines[1]).toMatchObject({ source: "SPANDREL_MOULDING", unitType: "PIECE", quantity: 65, unitPrice: 135, subtotal: 8775 });
    expect(result.totals).toMatchObject({ spandrelSubtotal: 24720, mouldingSubtotal: 8775, totalAmount: 33495 });
    expect(result.groupPlans).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.commercialLines[1]).not.toHaveProperty("algorithmicQuantity");
    expect(result.snapshot.spandrelTakeoffs[0].moulding?.selectedColor).toBe("Blue");
    expect(Object.isFrozen(result.snapshot.spandrelTakeoffs[0].moulding)).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });

  it.each([
    ["Webdeck 48-inch 0.80 mm", 1, 550, 10, 60, 33000],
    ["Webdeck 48-inch 1.00 mm", 1, 700, 10, 60, 42000],
    ["Webdeck 48-inch 1.20 mm", 1, 900, 10, 60, 54000],
    ["Flatdeck 24-inch 0.80 mm", 0.46, 350, 22, 132, 46200],
    ["Flatdeck 24-inch 1.00 mm", 0.46, 450, 22, 132, 59400],
    ["Flatdeck 16-inch 0.80 mm", 0.25, 300, 40, 240, 72000],
    ["Flatdeck 16-inch 1.00 mm", 0.25, 400, 40, 240, 96000],
  ] as const)("reproduces %s with catalog coverage and rate", (name, effectiveCoverage, unitPrice, panelCount, totalLinearMeters, subtotal) => {
    const result = calculateEstimate({ materials: [deckingMaterial({ name, effectiveCoverage, unitPrice, widthMm: 1234 })], deckingTakeoffs: [deckingTakeoff()] });
    expect(result.deckingResults[0]).toMatchObject({ kind: "DECKING", panelCount, totalLinearMeters, effectiveCoverageM: effectiveCoverage });
    expect(result.commercialLines[0]).toMatchObject({ quantity: totalLinearMeters, unitPrice, subtotal, source: "DECKING_TAKEOFF" });
    expect(result.totals).toMatchObject({ deckingSubtotal: subtotal, totalAmount: subtotal });
    expect(result.groupPlans).toEqual([]);
    expect(result.snapshot.algorithm.scope).toBe("GUTTER_GROUPS");
  });

  it.each([[0.42, 3, 1.8], [0.421, 4, 2.4]])("uses millimeters at a coverage boundary: %s", (widthM, panelCount, totalLinearMeters) => {
    const result = calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff({ widthM })] });
    expect(result.spandrelResults[0]).toMatchObject({ panelCount, totalLinearMeters });
  });

  it("rounds panels and mouldings separately for independent entries before merging", () => {
    const result = calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial()], spandrelTakeoffs:
      ["a", "b"].map((id) => spandrelTakeoff({ id, widthM: 0.15, panelLengthM: 1, moulding: { materialId: "moulding" } })) });
    expect(result.spandrelResults.map((row) => row.panelCount)).toEqual([2, 2]);
    expect(result.mouldingResults.map((row) => row.pieceCount)).toEqual([2, 2]);
    expect(result.commercialLines).toHaveLength(2);
    expect(result.commercialLines[0]).toMatchObject({ quantity: 4, panelRequirementSnapshot: { totalPanelCount: 4,
      batches: [{ sourceTakeoffId: "a", panelCount: 2 }, { sourceTakeoffId: "b", panelCount: 2 }] } });
    expect(result.commercialLines[1]).toMatchObject({ quantity: 4, commercialSourceSnapshot: { sourceTakeoffIds: ["a", "b"] } });
    for (const line of result.commercialLines) {
      expect(line).not.toHaveProperty("algorithmicQuantity");
      expect(line).not.toHaveProperty("contingencyQuantity");
    }
  });

  it("retains every length batch and separates material, color, and generated/manual sources", () => {
    const deck = deckingMaterial({ allowedColors: ["Red", "Blue"] });
    const other = deckingMaterial({ id: "other", allowedColors: ["Red"] });
    const moulding = mouldingMaterial();
    const result = calculateEstimate({ materials: [deck, other, moulding, spandrelMaterial()],
      deckingTakeoffs: [deckingTakeoff({ id: "long", selectedColor: "Red" }),
        deckingTakeoff({ id: "short", widthM: 5, panelLengthM: 4, selectedColor: " red " }),
        deckingTakeoff({ id: "blue", selectedColor: "Blue" }),
        deckingTakeoff({ id: "other", materialId: "other", selectedColor: "Red" })],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: moulding.id } })],
      manualAddOns: [{ id: "manual", materialId: moulding.id, quantity: 3 }] });
    const merged = result.commercialLines.find((line) => line.key === commercialLineIdentity("DECKING_TAKEOFF", deck.id, "Red"))!;
    expect(merged).toMatchObject({ quantity: 80, panelRequirementSnapshot: { totalPanelCount: 15, totalLinearMeters: 80,
      batches: [{ panelCount: 10, panelLengthM: 6, totalLinearMeters: 60 }, { panelCount: 5, panelLengthM: 4, totalLinearMeters: 20 }] } });
    const mouldingLines = result.commercialLines.filter((line) => line.materialId === moulding.id);
    expect(mouldingLines.map((line) => [line.source, line.quantity])).toEqual([["SPANDREL_MOULDING", 65], ["MANUAL_ADD_ON", 3]]);
    expect(new Set(result.commercialLines.map((line) => line.key)).size).toBe(6);
    for (const line of result.commercialLines) expect(parseCommercialSourceSnapshot(line.commercialSourceSnapshot, line)).not.toBeNull();
    expect(result.totals.totalAmount).toBe(result.commercialLines.reduce((sum, line) => sum + line.subtotal, 0));
  });

  it("merges fractional meters in integer millimeters and sums independently rounded money", () => {
    const result = calculateEstimate({ materials: [deckingMaterial({ unitPrice: 0.05 })], deckingTakeoffs: [
      deckingTakeoff({ id: "a", widthM: 1, panelLengthM: 0.1 }), deckingTakeoff({ id: "b", widthM: 1, panelLengthM: 0.2 }),
    ] });
    expect(result.commercialLines[0]).toMatchObject({ quantity: 0.3, subtotal: 0.02, panelRequirementSnapshot: { totalLinearMeters: 0.3 } });
    expect(result.totals.totalAmount).toBe(0.02);
  });

  it("keeps roof, gutter extras, panels, mouldings, and manual quantities in a mixed estimate", () => {
    const roof = estimatorMaterial({ id: "roof", category: "ROOFING", unitType: "METER", effectiveCoverage: 1.06, unitPrice: 100, ffdEligible: false });
    const gutter = estimatorMaterial({ id: "gutter" });
    const result = calculateEstimate({ materials: [roof, gutter, spandrelMaterial(), mouldingMaterial(), deckingMaterial()],
      roofTakeoffs: [{ id: "roof", label: "Roof", materialId: roof.id, widthM: 10.6, lengthM: 4.35, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" }],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })], deckingTakeoffs: [deckingTakeoff()],
      fixedRuns: [{ id: "gutter", label: "Gutter", materialId: gutter.id, lengthMm: 1000, quantity: 1 }],
      contingencies: [{ materialId: gutter.id, extraStockPieces: 2 }], manualAddOns: [{ id: "manual", materialId: "moulding", quantity: 3 }] });
    expect(result.roofTakeoffs[0]).toMatchObject({ rows: 10, sheetLengthM: 4.35, totalLinearMeters: 43.5 });
    expect(result.groupPlans[0]).toMatchObject({ algorithmicPieceCount: 1, extraStockPieces: 2, finalPieceCount: 3, calculationMethod: "FIRST_FIT_DECREASING" });
    expect(result.totals).toEqual({ roofSubtotal: 4350, fixedRunSubtotal: 1500, spandrelSubtotal: 24720,
      mouldingSubtotal: 6500, deckingSubtotal: 33000, manualAddOnSubtotal: 300, totalAmount: 70370 });
    expect(result.snapshot.materials).toHaveLength(5);
    expect(result.snapshot.snapshotVersion).toBe("1.5.0");
    expect(savedPanelCalculationResults(result.snapshot)).toEqual({ spandrelResults: result.spandrelResults,
      deckingResults: result.deckingResults, mouldingResults: result.mouldingResults });
  });

  it("freezes calculation evidence while subsequent estimates use current catalog data", () => {
    const panel = spandrelMaterial();
    const takeoff = spandrelTakeoff();
    const saved = calculateEstimate({ materials: [panel], spandrelTakeoffs: [takeoff] }).snapshot;
    const current = calculateEstimate({ materials: [spandrelMaterial({ unitPrice: 999, effectiveCoverage: 1, name: "Renamed" })], spandrelTakeoffs: [takeoff] });
    expect(savedPanelCalculationResults(saved).spandrelResults[0]).toMatchObject({ effectiveCoverageM: 0.14, panelCount: 515, totalLinearMeters: 309 });
    expect(saved.commercialLines[0]).toMatchObject({ materialName: "Plain spandrel", unitPrice: 80, subtotal: 24720 });
    expect(current.spandrelResults[0].panelCount).toBe(72);
    expect(current.commercialLines[0].unitPrice).toBe(999);
    expect(Object.isFrozen(saved.spandrelResults)).toBe(true);
    expect(Object.isFrozen(saved.commercialLines[0].panelRequirementSnapshot?.batches)).toBe(true);
  });
});

describe("panel calculation guards", () => {
  it.each([0, -1, NaN, Infinity, 0.4201, 500.001])("rejects unsupported width %s", (widthM) => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff({ widthM })] })).toThrow();
  });
  it.each([0, -1, NaN, Infinity, 0.6001, 100.001])("rejects unsupported length %s", (panelLengthM) => {
    expect(() => calculateEstimate({ materials: [deckingMaterial()], deckingTakeoffs: [deckingTakeoff({ panelLengthM })] })).toThrow();
  });
  it.each([null, 0, -1, NaN, Infinity, 0.1401, 10.001])("rejects invalid catalog coverage %s", (effectiveCoverage) => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial({ effectiveCoverage })], spandrelTakeoffs: [spandrelTakeoff()] })).toThrow();
  });
  it.each([{ category: "ROOFING" }, { category: "STEEL_DECKING" }, { unitType: "PIECE" }, { availability: "UNAVAILABLE" },
    { unitPrice: 0 }, { unitPrice: Infinity }, { allowedColors: ["Blue"] }] satisfies Partial<EstimatorMaterial>[])("rejects stale-role, unavailable, or invalid panel catalogs: %j", (override) => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial(override)], spandrelTakeoffs: [spandrelTakeoff({ selectedColor: "Red" })] })).toThrow();
  });
  it.each([{ category: "ACCESSORIES" }, { profile: null }, { profile: "SPANDREL_PANEL" }, { unitType: "METER" },
    { ffdEligible: true }, { availability: "UNAVAILABLE" }, { unitPrice: 0 }, { allowedColors: ["Blue"] }] satisfies Partial<EstimatorMaterial>[])("rejects wrong-role/unavailable moulding catalogs: %j", (override) => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial(override)],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding", selectedColor: "Red" } })] })).toThrow();
  });
  it("rejects stale panel and moulding identities", () => {
    expect(() => calculateEstimate({ materials: [], deckingTakeoffs: [deckingTakeoff()] })).toThrow("no longer exists");
    expect(() => calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "gone" } })] })).toThrow("no longer exists");
  });
  it("rejects stale colors when a new panel or moulding catalog has no color options", () => {
    expect(() => calculateEstimate({ materials: [deckingMaterial()], deckingTakeoffs: [deckingTakeoff({ selectedColor: "Red" })] })).toThrow("allowed color");
    expect(() => calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial()],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding", selectedColor: "Red" } })] })).toThrow("allowed color");
  });
  it.each([{ id: "" }, { label: "" }, { label: "bad\nlabel" }])("rejects invalid saved identities: %j", (override) => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff(override)] })).toThrow();
  });
  it("rejects duplicate takeoff IDs", () => {
    expect(() => calculateEstimate({ materials: [deckingMaterial()], deckingTakeoffs: [deckingTakeoff(), deckingTakeoff()] })).toThrow("unique");
  });
  it("rejects a moulding contingency without putting it through gutter calculations", () => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial()],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })],
      contingencies: [{ materialId: "moulding", extraStockPieces: 1 }] })).toThrow("exact material and color run group");
  });
  it("rejects unsafe count, single-takeoff meters, and aggregate section meters before work", () => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial({ effectiveCoverage: 0.001 })],
      spandrelTakeoffs: [spandrelTakeoff({ widthM: 500 })] })).toThrow("Panel count");
    const material = deckingMaterial({ effectiveCoverage: 0.001 });
    expect(() => calculateEstimate({ materials: [material], deckingTakeoffs: [deckingTakeoff({ widthM: 100, panelLengthM: 100 })] })).toThrow("billing quantity");
    const input = { deckingTakeoffs: ["a", "b"].map((id) => deckingTakeoff({ id, widthM: 10, panelLengthM: 60 })) };
    expect(() => assertEstimatorWorkload(input, [material])).toThrow("Combined panel requirements");
  });
  it.each([limits.totalAmount + 1, 1e308])("rejects unsafe panel amounts at rate %s", (unitPrice) => {
    expect(() => calculateEstimate({ materials: [deckingMaterial({ unitPrice })], deckingTakeoffs: [deckingTakeoff()] })).toThrow("supported POS amount limit");
  });
  it("rejects unsafe moulding amounts and empty calculations", () => {
    expect(() => calculateEstimate({ materials: [spandrelMaterial(), mouldingMaterial({ unitPrice: 1e308 })],
      spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })] })).toThrow("supported POS amount limit");
    expect(() => calculateEstimate({ materials: [] })).toThrow("total must be positive");
  });
  it("rejects an excessive grand total when individual panel sources fit", () => {
    const unitPrice = limits.totalAmount / 2;
    expect(() => calculateEstimate({ materials: [spandrelMaterial({ unitPrice }), deckingMaterial({ unitPrice })],
      spandrelTakeoffs: [spandrelTakeoff({ widthM: 0.14, panelLengthM: 1.1 })],
      deckingTakeoffs: [deckingTakeoff({ widthM: 1, panelLengthM: 1.1 })] })).toThrow("supported POS amount limit");
  });
});
