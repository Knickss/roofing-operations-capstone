import { describe, expect, it } from "vitest";
import {
  ESTIMATOR_ONLY_CATEGORIES,
  POS_SELLABLE_CATEGORIES,
  isActiveMaterial,
  isArchivedMaterial,
  isEstimatorOnlyCategory,
  isFixedRunEligibleMaterial,
  isPosSellableCategory,
  matchesFulfillmentFilter,
  defaultCanSellDirectly,
  isCatalogCategory,
  formatCategoryLabel,
  isManualAddOnMaterial,
  isSpandrelPanelEligibleMaterial,
  isDeckingPanelEligibleMaterial,
  isSpandrelMouldingEligibleMaterial,
  supportsDirectPanelCuts,
  supportsRoofingCuts,
  canSellMaterialDirectly,
} from "./constants";

describe("POS catalog policy", () => {
  it("includes all supported direct sale categories in POS filters", () => {
    expect(POS_SELLABLE_CATEGORIES).toEqual([
      "ROOFING",
      "ACCESSORIES",
      "HARDWARE",
      "INSULATION",
      "STRUCTURAL",
      "SPANDREL",
      "STEEL_DECKING",
    ]);
    expect(isPosSellableCategory("HARDWARE")).toBe(true);
    expect(isPosSellableCategory("INSULATION")).toBe(true);
  });

  it("includes roofing and accessories in the POS filters", () => {
    expect(ESTIMATOR_ONLY_CATEGORIES).toEqual(["ROOFING", "ACCESSORIES", "STEEL_DECKING"]);
    expect(isEstimatorOnlyCategory("ROOFING")).toBe(true);
    expect(isEstimatorOnlyCategory("ACCESSORIES")).toBe(true);
    expect(isPosSellableCategory("ROOFING")).toBe(true);
    expect(isPosSellableCategory("ACCESSORIES")).toBe(true);
  });

  it("rejects blank or unknown categories at the counter", () => {
    expect(isPosSellableCategory(null)).toBe(false);
    expect(isPosSellableCategory(undefined)).toBe(false);
    expect(isPosSellableCategory("CUSTOM")).toBe(false);
    expect(isEstimatorOnlyCategory(null)).toBe(false);
  });
});

describe("panel catalog classification", () => {
  it.each(["SPANDREL", "STEEL_DECKING"])("supports known-count %s cuts independently of estimator coverage or permission", (category) => {
    for (const effectiveCoverage of [undefined, null, 0, NaN, 0.14]) {
      const material = { category, unitType: "METER", effectiveCoverage, canSellDirectly: false };
      expect(supportsDirectPanelCuts(material)).toBe(true);
      expect(supportsRoofingCuts(material)).toBe(false);
      expect(canSellMaterialDirectly(material)).toBe(false);
    }
  });

  it("keeps piece mouldings, roofs and name-only matches outside direct panel support", () => {
    for (const category of ["SPANDREL", "STEEL_DECKING"]) {
      for (const unitType of ["PIECE", "BOX", null, undefined]) {
        expect(supportsDirectPanelCuts({ category, unitType })).toBe(false);
      }
    }
    for (const category of ["ROOFING", "ACCESSORIES", "HARDWARE", "STRUCTURAL", "CUSTOM", null, undefined]) {
      const material = { category, unitType: "METER", name: "Spandrel steel decking panel", profile: "WEBDECK" };
      expect(supportsDirectPanelCuts(material)).toBe(false);
    }
    expect(supportsRoofingCuts({ category: "ROOFING", unitType: "METER" })).toBe(true);
  });

  it("registers decking in inventory with meter panel direct sales enabled by default", () => {
    expect(isCatalogCategory("STEEL_DECKING")).toBe(true);
    expect(formatCategoryLabel("STEEL_DECKING")).toBe("Steel decking");
    expect(isEstimatorOnlyCategory("STEEL_DECKING")).toBe(true);
    expect(isPosSellableCategory("STEEL_DECKING")).toBe(true);
    expect(defaultCanSellDirectly("STEEL_DECKING", "METER")).toBe(true);
    expect(isManualAddOnMaterial({ category: "STEEL_DECKING", unitType: "METER" })).toBe(false);
  });

  it.each([null, undefined, 0, -1, NaN, Infinity])("rejects missing/invalid panel coverage %s", (effectiveCoverage) => {
    expect(isSpandrelPanelEligibleMaterial({ category: "SPANDREL", unitType: "METER", effectiveCoverage })).toBe(false);
    expect(isDeckingPanelEligibleMaterial({ category: "STEEL_DECKING", unitType: "METER", effectiveCoverage })).toBe(false);
  });

  it("uses category, unit and coverage rather than product names or nominal widths", () => {
    for (const [category, predicate] of [["SPANDREL", isSpandrelPanelEligibleMaterial], ["STEEL_DECKING", isDeckingPanelEligibleMaterial]] as const) {
      expect(predicate({ category, unitType: "METER", effectiveCoverage: 0.14 })).toBe(true);
      expect(predicate({ category, unitType: "PIECE", effectiveCoverage: 0.14 })).toBe(false);
      expect(predicate({ category: "ROOFING", unitType: "METER", effectiveCoverage: 0.14 })).toBe(false);
    }
  });

  it("requires the explicit spandrel moulding role and keeps manual piece orders compatible", () => {
    const moulding = { category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", ffdEligible: false };
    expect(isSpandrelMouldingEligibleMaterial(moulding)).toBe(true);
    expect(isManualAddOnMaterial(moulding)).toBe(true);
    expect(isFixedRunEligibleMaterial(moulding)).toBe(false);
    for (const change of [{ profile: null }, { profile: "OTHER" }, { category: "HARDWARE" }, { category: "ACCESSORIES" }, { unitType: "METER" }, { ffdEligible: true }]) {
      expect(isSpandrelMouldingEligibleMaterial({ ...moulding, ...change })).toBe(false);
    }
  });
});

describe("direct-sale creation defaults and stored overrides", () => {
  it.each([
    ["SPANDREL", "METER", true], ["STEEL_DECKING", "METER", true],
    ["SPANDREL", "PIECE", true], ["SPANDREL", "BOX", true],
    ["STEEL_DECKING", "PIECE", false], ["STEEL_DECKING", "BOX", false],
    ["ROOFING", "METER", true], ["ROOFING", "PIECE", false], ["ROOFING", "BOX", false],
    ["ACCESSORIES", "PIECE", true], ["ACCESSORIES", "METER", false], ["ACCESSORIES", "BOX", false],
    ["HARDWARE", "BOX", true], ["INSULATION", "METER", true], ["STRUCTURAL", "PIECE", true],
    ["CUSTOM", "METER", false], [null, null, false], [undefined, undefined, false],
  ] as const)("defaults %s/%s to %s and honors both saved choices", (category, unitType, enabled) => {
    expect(defaultCanSellDirectly(category, unitType)).toBe(enabled);
    expect(canSellMaterialDirectly({ category, unitType })).toBe(enabled);
    for (const canSellDirectly of [false, true]) {
      expect(canSellMaterialDirectly({ category, unitType, canSellDirectly })).toBe(canSellDirectly);
    }
  });
});

describe("fixed-run eligibility", () => {
  it("requires accessories sold by the piece with cutting optimization", () => {
    expect(
      isFixedRunEligibleMaterial({
        category: "ACCESSORIES",
        unitType: "PIECE",
        ffdEligible: true,
      }),
    ).toBe(true);
    expect(
      isFixedRunEligibleMaterial({
        category: "HARDWARE",
        unitType: "PIECE",
        ffdEligible: true,
      }),
    ).toBe(false);
    expect(
      isFixedRunEligibleMaterial({
        category: "ACCESSORIES",
        unitType: "PIECE",
        ffdEligible: false,
      }),
    ).toBe(false);
  });
});

describe("catalog archive status", () => {
  it("treats unavailable products as archived", () => {
    expect(isActiveMaterial("AVAILABLE")).toBe(true);
    expect(isActiveMaterial(undefined)).toBe(true);
    expect(isActiveMaterial("UNAVAILABLE")).toBe(false);
    expect(isArchivedMaterial("UNAVAILABLE")).toBe(true);
    expect(isArchivedMaterial("AVAILABLE")).toBe(false);
  });
});

describe("fulfillment inventory filter", () => {
  it("keeps every item when stock handling is unrestricted", () => {
    expect(matchesFulfillmentFilter("STOCKED", "ALL")).toBe(true);
    expect(matchesFulfillmentFilter("MADE_TO_ORDER", "ALL")).toBe(true);
    expect(matchesFulfillmentFilter(undefined, "ALL")).toBe(true);
  });

  it("treats missing fulfillment as in-store stock", () => {
    expect(matchesFulfillmentFilter("STOCKED", "STOCKED")).toBe(true);
    expect(matchesFulfillmentFilter(undefined, "STOCKED")).toBe(true);
    expect(matchesFulfillmentFilter(null, "STOCKED")).toBe(true);
    expect(matchesFulfillmentFilter("MADE_TO_ORDER", "STOCKED")).toBe(false);
  });

  it("isolates supplier orders from warehouse stock", () => {
    expect(matchesFulfillmentFilter("MADE_TO_ORDER", "MADE_TO_ORDER")).toBe(
      true,
    );
    expect(matchesFulfillmentFilter("STOCKED", "MADE_TO_ORDER")).toBe(false);
    expect(matchesFulfillmentFilter(undefined, "MADE_TO_ORDER")).toBe(false);
  });
});
