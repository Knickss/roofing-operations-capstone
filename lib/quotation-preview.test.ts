import { describe, expect, it } from "vitest";
import {
  ESTIMATOR_ALGORITHM,
  ESTIMATOR_ALGORITHM_VERSION,
  ESTIMATOR_SNAPSHOT_VERSION,
  type CalculationSnapshot,
  type RoofInput,
  type RoofResult,
} from "@/lib/estimator/types";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import {
  buildPreviewRoofAudits,
  buildQuotationPreviewMeasurements,
  formatRoofPitchDisplay,
  installedRunMeters,
} from "./quotation-preview";

const roofMaterial = estimatorMaterial({
  id: "roof-1",
  name: "Metal Roof Rib-Type 0.40mm",
  sku: "ROOF-040-STD",
  unitType: "METER",
  category: "ROOFING",
  effectiveCoverage: 1.06,
  ffdEligible: false,
});

const gutterMaterial = estimatorMaterial({
  id: "gutter-1",
  name: "Gutter/Flashing ST304-Smoke 0.40mm 24\" × 8'",
  sku: "GUT-ST304-040-24",
});

function roofInput(overrides: Partial<RoofInput> = {}): RoofInput {
  return {
    id: "roof-takeoff-1",
    label: "Roof takeoff 1",
    materialId: roofMaterial.id,
    widthM: 8,
    lengthM: 8,
    pitchDegrees: 15,
    lengthMode: "HORIZONTAL_RUN",
    selectedColor: "Brown",
    ...overrides,
  };
}

function roofResult(overrides: Partial<RoofResult> = {}): RoofResult {
  return {
    id: "roof-takeoff-1",
    label: "Roof takeoff 1",
    materialId: roofMaterial.id,
    selectedColor: "Brown",
    widthM: 8,
    inputLengthM: 8,
    pitchDegrees: 15,
    lengthMode: "HORIZONTAL_RUN",
    effectiveCoverageM: 1.06,
    rows: 8,
    sheetLengthM: 8.282,
    totalLinearMeters: 66.258,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<CalculationSnapshot> = {},
): CalculationSnapshot {
  return {
    snapshotVersion: ESTIMATOR_SNAPSHOT_VERSION,
    algorithm: {
      name: ESTIMATOR_ALGORITHM,
      version: ESTIMATOR_ALGORITHM_VERSION,
    },
    materials: [roofMaterial, gutterMaterial],
    roofTakeoffs: [roofInput()],
    fixedRuns: [],
    contingencies: [],
    roofResults: [roofResult()],
    groupPlans: [],
    commercialLines: [],
    warnings: [],
    totals: {
      roofSubtotal: 0,
      fixedRunSubtotal: 0,
      totalAmount: 0,
    },
    ...overrides,
  };
}

describe("formatRoofPitchDisplay", () => {
  it("shows entered pitch for a horizontal-run takeoff", () => {
    expect(formatRoofPitchDisplay("HORIZONTAL_RUN", 15)).toEqual({
      label: "Roof pitch",
      value: "15°",
    });
  });

  it("does not present pitch as used for measured slope length", () => {
    expect(formatRoofPitchDisplay("SLOPE_LENGTH", 15)).toEqual({
      label: "Pitch adjustment",
      value: "Not applied",
    });
  });
});

describe("buildQuotationPreviewMeasurements", () => {
  it("lists each saved gutter run with length, quantity, and installed total", () => {
    const measurements = buildQuotationPreviewMeasurements({
      gutterRun: 14,
      calculationSnapshot: snapshot({
        fixedRuns: [
          {
            id: "run-1",
            label: "Run 1",
            materialId: gutterMaterial.id,
            lengthMm: 4000,
            quantity: 1,
          },
          {
            id: "run-2",
            label: "Run 2",
            materialId: gutterMaterial.id,
            lengthMm: 4000,
            quantity: 1,
          },
          {
            id: "run-3",
            label: "Run 3",
            materialId: gutterMaterial.id,
            lengthMm: 3000,
            quantity: 1,
          },
          {
            id: "run-4",
            label: "Run 4",
            materialId: gutterMaterial.id,
            lengthMm: 3000,
            quantity: 1,
          },
        ],
      }),
    });

    expect(measurements.usesLegacyGutterAggregate).toBe(false);
    expect(measurements.gutterRuns).toHaveLength(4);
    expect(measurements.gutterRuns.map((run) => run.label)).toEqual([
      "Run 1",
      "Run 2",
      "Run 3",
      "Run 4",
    ]);
    expect(measurements.gutterRuns[0]).toMatchObject({
      materialName: gutterMaterial.name,
      sku: gutterMaterial.sku,
      lengthM: 4,
      quantity: 1,
      installedTotalM: 4,
    });
    expect(measurements.totalInstalledRunM).toBe(14);
  });

  it("falls back to the stored aggregate when no saved fixed runs exist", () => {
    const measurements = buildQuotationPreviewMeasurements({
      gutterRun: 14,
      calculationSnapshot: snapshot(),
    });

    expect(measurements.gutterRuns).toEqual([]);
    expect(measurements.usesLegacyGutterAggregate).toBe(true);
    expect(measurements.totalInstalledRunM).toBe(14);
  });

  it("resolves roof product details and slope-length pitch semantics", () => {
    const measurements = buildQuotationPreviewMeasurements({
      gutterRun: 0,
      calculationSnapshot: snapshot({
        roofTakeoffs: [
          roofInput({
            lengthMode: "SLOPE_LENGTH",
            pitchDegrees: 0,
          }),
        ],
      }),
    });

    expect(measurements.roofTakeoffs[0]).toMatchObject({
      materialName: roofMaterial.name,
      selectedColor: "Brown",
      lengthInputLabel: "Measured slope length",
      lengthModeLabel: "Measured slope length",
      pitchLabel: "Pitch adjustment",
      pitchValue: "Not applied",
    });
  });

  it("uses an unknown-material fallback when the snapshot catalog is missing", () => {
    const measurements = buildQuotationPreviewMeasurements({
      gutterRun: 4,
      calculationSnapshot: snapshot({
        materials: [],
        fixedRuns: [
          {
            id: "run-1",
            label: "Run 1",
            materialId: "missing",
            lengthMm: 4000,
            quantity: 1,
          },
        ],
      }),
    });

    expect(measurements.roofTakeoffs[0]?.materialName).toBe("Unknown material");
    expect(measurements.gutterRuns[0]?.materialName).toBe("Unknown material");
  });
});

describe("buildPreviewRoofAudits", () => {
  it("includes product, length mode, and pitch status for a roof audit", () => {
    const audits = buildPreviewRoofAudits(
      snapshot({
        roofResults: [
          roofResult({
            lengthMode: "SLOPE_LENGTH",
            pitchDegrees: 0,
            sheetLengthM: 8,
            totalLinearMeters: 64,
          }),
        ],
      }),
    );

    expect(audits[0]).toMatchObject({
      materialName: roofMaterial.name,
      selectedColor: "Brown",
      roundingNote: null,
    });
    expect(audits[0]?.metrics).toEqual(
      expect.arrayContaining([
        { label: "Length mode", value: "Measured slope length" },
        { label: "Measured slope length", value: "8 m" },
        { label: "Pitch adjustment", value: "Not applied" },
        { label: "Required roof sheets (saved estimate)", value: "8 sheets × 8 m each" },
        { label: "Effective coverage", value: "1.06 m" },
      ]),
    );
  });

  it("keeps three decimal places for sheet length and total linear meters", () => {
    const audits = buildPreviewRoofAudits(snapshot());

    expect(audits[0]?.roundingNote).toBe("Lengths are displayed to three decimals; billing uses the saved total linear meters.");
    expect(audits[0]?.metrics.some((metric) => metric.label === "Rounding")).toBe(false);
    expect(audits[0]?.metrics).toEqual(
      expect.arrayContaining([
        { label: "Sheet length", value: "8.282 m" },
        { label: "Billing quantity", value: "66.258 linear meters" },
      ]),
    );
  });
});

describe("installedRunMeters", () => {
  it("multiplies saved length by quantity", () => {
    expect(installedRunMeters(4000, 2)).toBe(8);
  });
});
