import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./calculate-estimate";
import { estimatorMaterial } from "./test-fixtures";
import {
  ESTIMATOR_ALGORITHM,
  ESTIMATOR_ALGORITHM_VERSION,
  ESTIMATOR_SNAPSHOT_VERSION,
  EstimatorValidationError,
  type EstimateInput,
  type FixedRunInput,
} from "./types";

function fixedRun(
  id: string,
  lengthMm: number,
  overrides: Partial<FixedRunInput> = {},
): FixedRunInput {
  return {
    id,
    label: `Run ${id}`,
    materialId: "gutter-1",
    lengthMm,
    quantity: 1,
    ...overrides,
  };
}

const gutter = estimatorMaterial({
  id: "gutter-1",
  name: "Box Gutter",
  allowedColors: ["Red", "Blue"],
});

describe("calculateEstimate", () => {
  it("uses shared half-cent rounding without changing roof billing metres", () => {
    const roof = estimatorMaterial({ id: "roof", category: "ROOFING", unitType: "METER",
      effectiveCoverage: 1.06, unitPrice: 399.99, ffdEligible: false });
    const result = calculateEstimate({ materials: [roof], roofTakeoffs: [{
      id: "roof-takeoff", label: "Roof", materialId: roof.id,
      widthM: 10.6, lengthM: 4.35, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH",
    }] });
    expect(result.roofTakeoffs[0]).toMatchObject({ rows: 10, sheetLengthM: 4.35, totalLinearMeters: 43.5 });
    expect(result.commercialLines[0].subtotal).toBe(17399.57);
    expect(result.totals.totalAmount).toBe(17399.57);
  });

  it("produces exactly seven stock pieces for the worked runs", () => {
    const result = calculateEstimate({
      materials: [gutter],
      fixedRuns: [
        fixedRun("front", 4000, { selectedColor: "Red" }),
        fixedRun("rear", 4000, { selectedColor: "red" }),
        fixedRun("left", 3000, { selectedColor: "RED" }),
        fixedRun("right", 3000, { selectedColor: "Red" }),
      ],
    });

    expect(result.groupPlans).toHaveLength(1);
    expect(result.groupPlans[0].cuts.map((cut) => cut.lengthMm)).toEqual([
      2440, 1750, 2440, 1750, 2440, 750, 2440, 750,
    ]);
    expect(result.groupPlans[0].processedRuns).toMatchObject([
      { sourceRunId: "front", jointCount: 1, overlapAddedMm: 190, physicalLengthMm: 4190 },
      { sourceRunId: "rear", jointCount: 1, overlapAddedMm: 190, physicalLengthMm: 4190 },
      { sourceRunId: "left", jointCount: 1, overlapAddedMm: 190, physicalLengthMm: 3190 },
      { sourceRunId: "right", jointCount: 1, overlapAddedMm: 190, physicalLengthMm: 3190 },
    ]);
    const processedRuns = result.groupPlans[0].processedRuns ?? [];
    expect(
      processedRuns.reduce((total, run) => total + run.jointCount, 0),
    ).toBe(4);
    expect(
      processedRuns.reduce((total, run) => total + run.physicalLengthMm, 0),
    ).toBe(14760);
    expect(result.groupPlans[0].algorithmicPieceCount).toBe(7);
    expect(result.groupPlans[0].reusableOffcutMm).toBe(2320);
    expect(result.commercialLines[0].subtotal).toBe(3500);
    expect(
      result.groupPlans[0].stockPieces.at(-1)?.cuts.map((cut) => cut.lengthMm),
    ).toEqual([750, 750]);
    expect(result.commercialLines[0]).toMatchObject({
      quantity: 7,
      unitPrice: 500,
      subtotal: 3500,
      algorithmicQuantity: 7,
      contingencyQuantity: 0,
    });
  });

  it("never crosses exact material or normalized color groups", () => {
    const otherGutter = estimatorMaterial({
      ...gutter,
      id: "gutter-2",
      sku: "GUTTER-2",
    });
    const result = calculateEstimate({
      materials: [gutter, otherGutter],
      fixedRuns: [
        fixedRun("red-a", 750, { selectedColor: " Red " }),
        fixedRun("red-b", 750, { selectedColor: "red" }),
        fixedRun("blue", 750, { selectedColor: "Blue" }),
        fixedRun("other", 750, {
          materialId: "gutter-2",
          selectedColor: "Red",
        }),
      ],
    });

    expect(result.groupPlans).toHaveLength(3);
    expect(
      result.groupPlans.map((plan) => [
        plan.materialId,
        plan.selectedColor,
        plan.algorithmicPieceCount,
      ]),
    ).toEqual([
      ["gutter-1", "Red", 1],
      ["gutter-1", "Blue", 1],
      ["gutter-2", "Red", 1],
    ]);
    expect(result.commercialLines).toHaveLength(3);
  });

  it("adds extra pieces after algorithmic bins", () => {
    const result = calculateEstimate({
      materials: [gutter],
      fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      contingencies: [
        {
          materialId: gutter.id,
          selectedColor: "red",
          extraStockPieces: 2,
        },
      ],
    });

    expect(result.groupPlans[0]).toMatchObject({
      algorithmicPieceCount: 1,
      extraStockPieces: 2,
      finalPieceCount: 3,
    });
    expect(result.commercialLines[0]).toMatchObject({
      quantity: 3,
      subtotal: 1500,
    });
    expect(
      result.warnings.some((warning) => warning.code === "MANUAL_CONTINGENCY"),
    ).toBe(true);
  });

  it("allows extra pieces without a reason and rejects fractional piece counts", () => {
    const base: EstimateInput = {
      materials: [gutter],
      fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
    };

    expect(
      calculateEstimate({
        ...base,
        contingencies: [
          {
            materialId: gutter.id,
            selectedColor: "Red",
            extraStockPieces: 1,
          },
        ],
      }).groupPlans[0]?.finalPieceCount,
    ).toBe(2);
    expect(() =>
      calculateEstimate({
        ...base,
        contingencies: [
          {
            materialId: gutter.id,
            selectedColor: "Red",
            extraStockPieces: 1.5,
            reason: "Damage",
          },
        ],
      }),
    ).toThrow(EstimatorValidationError);
  });

  it("prices roof TLM without a waste factor from authoritative catalog data", () => {
    const roof = estimatorMaterial({
      id: "roof-1",
      name: "RIBTYPE",
      unitType: "METER",
      unitPrice: 100,
      category: "ROOFING",
      effectiveCoverage: 1.06,
      allowedColors: ["Green"],
      stockLengthMm: null,
      overlapMm: null,
      minimumReusableOffcutMm: null,
      ffdEligible: false,
    });
    const result = calculateEstimate({
      materials: [roof],
      roofTakeoffs: [{
        id: "roof-takeoff-1",
        label: "Roof takeoff 1",
        materialId: roof.id,
        widthM: 14,
        lengthM: 6,
        pitchDegrees: 30,
        lengthMode: "SLOPE_LENGTH",
        selectedColor: "green",
      }],
    });

    expect(result.roofTakeoffs[0]?.totalLinearMeters).toBe(84);
    expect(result.commercialLines[0]).toMatchObject({
      quantity: 84,
      unitPrice: 100,
      subtotal: 8400,
    });
    expect(result.totals.totalAmount).toBe(8400);
  });

  it("calculates and preserves separate results for multiple roof products", () => {
    const secondRoof = estimatorMaterial({
      id: "roof-2",
      name: "Corrugated Roof Sheet",
      unitType: "METER",
      unitPrice: 125,
      category: "ROOFING",
      effectiveCoverage: 1,
      stockLengthMm: null,
      overlapMm: null,
      minimumReusableOffcutMm: null,
      ffdEligible: false,
    });
    const result = calculateEstimate({
      materials: [
        estimatorMaterial({
          id: "roof-1",
          name: "RIBTYPE",
          unitType: "METER",
          unitPrice: 100,
          category: "ROOFING",
          effectiveCoverage: 1,
          stockLengthMm: null,
          overlapMm: null,
          minimumReusableOffcutMm: null,
          ffdEligible: false,
        }),
        secondRoof,
      ],
      roofTakeoffs: [
        {
          id: "front-roof",
          label: "Front roof",
          materialId: "roof-1",
          widthM: 10,
          lengthM: 6,
          pitchDegrees: 0,
          lengthMode: "SLOPE_LENGTH",
        },
        {
          id: "rear-roof",
          label: "Rear roof",
          materialId: secondRoof.id,
          widthM: 8,
          lengthM: 5,
          pitchDegrees: 0,
          lengthMode: "SLOPE_LENGTH",
        },
      ],
    });

    expect(result.roofTakeoffs).toMatchObject([
      { id: "front-roof", label: "Front roof", totalLinearMeters: 60 },
      { id: "rear-roof", label: "Rear roof", totalLinearMeters: 40 },
    ]);
    expect(result.commercialLines).toHaveLength(2);
    expect(result.totals).toMatchObject({
      roofSubtotal: 11000,
      totalAmount: 11000,
    });
    expect(result.snapshot.roofTakeoffs).toHaveLength(2);
    expect(result.snapshot.roofResults).toHaveLength(2);
  });

  it("ignores any nonexistent client price field on a run", () => {
    const clientRun = {
      ...fixedRun("front", 1000, { selectedColor: "Red" }),
      unitPrice: 0.01,
    };
    const result = calculateEstimate({
      materials: [gutter],
      fixedRuns: [clientRun],
    });

    expect(result.commercialLines[0].unitPrice).toBe(500);
    expect(result.commercialLines[0].subtotal).toBe(500);
    expect(result.snapshot.fixedRuns[0]).not.toHaveProperty("unitPrice");
  });

  it("prices manual add-ons without changing roof or FFD calculations", () => {
    const roof = estimatorMaterial({
      id: "roof-1",
      name: "RIBTYPE",
      unitType: "METER",
      unitPrice: 100,
      category: "ROOFING",
      effectiveCoverage: 1,
      stockLengthMm: null,
      overlapMm: null,
      minimumReusableOffcutMm: null,
      ffdEligible: false,
    });
    const screws = estimatorMaterial({
      id: "hw-1",
      name: "Tek Screw",
      sku: "HW-TEK",
      unitPrice: 250,
      unitType: "BOX",
      category: "HARDWARE",
      allowedColors: [],
      stockLengthMm: null,
      overlapMm: null,
      minimumReusableOffcutMm: null,
      ffdEligible: false,
    });
    const pricedAddOn = {
      id: "addon-2",
      materialId: screws.id,
      quantity: 1,
      unitPrice: 0.01,
    };
    const result = calculateEstimate({
      materials: [roof, screws, gutter],
      roofTakeoffs: [
        {
          id: "roof-takeoff-1",
          label: "Roof takeoff 1",
          materialId: roof.id,
          widthM: 10,
          lengthM: 6,
          pitchDegrees: 0,
          lengthMode: "SLOPE_LENGTH",
        },
      ],
      fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      manualAddOns: [
        {
          id: "addon-1",
          materialId: screws.id,
          quantity: 2,
        },
        pricedAddOn,
      ],
    });

    expect(result.groupPlans).toHaveLength(1);
    expect(result.roofTakeoffs).toHaveLength(1);
    expect(
      result.warnings.every((warning) => warning.code !== "MANUAL_CONTINGENCY"),
    ).toBe(true);
    expect(result.commercialLines.filter((line) => line.source === "MANUAL_ADD_ON")).toEqual([
      expect.objectContaining({
        materialId: screws.id,
        source: "MANUAL_ADD_ON",
        quantity: 3,
        unitPrice: 250,
        subtotal: 750,
        unitType: "BOX",
      }),
    ]);
    expect(result.totals).toMatchObject({
      roofSubtotal: 6000,
      fixedRunSubtotal: 500,
      manualAddOnSubtotal: 750,
      totalAmount: 7250,
    });
    expect(result.snapshot.manualAddOns).toHaveLength(2);
    expect(result.snapshot.manualAddOns?.[0]).not.toHaveProperty("unitPrice");
  });

  it.each([
    {
      name: "add-on roofing material",
      material: estimatorMaterial({
        id: "roof-1",
        name: "RIBTYPE",
        unitType: "METER",
        category: "ROOFING",
        ffdEligible: false,
      }),
      quantity: 1,
    },
    {
      name: "add-on accessories flashing",
      material: gutter,
      quantity: 1,
    },
    {
      name: "add-on meter unit",
      material: estimatorMaterial({
        id: "ins-1",
        name: "Insulation foam",
        unitType: "METER",
        category: "INSULATION",
        ffdEligible: false,
      }),
      quantity: 1,
    },
    {
      name: "fractional add-on quantity",
      material: estimatorMaterial({
        id: "hw-1",
        name: "Tek Screw",
        unitType: "BOX",
        category: "HARDWARE",
        ffdEligible: false,
      }),
      quantity: 1.5,
    },
    {
      name: "unavailable add-on",
      material: estimatorMaterial({
        id: "hw-1",
        name: "Tek Screw",
        unitType: "BOX",
        category: "HARDWARE",
        availability: "UNAVAILABLE",
        ffdEligible: false,
      }),
      quantity: 1,
    },
  ])("rejects $name", ({ material, quantity }) => {
    expect(() =>
      calculateEstimate({
        materials: [material],
        roofTakeoffs: material.category === "ROOFING"
          ? [
              {
                id: "roof-1",
                label: "Roof",
                materialId: material.id,
                widthM: 10,
                lengthM: 6,
                pitchDegrees: 0,
                lengthMode: "SLOPE_LENGTH",
              },
            ]
          : undefined,
        fixedRuns:
          material.id === gutter.id
            ? [fixedRun("front", 1000, { selectedColor: "Red" })]
            : undefined,
        manualAddOns: [
          { id: "addon-1", materialId: material.id, quantity },
        ],
      }),
    ).toThrow(EstimatorValidationError);
  });

  it("requires an allowed color for colored add-on products", () => {
    const insulation = estimatorMaterial({
      id: "ins-1",
      name: "Double-sided insulation",
      unitPrice: 80,
      unitType: "PIECE",
      category: "INSULATION",
      allowedColors: ["Silver"],
      stockLengthMm: null,
      overlapMm: null,
      minimumReusableOffcutMm: null,
      ffdEligible: false,
    });

    expect(() =>
      calculateEstimate({
        materials: [insulation],
        manualAddOns: [{ id: "addon-1", materialId: insulation.id, quantity: 2 }],
      }),
    ).toThrow(EstimatorValidationError);

    const result = calculateEstimate({
      materials: [insulation],
      manualAddOns: [
        {
          id: "addon-1",
          materialId: insulation.id,
          quantity: 2,
          selectedColor: " silver ",
        },
      ],
    });
    expect(result.commercialLines[0]).toMatchObject({
      source: "MANUAL_ADD_ON",
      selectedColor: "Silver",
      quantity: 2,
      subtotal: 160,
    });
    expect(result.groupPlans).toHaveLength(0);
    expect(result.roofTakeoffs).toHaveLength(0);
    expect(result.warnings).toHaveLength(0);
  });

  it("creates a versioned immutable-style calculation snapshot", () => {
    const result = calculateEstimate({
      materials: [gutter],
      fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
    });

    expect(result.snapshot).toMatchObject({
      snapshotVersion: ESTIMATOR_SNAPSHOT_VERSION,
      algorithm: {
        name: ESTIMATOR_ALGORITHM,
        version: ESTIMATOR_ALGORITHM_VERSION,
      },
    });
    expect(result.snapshot.groupPlans[0].processedRuns).toMatchObject([
      {
        sourceRunId: "front",
        jointCount: 0,
        overlapAddedMm: 0,
        physicalLengthMm: 1000,
      },
    ]);
    expect(Object.isFrozen(result.snapshot)).toBe(true);
    expect(Object.isFrozen(result.snapshot.groupPlans)).toBe(true);
    expect(Object.isFrozen(result.snapshot.groupPlans[0].processedRuns)).toBe(
      true,
    );
    expect(Object.isFrozen(result.snapshot.materials[0].allowedColors)).toBe(
      true,
    );
  });

  it.each([
    {
      name: "stale material",
      input: {
        materials: [gutter],
        fixedRuns: [
          fixedRun("front", 1000, {
            materialId: "deleted",
            selectedColor: "Red",
          }),
        ],
      },
    },
    {
      name: "unavailable material",
      input: {
        materials: [
          estimatorMaterial({
            ...gutter,
            availability: "UNAVAILABLE",
          }),
        ],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      },
    },
    {
      name: "noneligible material",
      input: {
        materials: [estimatorMaterial({ ...gutter, ffdEligible: false })],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      },
    },
    {
      name: "non-accessory FFD material",
      input: {
        materials: [
          estimatorMaterial({
            ...gutter,
            category: "HARDWARE",
            ffdEligible: true,
          }),
        ],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      },
    },
    {
      name: "unallowed color",
      input: {
        materials: [gutter],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Green" })],
      },
    },
    {
      name: "invalid price",
      input: {
        materials: [estimatorMaterial({ ...gutter, unitPrice: 0 })],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      },
    },
    {
      name: "invalid unit type",
      input: {
        materials: [estimatorMaterial({ ...gutter, unitType: "BOX" })],
        fixedRuns: [fixedRun("front", 1000, { selectedColor: "Red" })],
      },
    },
  ])("rejects $name", ({ input }) => {
    expect(() => calculateEstimate(input)).toThrow(EstimatorValidationError);
  });
});
