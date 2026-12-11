import { describe, expect, it } from "vitest";
import { panelCutsSnapshot } from "../direct-panel-requirements";
import { createCommercialSourceSnapshot } from "../estimator/commercial-source";
import { calculatePanelDimensions } from "../estimator/panel-precision";
import type { PanelTakeoffResult } from "../estimator/types";
import { panelRequirementSnapshot, parsePanelRequirementSnapshot } from "../panel-requirements";
import { parseRoofSheetSnapshot, roofingCutsSnapshot } from "../roof-sheet-requirements";
import { readSaleItemOrder } from "./item-order";

const deck = { id: "deck", category: "STEEL_DECKING", unitType: "METER" };
const snapshot = () => panelCutsSnapshot(deck, "Red", [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }]);
const line = { materialId: "deck", selectedColor: " red ", quantity: 80, unitTypeSnapshot: "METER" };

describe("direct and historical frozen panel readers", () => {
  it.each(["SPANDREL", "STEEL_DECKING"])("reads direct %s evidence with no quotation source or calculation metadata", (category) => {
    const panel = panelCutsSnapshot({ ...deck, category }, "Red", [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }]);
    for (const commercialSourceSnapshot of [undefined, null]) {
      const order = readSaleItemOrder({ ...line, panelRequirementSnapshot: JSON.parse(JSON.stringify(panel)), commercialSourceSnapshot });
      expect(order).toEqual({ panelRequirementSnapshot: panel, commercialSourceSnapshot: null, panelDetailsMissing: false });
      expect(order.panelRequirementSnapshot?.batches.map((batch) => batch.sourceTakeoffLabel)).toEqual(["Length group 1", "Length group 2"]);
    }
  });

  it("keeps all 32 direct groups, with distinct deterministic batch IDs", () => {
    const groups = Array.from({ length: 32 }, (_, i) => ({ panelCount: i + 1, panelLengthM: (i + 1) / 1000 }));
    const panel = panelCutsSnapshot(deck, null, groups);
    const order = readSaleItemOrder({ materialId: "deck", selectedColor: null, quantity: panel.totalLinearMeters,
      unitTypeSnapshot: "METER", panelRequirementSnapshot: panel });
    expect(order.panelRequirementSnapshot).toEqual(panel);
    expect(new Set(order.panelRequirementSnapshot?.batches.map((batch) => batch.sourceTakeoffId)).size).toBe(32);
    expect(order.panelRequirementSnapshot?.batches.map(({ panelCount, panelLengthM }) => ({ panelCount, panelLengthM }))).toEqual(groups);
  });

  it.each([{ materialId: "other" }, { selectedColor: "Blue" }, { quantity: 79.999 },
    { kind: "SPANDREL" as const }, { unitTypeSnapshot: "PIECE" }])("rejects identity, color, kind, unit or quantity mismatches: %j", (change) => {
    const order = readSaleItemOrder({ ...line, ...change, panelRequirementSnapshot: snapshot() });
    expect(order.panelRequirementSnapshot).toBeNull();
    expect(order.panelDetailsMissing).toBe(true);
  });

  it.each([0, 2, "1", undefined])("marks unsupported panel version %j as missing evidence", (version) => {
    const order = readSaleItemOrder({ ...line, panelRequirementSnapshot: { ...snapshot(), version } });
    expect(order).toEqual({ panelRequirementSnapshot: null, commercialSourceSnapshot: null, panelDetailsMissing: true });
  });

  it("never reconstructs direct evidence using today's category or unit", () => {
    expect(readSaleItemOrder({ ...line, panelRequirementSnapshot: snapshot(), material: { unitType: "PIECE" } }).panelRequirementSnapshot).toEqual(snapshot());
    expect(readSaleItemOrder({ ...line, unitTypeSnapshot: undefined, material: { unitType: "METER" },
      panelRequirementSnapshot: snapshot() }).panelRequirementSnapshot).toBeNull();
    expect(readSaleItemOrder({ ...line, material: { unitType: "METER" } })).toEqual({
      panelRequirementSnapshot: null, commercialSourceSnapshot: null, panelDetailsMissing: false });
    expect(readSaleItemOrder({ ...line, panelDetailsMissing: true }).panelDetailsMissing).toBe(true);
  });

  it.each(["SPANDREL", "DECKING"] as const)("preserves calculated %s snapshots and their source associations", (kind) => {
    const results: PanelTakeoffResult[] = [
      { id: "front", label: "Front", materialId: "deck", selectedColor: "Red", kind,
        calculationMethod: "PANEL_COVERAGE_CEILING", ...calculatePanelDimensions(10, 6, 1) },
      { id: "rear", label: "Rear", materialId: "deck", selectedColor: "Red", kind,
        calculationMethod: "PANEL_COVERAGE_CEILING", ...calculatePanelDimensions(5, 4, 1) },
    ];
    const panel = panelRequirementSnapshot(results);
    const source = createCommercialSourceSnapshot(kind === "SPANDREL" ? "SPANDREL_TAKEOFF" : "DECKING_TAKEOFF",
      "deck", "Red", results.map((result) => result.id));
    expect(readSaleItemOrder({ ...line, panelRequirementSnapshot: panel, commercialSourceSnapshot: source })).toEqual({
      panelRequirementSnapshot: panel, commercialSourceSnapshot: source, panelDetailsMissing: false });
    for (const sourceTakeoffIds of [["front"], ["front", "wrong"]]) {
      expect(readSaleItemOrder({ ...line, panelRequirementSnapshot: panel,
        commercialSourceSnapshot: { ...source, sourceTakeoffIds } }).panelDetailsMissing).toBe(true);
    }
    expect(readSaleItemOrder({ ...line, commercialSourceSnapshot: source }).panelDetailsMissing).toBe(true);
  });

  it("preserves roofing feet evidence and keeps the roof/panel contracts distinct", () => {
    const roof = roofingCutsSnapshot("roof", "Red", [{ sheetCount: 10, length: 12, lengthUnit: "FOOT" }]);
    const roofLine = { ...line, materialId: "roof", quantity: roof.totalLinearMeters };
    expect(parseRoofSheetSnapshot(roof, roofLine)).toEqual(roof);
    expect(parsePanelRequirementSnapshot(roof, roofLine)).toBeNull();
    expect(parseRoofSheetSnapshot(snapshot(), line)).toBeNull();
    expect(readSaleItemOrder(roofLine)).toEqual({ panelRequirementSnapshot: null,
      commercialSourceSnapshot: null, panelDetailsMissing: false });
  });
});
