import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./calculate-estimate";
import { assertEstimatorNumericBounds } from "./numeric-bounds";
import { estimatorMaterial } from "./test-fixtures";
import { assertEstimatorWorkload } from "./workload";
import type { EstimatorRequestInput } from "./request";

const roofMaterial = estimatorMaterial({ id: "roof", category: "ROOFING", unitType: "METER", effectiveCoverage: 0.8, ffdEligible: false });
const gutter = estimatorMaterial({ id: "gutter" });
const hardware = estimatorMaterial({ id: "hardware", category: "HARDWARE", unitType: "BOX", ffdEligible: false });
const roof = { id: "roof-1", label: "Roof", materialId: roofMaterial.id, widthM: 500, lengthM: 100, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" as const };
const run = { id: "run-1", label: "Run", materialId: gutter.id, lengthMm: 1_000_000, quantity: 1 };
const materials = [roofMaterial, gutter, hardware];

describe("study numeric bounds", () => {
  it("accepts every inclusive field maximum without changing quantities or measurements", () => {
    const input: EstimatorRequestInput = { roofTakeoffs: [roof], fixedRuns: [run],
      contingencies: [{ materialId: gutter.id, extraStockPieces: 1000 }],
      manualAddOns: [{ id: "add-on", materialId: hardware.id, quantity: 10000 }] };
    const before = JSON.stringify(input);
    assertEstimatorWorkload(input, materials);
    const result = calculateEstimate({ ...input, materials });
    expect(result.roofTakeoffs[0]).toMatchObject({ widthM: 500, sheetLengthM: 100 });
    expect(result.groupPlans[0].cuts).toHaveLength(445);
    expect(result.commercialLines.find((line) => line.source === "MANUAL_ADD_ON")?.quantity).toBe(10000);
    expect(JSON.stringify(input)).toBe(before);
  });

  it.each([
    [{ roofTakeoffs: [{ ...roof, widthM: 500.001 }] }, "roofTakeoffs[0].widthM"],
    [{ roofTakeoffs: [{ ...roof, lengthM: 100.0001 }] }, "roofTakeoffs[0].lengthM"],
    [{ roofTakeoffs: [{ ...roof, widthM: 1000000, lengthM: 1000000 }] }, "roofTakeoffs[0].widthM"],
    [{ roofTakeoffs: [{ ...roof, lengthM: 100, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }] }, "roofTakeoffs[0].lengthM"],
    [{ roofTakeoffs: [{ ...roof, lengthM: 50.0001, pitchDegrees: 60, lengthMode: "HORIZONTAL_RUN" }] }, "roofTakeoffs[0].lengthM"],
    [{ fixedRuns: [{ ...run, lengthMm: 1000001 }] }, "fixedRuns[0].lengthMm"],
    [{ contingencies: [{ materialId: gutter.id, extraStockPieces: 1001 }] }, "contingencies[0].extraStockPieces"],
    [{ manualAddOns: [{ id: "add-on", materialId: hardware.id, quantity: 10001 }] }, "manualAddOns[0].quantity"],
  ] satisfies [EstimatorRequestInput, string][])("rejects excessive input before work and reports its field: %j", (input, field) => {
    expect(() => assertEstimatorWorkload(input, materials)).toThrow();
    try { assertEstimatorNumericBounds(input); } catch (error) {
      expect(error).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ field })]) });
    }
  });

  it("uses unrounded derived roof length and keeps the slope-mode pitch behavior", () => {
    expect(() => assertEstimatorNumericBounds({ roofTakeoffs: [{ ...roof, lengthM: 50, pitchDegrees: 60, lengthMode: "HORIZONTAL_RUN" }] })).not.toThrow();
    expect(() => assertEstimatorNumericBounds({ roofTakeoffs: [{ ...roof, pitchDegrees: 88.999 }] })).not.toThrow();
  });

  it("still rejects the combined cut budget when individual numeric fields fit", () => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, quantity: 12 }] }, materials)).toThrow("5000 total fixed-run cuts");
  });

  it.each([Number.MAX_SAFE_INTEGER / 100 + 1, 1e308])("rejects invalid or excessive calculated amounts: %s", (unitPrice) => {
    expect(() => calculateEstimate({ materials: [estimatorMaterial({ ...gutter, unitPrice })],
      fixedRuns: [{ ...run, lengthMm: 2440, quantity: 2 }] })).toThrow("supported POS amount limit");
  });

  it("accepts the existing POS ceiling and rejects a total rounded to zero", () => {
    const single = { ...run, lengthMm: 2440 };
    expect(calculateEstimate({ materials: [estimatorMaterial({ ...gutter, unitPrice: Number.MAX_SAFE_INTEGER / 100 })], fixedRuns: [single] }).totals.totalAmount).toBe(Number.MAX_SAFE_INTEGER / 100);
    expect(() => calculateEstimate({ materials: [estimatorMaterial({ ...gutter, unitPrice: 0.001 })], fixedRuns: [single] })).toThrow("total must be positive");
  });
});
