import type { CatalogCategory, CatalogUnitType } from "./constants";

/**
 * Suggested UI/import default for sample rib-type/corrugated metal roof sheets.
 * Store the actual value on each product; do not force this at save or estimate time.
 */
export const ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M = 1.00;
export const ROOFING_SPANDREL_EFFECTIVE_COVERAGE_M = 0.14;

export function isRoofingRoofCoverageProfile(profile?: string | null): boolean {
  return profile === "RIBTYPE" || profile === "CORRUGATED";
}

/**
 * Example cover widths for common profiles. Do not persist these
 * unless a catalog product is confirmed to use that profile.
 */
export const TYPICAL_EFFECTIVE_COVERAGE_M = {
  CORRUGATED_TRIMDEK: 0.762,
  RIB_TYPE_GENERIC: 0.761,
  WIDESPAN_5_RIB: 1.0,
} as const;

export function isMeterSoldRoofSheet(
  category?: string | null,
  unitType?: string | null,
): boolean {
  return category === "ROOFING" && unitType === "METER";
}

/** Prefill only. Leave the field blank unless the product is a meter-sold roof sheet. */
export function suggestedRoofSheetCoverageM(
  category?: CatalogCategory | string | null,
  unitType?: CatalogUnitType | string | null,
): number | null {
  if (!isMeterSoldRoofSheet(category, unitType)) {
    return null;
  }
  return ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M;
}
