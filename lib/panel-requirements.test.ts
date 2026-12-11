import { describe, expect, it } from "vitest";
import { calculatePanelDimensions } from "./estimator/panel-precision";
import { ESTIMATOR_LIMITS as limits } from "./estimator/limits";
import type { PanelTakeoffResult } from "./estimator/types";
import { formatPanelRequirement, panelRequirementSnapshot, parsePanelRequirementSnapshot } from "./panel-requirements";

const result = (id = "front", width = 10, length = 6): PanelTakeoffResult => ({ id, label: id, materialId: "deck",
  selectedColor: "Red", kind: "DECKING", calculationMethod: "PANEL_COVERAGE_CEILING", ...calculatePanelDimensions(width, length, 1) });
const snapshot = () => panelRequirementSnapshot([result(), result("rear", 5, 4)]);
const line = { materialId: "deck", selectedColor: " red ", quantity: 80, unitTypeSnapshot: "METER" };

describe("versioned panel requirements", () => {
  it("retains individual batches and authoritative fractional billing meters", () => {
    const saved = snapshot();
    expect(saved).toMatchObject({ version: 1, kind: "DECKING", totalPanelCount: 15, totalLinearMeters: 80,
      batches: [{ sourceTakeoffId: "front", panelCount: 10, panelLengthM: 6, totalLinearMeters: 60 },
        { sourceTakeoffId: "rear", panelCount: 5, panelLengthM: 4, totalLinearMeters: 20 }] });
    expect(formatPanelRequirement(saved)).toEqual({ physicalQuantityText: "15 panels", lengthText: "10 × 6 m; 5 × 4 m", billingQuantityText: "80 linear meters billed" });
    const fractional = panelRequirementSnapshot([result("one", 1, 0.1), result("two", 1, 0.2)]);
    expect(fractional.totalLinearMeters).toBe(0.3);
    expect(formatPanelRequirement(fractional).billingQuantityText).toBe("0.3 linear meters billed");
  });

  it("makes immutable defensive copies and excludes unknown fields", () => {
    const original = snapshot();
    const input = { ...original, batches: original.batches.map((batch) => ({ ...batch })) };
    const saved = parsePanelRequirementSnapshot({ ...input, extra: "ignored" }, line)!;
    input.batches[0] = { ...input.batches[0], panelLengthM: 99 };
    expect(saved.batches[0].panelLengthM).toBe(6);
    expect(saved).not.toHaveProperty("extra");
    expect(Object.isFrozen(saved)).toBe(true);
    expect(Object.isFrozen(saved.batches)).toBe(true);
    expect(Object.isFrozen(saved.batches[0])).toBe(true);
  });

  it("merges normalized colors while rejecting mixed identities or repeated takeoffs", () => {
    expect(panelRequirementSnapshot([result(), { ...result("rear"), selectedColor: " red " }]).totalPanelCount).toBe(20);
    for (const change of [{ materialId: "other" }, { selectedColor: "Blue" }, { kind: "SPANDREL" as const }]) {
      expect(() => panelRequirementSnapshot([result(), { ...result("rear"), ...change }])).toThrow("share one kind");
    }
    expect(() => panelRequirementSnapshot([result(), result()])).toThrow("valid identities");
    expect(() => panelRequirementSnapshot([])).toThrow();
    expect(() => panelRequirementSnapshot(Array.from({ length: limits.panelTakeoffs + 1 }, (_, i) => result(String(i))))).toThrow();
  });

  it.each([
    { version: 2 }, { kind: "ROOF" }, { materialId: "other" }, { selectedColor: "Blue" },
    { totalPanelCount: 14 }, { totalPanelCount: Number.MAX_SAFE_INTEGER }, { totalLinearMeters: 79.999 },
    { totalLinearMeters: Infinity }, { batches: [] }, { batches: Array(limits.panelTakeoffs + 1).fill(null) },
  ])("rejects incompatible or conflicting JSON: %j", (change) => {
    expect(parsePanelRequirementSnapshot({ ...snapshot(), ...change }, line)).toBeNull();
  });

  it.each([
    { sourceTakeoffId: "" }, { sourceTakeoffId: "x".repeat(limits.id + 1) }, { sourceTakeoffLabel: "bad\nlabel" },
    { panelCount: 10.5 }, { panelCount: 0 }, { panelCount: limits.panelCount + 1 },
    { panelLengthM: 6.0001 }, { panelLengthM: 100.001 }, { totalLinearMeters: 59.999 },
  ])("rejects invalid physical batches: %j", (change) => {
    const saved = snapshot();
    expect(parsePanelRequirementSnapshot({ ...saved, batches: [{ ...saved.batches[0], ...change }, saved.batches[1]] }, line)).toBeNull();
  });

  it("requires saved unit, material/color, kind and billing agreement without catalog reconstruction", () => {
    const saved = snapshot();
    expect(parsePanelRequirementSnapshot(saved, line)).toEqual(saved);
    expect(parsePanelRequirementSnapshot(saved, { ...line, unitTypeSnapshot: "PIECE", material: { unitType: "METER" } })).toBeNull();
    expect(parsePanelRequirementSnapshot(saved, { ...line, materialId: "other" })).toBeNull();
    expect(parsePanelRequirementSnapshot(saved, { ...line, selectedColor: "Blue" })).toBeNull();
    expect(parsePanelRequirementSnapshot(saved, { ...line, kind: "SPANDREL" })).toBeNull();
    expect(parsePanelRequirementSnapshot(saved, { ...line, quantity: 80.0001 })).toBeNull();
    expect(parsePanelRequirementSnapshot(null, line)).toBeNull();
  });
});
