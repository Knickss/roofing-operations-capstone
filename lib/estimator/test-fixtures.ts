import type { Cut, EstimatorMaterial, SpandrelInput, DeckingInput } from "./types";

export const spandrelMaterial = (overrides: Partial<EstimatorMaterial> = {}) => estimatorMaterial({
  id: "spandrel", name: "Plain spandrel", category: "SPANDREL", unitType: "METER", profile: "SPANDREL_PANEL",
  effectiveCoverage: 0.14, unitPrice: 80, ffdEligible: false, stockLengthMm: null, overlapMm: null,
  minimumReusableOffcutMm: null, ...overrides,
});
export const mouldingMaterial = (overrides: Partial<EstimatorMaterial> = {}) => estimatorMaterial({
  id: "moulding", name: "Plain moulding", category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING",
  effectiveCoverage: null, unitPrice: 100, ffdEligible: false, mouldingUsableLengthMm: 2250, ...overrides,
});
export const deckingMaterial = (overrides: Partial<EstimatorMaterial> = {}) => estimatorMaterial({
  id: "decking", name: "Webdeck 48-inch", category: "STEEL_DECKING", unitType: "METER", profile: "WEBDECK",
  effectiveCoverage: 1, unitPrice: 550, ffdEligible: false, ...overrides,
});
export const spandrelTakeoff = (overrides: Partial<SpandrelInput> = {}): SpandrelInput => ({
  kind: "SPANDREL", id: "ceiling", label: "Ceiling", materialId: "spandrel", widthM: 72, panelLengthM: 0.6, ...overrides,
});
export const deckingTakeoff = (overrides: Partial<DeckingInput> = {}): DeckingInput => ({
  kind: "DECKING", id: "deck", label: "Deck", materialId: "decking", widthM: 10, panelLengthM: 6, ...overrides,
});

export function estimatorMaterial(
  overrides: Partial<EstimatorMaterial> = {},
): EstimatorMaterial {
  return {
    id: "material-1",
    name: "8-ft Box Gutter",
    sku: "GUTTER-1",
    unitPrice: 500,
    unitType: "PIECE",
    category: "ACCESSORIES",
    availability: "AVAILABLE",
    effectiveCoverage: null,
    allowedColors: [],
    profile: "BOX",
    widthMm: 600,
    thicknessMm: 0.5,
    materialType: "GI",
    finish: "PREPAINTED",
    stockLengthMm: 2440,
    overlapMm: 190,
    minimumReusableOffcutMm: 500,
    ffdEligible: true,
    ...overrides,
  };
}

export function estimatorCut(
  id: string,
  lengthMm: number,
  originalOrder: number,
  segmentIndex = 0,
): Cut {
  return {
    id,
    sourceRunId: `run-${originalOrder}`,
    sourceRunLabel: `Run ${originalOrder}`,
    sourceRunOrder: originalOrder,
    copyIndex: 0,
    originalOrder,
    segmentIndex,
    lengthMm,
  };
}
