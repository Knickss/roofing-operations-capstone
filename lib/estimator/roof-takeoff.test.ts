import { describe, expect, it } from "vitest";
import { calculateRoofTakeoff } from "./roof-takeoff";
import { estimatorMaterial } from "./test-fixtures";
import { EstimatorValidationError, type RoofInput } from "./types";

const roofMaterial = estimatorMaterial({
  id: "roof-1",
  name: "RIBTYPE Roof Sheet",
  unitType: "METER",
  category: "ROOFING",
  effectiveCoverage: 1.06,
  stockLengthMm: null,
  overlapMm: null,
  minimumReusableOffcutMm: null,
  ffdEligible: false,
});

function roof(overrides: Partial<RoofInput> = {}): RoofInput {
  return {
    id: "roof-takeoff-1",
    label: "Roof takeoff 1",
    materialId: roofMaterial.id,
    widthM: 14,
    lengthM: 6,
    pitchDegrees: 30,
    lengthMode: "SLOPE_LENGTH",
    ...overrides,
  };
}

describe("calculateRoofTakeoff", () => {
  it("does not pitch-adjust an already measured slope length", () => {
    expect(calculateRoofTakeoff(roof(), roofMaterial)).toMatchObject({
      rows: 14,
      sheetLengthM: 6,
      totalLinearMeters: 84,
    });
  });

  it("pitch-adjusts a horizontal run and rounds deterministically", () => {
    expect(
      calculateRoofTakeoff(
        roof({ lengthMode: "HORIZONTAL_RUN" }),
        roofMaterial,
      ),
    ).toMatchObject({
      rows: 14,
      sheetLengthM: 6.928,
      totalLinearMeters: 96.995,
    });
  });

  it("applies no automatic 10 percent waste factor", () => {
    const result = calculateRoofTakeoff(
      roof({ pitchDegrees: 0 }),
      roofMaterial,
    );

    expect(result.totalLinearMeters).toBe(84);
    expect(result.totalLinearMeters).not.toBe(92.4);
  });

  it("requires stored effective coverage", () => {
    expect(() =>
      calculateRoofTakeoff(
        roof(),
        estimatorMaterial({
          ...roofMaterial,
          effectiveCoverage: null,
        }),
      ),
    ).toThrow(EstimatorValidationError);
  });

  it.each([
    { widthM: 0 },
    { lengthM: Number.POSITIVE_INFINITY },
    { pitchDegrees: -1 },
    { pitchDegrees: 89 },
  ])("rejects unsafe roof input %#", (override) => {
    expect(() =>
      calculateRoofTakeoff(roof(override), roofMaterial),
    ).toThrow(EstimatorValidationError);
  });
});
