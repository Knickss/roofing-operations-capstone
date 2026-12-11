import { describe, expect, it } from "vitest";
import { STEEL_DECKING_VARIANTS } from "./panel-catalog";
import { isDeckingPanelEligibleMaterial } from "./constants";
import { parsePricelistCsv } from "./pricelist";

describe("confirmed panel catalog definitions", () => {
  it("defines exactly seven separate meter-priced variants with nominal identity and sample rates", () => {
    expect(STEEL_DECKING_VARIANTS.map(({ sku, profile, widthMm, thicknessMm, effectiveCoverage, unitPrice }) =>
      [sku, profile, widthMm, thicknessMm, effectiveCoverage, unitPrice])).toEqual([
      ["DECK-WEB-48-080", "WEBDECK", 1219.2, 0.8, 1, 525],
      ["DECK-WEB-48-100", "WEBDECK", 1219.2, 1, 1, 665],
      ["DECK-WEB-48-120", "WEBDECK", 1219.2, 1.2, 1, 845],
      ["DECK-FLAT-24-080", "FLATDECK", 609.6, 0.8, 0.46, 325],
      ["DECK-FLAT-24-100", "FLATDECK", 609.6, 1, 0.46, 425],
      ["DECK-FLAT-16-080", "FLATDECK", 406.4, 0.8, 0.25, 285],
      ["DECK-FLAT-16-100", "FLATDECK", 406.4, 1, 0.25, 365],
    ]);
    expect(new Set(STEEL_DECKING_VARIANTS.map(({ sku }) => sku)).size).toBe(7);
    for (const variant of STEEL_DECKING_VARIANTS) {
      expect(variant).toMatchObject({ category: "STEEL_DECKING", unitType: "METER", fulfillmentMode: "MADE_TO_ORDER",
        allowedColors: [], ffdEligible: false, stockLengthMm: null, overlapMm: null });
      expect(isDeckingPanelEligibleMaterial(variant)).toBe(true);
    }
  });

  it("classifies plain and woodseries panels and mouldings from their CSV sections", () => {
    const variants = parsePricelistCsv([
      "SPANDREL FOR EAVES METAL,", '"White, Beige, and Brown",', "0.40mm,80/meter",
      '"White, Beige, and Brown BENDED ACCESSORIES",', '"6"" X 8\'",180/pc',
      "Woodseries,", "0.40mm,120/meter", "Woodseries BENDED ACCESSORIES,", '"8"" X 8\'",300/pc',
    ].join("\n"));
    expect(variants).toHaveLength(4);
    for (const variant of variants) {
      expect(variant.ffdEligible).toBe(false);
      expect(variant.category).toBe("SPANDREL");
      if (variant.unitType === "METER") expect(variant).toMatchObject({ profile: "SPANDREL_PANEL", effectiveCoverage: 0.14, thicknessMm: 0.4 });
      else expect(variant).toMatchObject({ profile: "SPANDREL_MOULDING", effectiveCoverage: null, stockLengthMm: 2440 });
    }
  });
});
