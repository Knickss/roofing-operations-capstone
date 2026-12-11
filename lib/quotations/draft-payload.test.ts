import { describe, expect, it } from "vitest";
import {
  createEstimatorDraft,
  parseEstimatorDraft,
} from "@/app/(app)/estimator/estimator-draft";
import {
  makeAddOnDraft,
  makeRoofDraft,
  makeRunDraft,
} from "@/app/(app)/estimator/estimator-form";
import { RequestValidationError } from "@/lib/estimator/request";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import {
  estimatorDraftToCreateInput,
  estimatorDraftsEqual,
  parseQuotationDraftWrite,
} from "./draft-payload";

const sampleDraft = createEstimatorDraft({
  clientName: "Acme Roofing",
  clientPhone: "09123456789",
  roofTakeoffs: [
    {
      ...makeRoofDraft(1, "roof-1"),
      materialId: "roof-mat",
      selectedColor: "Traffic Red",
      widthM: "10",
      lengthM: "6",
    },
  ],
  runs: [
    {
      ...makeRunDraft("run-1"),
      materialId: "gutter-1",
      selectedColor: "White",
      lengthM: "8.2",
      quantity: "1",
    },
  ],
  addOns: [
    {
      ...makeAddOnDraft("addon-1"),
      materialId: "hw-1",
      quantity: "3",
    },
  ],
  contingencies: {
    "gutter-1::white": { extraStockPieces: "2" },
  },
  nextRoofNumber: 2,
});

const roofMaterial: EstimatorMaterial = {
  id: "roof-mat",
  name: "RIBTYPE",
  sku: "RF-1",
  unitPrice: 410,
  unitType: "METER",
  category: "ROOFING",
  availability: "AVAILABLE",
  effectiveCoverage: 0.855,
  allowedColors: ["Traffic Red"],
  profile: "RIB",
  widthMm: 1000,
  thicknessMm: 0.4,
  materialType: "GI",
  finish: null,
  stockLengthMm: 8000,
  overlapMm: 200,
  minimumReusableOffcutMm: 600,
  ffdEligible: false,
};

const gutterMaterial: EstimatorMaterial = {
  id: "gutter-1",
  name: "Box Gutter",
  sku: "GT-1",
  unitPrice: 80,
  unitType: "PIECE",
  category: "ACCESSORIES",
  availability: "AVAILABLE",
  effectiveCoverage: null,
  allowedColors: ["White"],
  profile: null,
  widthMm: null,
  thicknessMm: null,
  materialType: null,
  finish: null,
  stockLengthMm: 8000,
  overlapMm: 50,
  minimumReusableOffcutMm: 600,
  ffdEligible: true,
};

const hardwareMaterial: EstimatorMaterial = {
  id: "hw-1",
  name: "Tek Screw",
  sku: "HW-1",
  unitPrice: 250,
  unitType: "BOX",
  category: "HARDWARE",
  availability: "AVAILABLE",
  effectiveCoverage: null,
  allowedColors: [],
  profile: null,
  widthMm: null,
  thicknessMm: null,
  materialType: null,
  finish: null,
  stockLengthMm: null,
  overlapMm: null,
  minimumReusableOffcutMm: null,
  ffdEligible: false,
};

describe("parseQuotationDraftWrite", () => {
  it("accepts exact raw text/map boundaries before existing domain validation", () => {
    const bounded = { ...sampleDraft,
      runs: [{ ...sampleDraft.runs[0], id: "x".repeat(256), materialId: "m".repeat(256), label: "L".repeat(512),
        selectedColor: "C".repeat(256), lengthM: "0".repeat(64), quantity: "0".repeat(64) }],
      contingencies: { ["k".repeat(2048)]: { extraStockPieces: "0".repeat(64), reason: "R".repeat(1024) } },
    };
    expect(parseQuotationDraftWrite(bounded)).toEqual(bounded);
  });
  it("parses a versioned estimator payload", () => {
    const incomplete = createEstimatorDraft({
      clientName: "",
      roofTakeoffs: [],
      runs: [],
      addOns: [],
      contingencies: {},
      nextRoofNumber: 1,
    });
    expect(parseQuotationDraftWrite(incomplete)).toEqual(incomplete);
    expect(parseQuotationDraftWrite({ payload: sampleDraft })).toEqual(
      sampleDraft,
    );
    expect(parseEstimatorDraft(sampleDraft)).toEqual(sampleDraft);
  });

  it("rejects unknown versions and replacing a draft with invalid JSON", () => {
    expect(() =>
      parseQuotationDraftWrite({ ...sampleDraft, version: 3 }),
    ).toThrow(RequestValidationError);
    expect(() => parseQuotationDraftWrite(null)).toThrow(RequestValidationError);
  });
});

describe("estimatorDraftToCreateInput", () => {
  const materials = [roofMaterial, gutterMaterial, hardwareMaterial];

  it.each(["", "08123456789", "0912345678"])("requires a valid mobile number when issuing a saved draft: %s", (clientPhone) => {
    expect(() => estimatorDraftToCreateInput({ ...sampleDraft, clientPhone }, materials)).toThrow("11-digit mobile number starting with 09");
  });

  it("converts a complete shared draft into a Pending quotation create", () => {
    const created = estimatorDraftToCreateInput(sampleDraft, materials);
    expect(created.status).toBe("Pending");
    expect(created.clientName).toBe("Acme Roofing");
    expect(created.clientPhone).toBe("09123456789");
    expect(created.estimator.roofTakeoffs?.[0]?.widthM).toBe(10);
    expect(created.estimator.fixedRuns?.[0]?.lengthMm).toBe(8200);
    expect(created.estimator.manualAddOns?.[0]?.quantity).toBe(3);
  });

  it("rejects a blank client name", () => {
    expect(() =>
      estimatorDraftToCreateInput(
        createEstimatorDraft({
          ...sampleDraft,
          clientName: "   ",
        }),
        materials,
      ),
    ).toThrow(/client name/i);
  });

  it("rejects drafts with no estimator lines", () => {
    expect(() =>
      estimatorDraftToCreateInput(
        createEstimatorDraft({
          clientName: "Acme",
          roofTakeoffs: [],
          runs: [],
          addOns: [],
          contingencies: {},
          nextRoofNumber: 1,
        }),
        materials,
      ),
    ).toThrow(RequestValidationError);
  });

  it("rejects invalid measurements and colors", () => {
    expect(() =>
      estimatorDraftToCreateInput(
        createEstimatorDraft({
          ...sampleDraft,
          roofTakeoffs: [
            {
              ...sampleDraft.roofTakeoffs[0],
              widthM: "0",
            },
          ],
        }),
        materials,
      ),
    ).toThrow(/width/i);
    expect(() =>
      estimatorDraftToCreateInput(
        createEstimatorDraft({
          ...sampleDraft,
          roofTakeoffs: [
            {
              ...sampleDraft.roofTakeoffs[0],
              selectedColor: "",
            },
          ],
        }),
        materials,
      ),
    ).toThrow(/color/i);
  });

  it("treats identical payloads as already saved", () => {
    expect(estimatorDraftsEqual(sampleDraft, sampleDraft)).toBe(true);
    expect(
      estimatorDraftsEqual(
        sampleDraft,
        createEstimatorDraft({ ...sampleDraft, clientName: "Other" }),
      ),
    ).toBe(false);
  });
});
