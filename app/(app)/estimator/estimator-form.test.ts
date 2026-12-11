import { describe, expect, it } from "vitest";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import {
  buildEstimatorRequest,
  makeAddOnDraft,
  makeRoofDraft,
  makeRunDraft,
  materialLabel,
} from "./estimator-form";

describe("buildEstimatorRequest manual add-ons", () => {
  const roof = estimatorMaterial({
    id: "roof-1",
    name: "RIBTYPE",
    unitType: "METER",
    category: "ROOFING",
    effectiveCoverage: 1.06,
    ffdEligible: false,
    stockLengthMm: null,
    overlapMm: null,
    minimumReusableOffcutMm: null,
  });
  const screws = estimatorMaterial({
    id: "hw-1",
    name: "Tek Screw",
    unitType: "BOX",
    category: "HARDWARE",
    ffdEligible: false,
    stockLengthMm: null,
    overlapMm: null,
    minimumReusableOffcutMm: null,
  });
  const materialById = new Map([
    [roof.id, roof],
    [screws.id, screws],
  ]);
  const roofDraft = {
    ...makeRoofDraft(1, "roof-takeoff-1"),
    materialId: roof.id,
    widthM: "10",
    lengthM: "6",
    pitchDegrees: "0",
    lengthMode: "SLOPE_LENGTH" as const,
  };

  it("includes completed add-on rows in the estimator payload", () => {
    const result = buildEstimatorRequest({
      roofTakeoffs: [roofDraft],
      runs: [],
      groups: [],
      contingencies: {},
      addOns: [
        {
          ...makeAddOnDraft("addon-1"),
          materialId: screws.id,
          quantity: "4",
        },
      ],
      materialById,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected a valid payload.");
    expect(result.payload.manualAddOns).toEqual([
      {
        id: "addon-1",
        materialId: screws.id,
        quantity: 4,
        selectedColor: undefined,
      },
    ]);
  });

  it("rejects incomplete or ineligible add-on rows", () => {
    const missingMaterial = buildEstimatorRequest({
      roofTakeoffs: [roofDraft],
      runs: [],
      groups: [],
      contingencies: {},
      addOns: [makeAddOnDraft("addon-1")],
      materialById,
    });
    expect(missingMaterial.ok).toBe(false);

    const roofAsAddOn = buildEstimatorRequest({
      roofTakeoffs: [roofDraft],
      runs: [],
      groups: [],
      contingencies: {},
      addOns: [
        {
          ...makeAddOnDraft("addon-1"),
          materialId: roof.id,
          quantity: "1",
        },
      ],
      materialById,
    });
    expect(roofAsAddOn.ok).toBe(false);
  });
});

describe("buildEstimatorRequest gutter / flashing runs", () => {
  it("assigns sequential run labels without a user-entered label", () => {
    const gutter = estimatorMaterial({
      id: "gutter-1",
      name: "Box Gutter",
      unitType: "PIECE",
      category: "ACCESSORIES",
    });
    const materialById = new Map([[gutter.id, gutter]]);
    const result = buildEstimatorRequest({
      roofTakeoffs: [],
      runs: [
        {
          ...makeRunDraft("run-1"),
          materialId: gutter.id,
          lengthM: "4",
          quantity: "4",
        },
      ],
      groups: [
        {
          key: `${gutter.id}::`,
          material: gutter,
          runCount: 1,
        },
      ],
      contingencies: {},
      addOns: [],
      materialById,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected a valid payload.");
    expect(result.payload.fixedRuns[0]?.label).toBe("Run 1");
  });

  it("rejects piece products that are not accessories", () => {
    const hardware = estimatorMaterial({
      id: "hw-cut-1",
      name: "Cut Hardware",
      unitType: "PIECE",
      category: "HARDWARE",
      ffdEligible: true,
    });
    const result = buildEstimatorRequest({
      roofTakeoffs: [],
      runs: [
        {
          ...makeRunDraft("run-1"),
          materialId: hardware.id,
          lengthM: "4",
          quantity: "1",
        },
      ],
      groups: [],
      contingencies: {},
      addOns: [],
      materialById: new Map([[hardware.id, hardware]]),
    });
    expect(result.ok).toBe(false);
  });
});

describe("materialLabel", () => {
  it("appends SKU when present and omits profile metadata", () => {
    expect(
      materialLabel(
        estimatorMaterial({
          name: "Box Gutter",
          sku: "GUT-COL-040-08",
          profile: "GUTTER_FLASHING",
          finish: "COLORED",
        }),
      ),
    ).toBe("Box Gutter — GUT-COL-040-08");
    expect(
      materialLabel(
        estimatorMaterial({
          name: "Tek Screw",
          sku: null,
          profile: null,
          finish: null,
        }),
      ),
    ).toBe("Tek Screw");
  });
});
