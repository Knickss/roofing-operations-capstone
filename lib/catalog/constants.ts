export const CATALOG_UNIT_TYPES = ["METER", "PIECE", "BOX"] as const;
export type CatalogUnitType = (typeof CATALOG_UNIT_TYPES)[number];

export const CATALOG_CATEGORIES = [
  "ROOFING",
  "ACCESSORIES",
  "HARDWARE",
  "INSULATION",
  "STRUCTURAL",
  "SPANDREL",
  "STEEL_DECKING",
] as const;
export type CatalogCategory = (typeof CATALOG_CATEGORIES)[number];

export const CATALOG_UNIT_LABELS: Record<CatalogUnitType, string> = {
  METER: "Linear meter",
  PIECE: "Piece",
  BOX: "Box",
};

export const CATALOG_UNIT_SUFFIXES: Record<CatalogUnitType, string> = {
  METER: "m",
  PIECE: "pc",
  BOX: "box",
};

export const CATALOG_CATEGORY_LABELS: Record<CatalogCategory, string> = {
  ROOFING: "Roofing profiles",
  ACCESSORIES: "Gutters / flashings",
  HARDWARE: "Hardware / fasteners",
  INSULATION: "Insulation",
  STRUCTURAL: "Structural steel",
  SPANDREL: "Spandrel / eaves",
  STEEL_DECKING: "Steel decking",
};

export const MANUAL_ADD_ON_CATEGORIES = [
  "HARDWARE",
  "INSULATION",
  "STRUCTURAL",
  "SPANDREL",
] as const;
export type ManualAddOnCategory = (typeof MANUAL_ADD_ON_CATEGORIES)[number];

export const ESTIMATOR_ONLY_CATEGORIES = ["ROOFING", "ACCESSORIES", "STEEL_DECKING"] as const;
export type EstimatorOnlyCategory = (typeof ESTIMATOR_ONLY_CATEGORIES)[number];

export const POS_SELLABLE_CATEGORIES = [
  "ROOFING",
  "ACCESSORIES",
  "HARDWARE",
  "INSULATION",
  "STRUCTURAL",
  "SPANDREL",
  "STEEL_DECKING",
] as const;
export type PosSellableCategory = (typeof POS_SELLABLE_CATEGORIES)[number];

export function supportsRoofingCuts(material: { category?: string | null; unitType?: string | null }): boolean {
  return material.category === "ROOFING" && material.unitType === "METER";
}

/** Known-count orders need no coverage calculation; sale permission is checked separately. */
export function supportsDirectPanelCuts(material: { category?: string | null; unitType?: string | null }): boolean {
  return material.unitType === "METER" &&
    (material.category === "SPANDREL" || material.category === "STEEL_DECKING");
}

export function defaultCanSellDirectly(category?: string | null, unitType?: string | null): boolean {
  return supportsDirectPanelCuts({ category, unitType }) ||
    (category === "ROOFING" && unitType === "METER") ||
    (category === "ACCESSORIES" && unitType === "PIECE") ||
    MANUAL_ADD_ON_CATEGORIES.some((value) => value === category);
}

export function canSellMaterialDirectly(material: { canSellDirectly?: boolean; category?: string | null; unitType?: string | null }): boolean {
  return material.canSellDirectly ?? defaultCanSellDirectly(material.category, material.unitType);
}

export const MANUAL_ADD_ON_UNIT_TYPES = ["PIECE", "BOX"] as const;
export type ManualAddOnUnitType = (typeof MANUAL_ADD_ON_UNIT_TYPES)[number];

export function isCatalogUnitType(value: unknown): value is CatalogUnitType {
  return (
    typeof value === "string" &&
    CATALOG_UNIT_TYPES.includes(value as CatalogUnitType)
  );
}

export function isCatalogCategory(value: unknown): value is CatalogCategory {
  return (
    typeof value === "string" &&
    CATALOG_CATEGORIES.includes(value as CatalogCategory)
  );
}

export function isManualAddOnCategory(
  value: unknown,
): value is ManualAddOnCategory {
  return (
    typeof value === "string" &&
    MANUAL_ADD_ON_CATEGORIES.includes(value as ManualAddOnCategory)
  );
}

export function isManualAddOnUnitType(
  value: unknown,
): value is ManualAddOnUnitType {
  return (
    typeof value === "string" &&
    MANUAL_ADD_ON_UNIT_TYPES.includes(value as ManualAddOnUnitType)
  );
}

export function isManualAddOnMaterial(material: {
  readonly category: string;
  readonly unitType: string;
}): boolean {
  return (
    isManualAddOnCategory(material.category) &&
    isManualAddOnUnitType(material.unitType)
  );
}

export function isFixedRunEligibleMaterial(material: {
  readonly category: string;
  readonly unitType: string;
  readonly ffdEligible: boolean;
}): boolean {
  return (
    material.category === "ACCESSORIES" &&
    material.unitType === "PIECE" &&
    material.ffdEligible
  );
}

// Profile is the existing structured catalog field. Mouldings never qualify
// through their name, SKU text, or merely being an arbitrary piece product.
export const SPANDREL_PANEL_PROFILE = "SPANDREL_PANEL";
export const SPANDREL_MOULDING_PROFILE = "SPANDREL_MOULDING";
export const DECKING_PROFILES = ["WEBDECK", "FLATDECK"] as const;

export function requiresPanelCoverage(category?: string | null, unitType?: string | null): boolean {
  return unitType === "METER" &&
    (category === "ROOFING" || category === "SPANDREL" || category === "STEEL_DECKING");
}

export function supportsFfdConfiguration(category?: string | null, unitType?: string | null): boolean {
  return category === "ACCESSORIES" && unitType === "PIECE";
}

export function supportsMouldingConfiguration(category?: string | null, unitType?: string | null, profile?: string | null): boolean {
  return category === "SPANDREL" && unitType === "PIECE" && profile === SPANDREL_MOULDING_PROFILE;
}

type PanelCatalogMaterial = {
  readonly category?: string | null;
  readonly unitType?: string | null;
  readonly effectiveCoverage?: number | null;
};

function hasPanelCoverage(material: PanelCatalogMaterial): boolean {
  return material.unitType === "METER" &&
    typeof material.effectiveCoverage === "number" &&
    Number.isFinite(material.effectiveCoverage) && material.effectiveCoverage > 0;
}

export function isSpandrelPanelEligibleMaterial(material: PanelCatalogMaterial): boolean {
  return material.category === "SPANDREL" && hasPanelCoverage(material);
}

export function isDeckingPanelEligibleMaterial(material: PanelCatalogMaterial): boolean {
  return material.category === "STEEL_DECKING" && hasPanelCoverage(material);
}

export function isSpandrelMouldingEligibleMaterial(material: {
  readonly category?: string | null;
  readonly unitType?: string | null;
  readonly profile?: string | null;
  readonly ffdEligible?: boolean;
}): boolean {
  return material.category === "SPANDREL" && material.unitType === "PIECE" &&
    material.profile === SPANDREL_MOULDING_PROFILE && material.ffdEligible !== true;
}

export function isActiveMaterial(availability?: string | null): boolean {
  return availability !== "UNAVAILABLE";
}

export function isArchivedMaterial(availability?: string | null): boolean {
  return availability === "UNAVAILABLE";
}

export function isEstimatorOnlyCategory(
  value: unknown,
): value is EstimatorOnlyCategory {
  return (
    typeof value === "string" &&
    ESTIMATOR_ONLY_CATEGORIES.includes(value as EstimatorOnlyCategory)
  );
}

export function isPosSellableCategory(
  value: unknown,
): value is PosSellableCategory {
  return (
    typeof value === "string" &&
    POS_SELLABLE_CATEGORIES.includes(value as PosSellableCategory)
  );
}

export function formatUnitSuffix(unitType?: string | null): string {
  if (isCatalogUnitType(unitType)) {
    return CATALOG_UNIT_SUFFIXES[unitType];
  }
  return CATALOG_UNIT_SUFFIXES.METER;
}

export function formatStockUnitLabel(
  unitType: string | null | undefined,
  quantity: number,
): string {
  const plural = quantity === 1 ? false : true;
  if (unitType === "BOX") return plural ? "boxes" : "box";
  if (unitType === "PIECE") return plural ? "pieces" : "piece";
  return plural ? "meters" : "meter";
}

export function formatCategoryLabel(category?: string | null): string {
  if (isCatalogCategory(category)) {
    return CATALOG_CATEGORY_LABELS[category];
  }
  return category || "Uncategorized";
}

export const FULFILLMENT_MODES = ["STOCKED", "MADE_TO_ORDER"] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];

export const FULFILLMENT_MODE_LABELS: Record<FulfillmentMode, string> = {
  STOCKED: "In-store stock",
  MADE_TO_ORDER: "Supplier-order",
};

export function isFulfillmentMode(value: unknown): value is FulfillmentMode {
  return (
    typeof value === "string" &&
    FULFILLMENT_MODES.includes(value as FulfillmentMode)
  );
}

export function isStockedMaterial(fulfillmentMode?: string | null): boolean {
  return fulfillmentMode !== "MADE_TO_ORDER";
}

export type FulfillmentFilter = "ALL" | FulfillmentMode;

export function matchesFulfillmentFilter(
  fulfillmentMode: string | null | undefined,
  selectedFulfillment: FulfillmentFilter,
): boolean {
  if (selectedFulfillment === "ALL") {
    return true;
  }
  if (selectedFulfillment === "STOCKED") {
    return isStockedMaterial(fulfillmentMode);
  }
  return fulfillmentMode === "MADE_TO_ORDER";
}

export function formatFulfillmentLabel(fulfillmentMode?: string | null): string {
  if (isFulfillmentMode(fulfillmentMode)) {
    return FULFILLMENT_MODE_LABELS[fulfillmentMode];
  }
  return FULFILLMENT_MODE_LABELS.STOCKED;
}

export const MATERIAL_AVAILABILITIES = [
  "AVAILABLE",
  "UNAVAILABLE",
] as const;
export type MaterialAvailability = (typeof MATERIAL_AVAILABILITIES)[number];

export const MATERIAL_AVAILABILITY_LABELS: Record<
  MaterialAvailability,
  string
> = {
  AVAILABLE: "Active",
  UNAVAILABLE: "Archived",
};

export function isMaterialAvailability(
  value: unknown,
): value is MaterialAvailability {
  return (
    typeof value === "string" &&
    MATERIAL_AVAILABILITIES.includes(value as MaterialAvailability)
  );
}

export function parseAllowedColorsInput(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((color) => String(color).trim())
      .filter((color) => color.length > 0);
  }
  if (typeof value !== "string") {
    return [];
  }
  return value
    .split(",")
    .map((color) => color.trim())
    .filter((color) => color.length > 0);
}
