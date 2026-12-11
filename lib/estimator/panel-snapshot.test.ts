import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./calculate-estimate";
import { calculateMouldingDimensions, calculatePanelDimensions } from "./panel-precision";
import { savedPanelCalculationResults } from "./panel-snapshot";
import { ESTIMATOR_SNAPSHOT_VERSION, LEGACY_ESTIMATOR_SNAPSHOT_VERSIONS,
  NEXT_ESTIMATOR_SNAPSHOT_VERSION, isSupportedEstimatorSnapshotVersion } from "./snapshot-versions";
import { estimatorMaterial } from "./test-fixtures";
import type { NextCalculationSnapshot } from "./types";

const spandrel = { id: "ceiling", label: "Ceiling", kind: "SPANDREL" as const, materialId: "spandrel", selectedColor: "Red",
  calculationMethod: "PANEL_COVERAGE_CEILING" as const, ...calculatePanelDimensions(72, 0.6, 0.14) };
const moulding = { sourceTakeoffId: "ceiling", sourceTakeoffLabel: "Ceiling", materialId: "moulding",
  calculationMethod: "PERIMETER_PIECE_CEILING" as const, ...calculateMouldingDimensions(72, 0.6, 2250) };
const deck = { id: "deck", label: "Deck", kind: "DECKING" as const, materialId: "deck",
  calculationMethod: "PANEL_COVERAGE_CEILING" as const, ...calculatePanelDimensions(10, 6, 0.46) };
const saved = (): NextCalculationSnapshot => ({ snapshotVersion: NEXT_ESTIMATOR_SNAPSHOT_VERSION,
  algorithm: { name: "FIRST_FIT_DECREASING", version: "1.0.0", scope: "GUTTER_GROUPS" },
  materials: [], roofTakeoffs: [], fixedRuns: [], contingencies: [], roofResults: [], groupPlans: [], commercialLines: [], warnings: [],
  spandrelTakeoffs: [{ id: "ceiling", label: "Ceiling", kind: "SPANDREL", materialId: "spandrel", selectedColor: "Red", widthM: 72, panelLengthM: 0.6,
    moulding: { materialId: "moulding" } }],
  deckingTakeoffs: [{ id: "deck", label: "Deck", kind: "DECKING", materialId: "deck", widthM: 10, panelLengthM: 6 }],
  spandrelResults: [spandrel], mouldingResults: [moulding], deckingResults: [deck],
  totals: { roofSubtotal: 0, fixedRunSubtotal: 0, spandrelSubtotal: 0, mouldingSubtotal: 0, deckingSubtotal: 0, manualAddOnSubtotal: 0, totalAmount: 0 } });
const empty = { spandrelResults: [], deckingResults: [], mouldingResults: [] };

it("reads legacy 2.25 m evidence and configured divisors independently of current catalog values", () => {
  const historical = saved();
  expect(savedPanelCalculationResults(historical).mouldingResults).toEqual([moulding]);
  const configured = { ...moulding, ...calculateMouldingDimensions(72, 0.6, 2000) };
  expect(savedPanelCalculationResults({ ...historical, mouldingResults: [configured],
    materials: [{ ...estimatorMaterial(), id: "moulding", mouldingUsableLengthMm: 2440 }] }).mouldingResults).toEqual([configured]);
});

describe("next calculation snapshot compatibility", () => {
  it("emits 1.5.0 with per-result methods and gutter-only FFD while supporting 1.4.0", () => {
    expect(ESTIMATOR_SNAPSHOT_VERSION).toBe("1.5.0");
    const current = calculateEstimate({ materials: [estimatorMaterial({ id: "gutter" })], fixedRuns: [{ id: "run", label: "Run", materialId: "gutter", lengthMm: 1000, quantity: 1 }] });
    expect(current.snapshot.snapshotVersion).toBe("1.5.0");
    expect(current.snapshot.spandrelResults).toEqual([]);
    expect(current.snapshot.deckingResults).toEqual([]);
    expect(current.snapshot.mouldingResults).toEqual([]);
    expect(current.snapshot.algorithm.scope).toBe("GUTTER_GROUPS");
    expect(current.snapshot.groupPlans[0].calculationMethod).toBe("FIRST_FIT_DECREASING");
    expect(saved().algorithm.scope).toBe("GUTTER_GROUPS");
    expect(savedPanelCalculationResults(saved())).toEqual({ spandrelResults: [spandrel], deckingResults: [deck], mouldingResults: [moulding] });
    expect(isSupportedEstimatorSnapshotVersion("1.4.0")).toBe(true);
    expect(isSupportedEstimatorSnapshotVersion("1.5.0")).toBe(true);
  });

  it.each(LEGACY_ESTIMATOR_SNAPSHOT_VERSIONS)("reads %s with empty new sections even if stray fields exist", (snapshotVersion) => {
    expect(savedPanelCalculationResults({ ...saved(), snapshotVersion })).toEqual(empty);
    expect(isSupportedEstimatorSnapshotVersion(snapshotVersion)).toBe(true);
  });

  it.each([undefined, null, {}, { snapshotVersion: "1.6.0" }, { snapshotVersion: 1.5 }])("does not infer missing sections or accept unknown versions: %j", (value) => {
    expect(savedPanelCalculationResults(value)).toEqual(empty);
  });

  it("validates saved evidence without current material data and makes immutable copies", () => {
    const input = { ...saved(), materials: [{ id: "spandrel", effectiveCoverage: 1, unitPrice: 999 }] };
    const before = JSON.stringify(input);
    const parsed = savedPanelCalculationResults(input);
    expect(parsed.spandrelResults[0]).toMatchObject({ panelCount: 515, totalLinearMeters: 309, effectiveCoverageM: 0.14 });
    expect(JSON.stringify(input)).toBe(before);
    expect(parsed.spandrelResults[0]).not.toBe(spandrel);
    expect(Object.isFrozen(parsed.spandrelResults[0])).toBe(true);
    expect(Object.isFrozen(parsed.spandrelResults)).toBe(true);
  });

  it.each([{ calculationMethod: "FIRST_FIT_DECREASING" }, { panelCount: 514 }, { totalLinearMeters: 309.001 },
    { effectiveCoverageM: 0.1401 }, { kind: "DECKING" }, { selectedColor: "bad\ncolor" }])("rejects corrupt or FFD-attributed panel evidence: %j", (change) => {
    expect(savedPanelCalculationResults({ ...saved(), spandrelResults: [{ ...spandrel, ...change }] })).toMatchObject({ spandrelResults: [], mouldingResults: [] });
  });

  it.each([{ calculationMethod: "FIRST_FIT_DECREASING" }, { sourceTakeoffId: "other" }, { widthM: 73 },
    { usableLengthM: 2.44 }, { pieceCount: 64 }, { perimeterM: 145.201 }])("rejects corrupt moulding associations/calculations: %j", (change) => {
    expect(savedPanelCalculationResults({ ...saved(), mouldingResults: [{ ...moulding, ...change }] }).mouldingResults).toEqual([]);
  });

  it("rejects repeated takeoff IDs and does not invent omitted mouldings", () => {
    expect(savedPanelCalculationResults({ ...saved(), spandrelResults: [spandrel, spandrel] }).spandrelResults).toEqual([]);
    expect(savedPanelCalculationResults({ ...saved(), mouldingResults: [moulding, moulding] }).mouldingResults).toEqual([]);
    expect(savedPanelCalculationResults({ ...saved(), mouldingResults: undefined }).mouldingResults).toEqual([]);
  });
});
