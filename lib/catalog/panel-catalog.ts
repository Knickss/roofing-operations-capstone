import type { CatalogVariant } from "./pricelist";
import { SPANDREL_MOULDING_PROFILE, SPANDREL_PANEL_PROFILE } from "./constants";

// Sample prices for the portfolio catalog.
// Nominal inch sizes identify products. widthMm is NOT effective coverage.
const deckingSpecs = [
  ["WEBDECK", 48, 0.80, 1.00, 525],
  ["WEBDECK", 48, 1.00, 1.00, 665],
  ["WEBDECK", 48, 1.20, 1.00, 845],
  ["FLATDECK", 24, 0.80, 0.46, 325],
  ["FLATDECK", 24, 1.00, 0.46, 425],
  ["FLATDECK", 16, 0.80, 0.25, 285],
  ["FLATDECK", 16, 1.00, 0.25, 365],
] as const;

export const STEEL_DECKING_VARIANTS: readonly CatalogVariant[] = deckingSpecs.map(
  ([profile, inches, thicknessMm, effectiveCoverage, unitPrice]) => ({
    sku: `DECK-${profile === "WEBDECK" ? "WEB" : "FLAT"}-${inches}-${String(Math.round(thicknessMm * 100)).padStart(3, "0")}`,
    name: `${profile === "WEBDECK" ? "Webdeck" : "Flatdeck"} ${inches}-inch ${thicknessMm.toFixed(2)} mm`,
    profile, widthMm: Number((inches * 25.4).toFixed(1)), thicknessMm, effectiveCoverage, unitPrice,
    category: "STEEL_DECKING", unitType: "METER", fulfillmentMode: "MADE_TO_ORDER",
    availability: "AVAILABLE", allowedColors: [], materialType: null, finish: null,
    stockLengthMm: null, overlapMm: null, minimumReusableOffcutMm: null, ffdEligible: false,
  }),
);

// Existing panel and moulding SKUs eligible for catalog setup.
// The setup reports missing records without creating them.
export const CONFIRMED_SPANDREL_IDENTITIES = [
  { sku: "SPAN-040", unitType: "METER", profile: SPANDREL_PANEL_PROFILE },
  { sku: "SPAN-WOOD-040", unitType: "METER", profile: SPANDREL_PANEL_PROFILE },
  ...["SPAN-ACC", "SPAN-WOOD-ACC"].flatMap((prefix) => ["06", "08", "12"].map((width) => ({
    sku: `${prefix}-${width}`, unitType: "PIECE", profile: SPANDREL_MOULDING_PROFILE,
    widthMm: Number((Number(width) * 25.4).toFixed(1)),
  }))),
] as const;

export const PANEL_CATALOG_SETUP_SKUS = [
  ...CONFIRMED_SPANDREL_IDENTITIES.map((identity) => identity.sku),
  ...STEEL_DECKING_VARIANTS.map((variant) => variant.sku),
] as const;
