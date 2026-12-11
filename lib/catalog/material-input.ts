import {
  CATALOG_CATEGORY_LABELS,
  isCatalogCategory,
  isCatalogUnitType,
  isFulfillmentMode,
  isMaterialAvailability,
  parseAllowedColorsInput,
  requiresPanelCoverage,
  SPANDREL_PANEL_PROFILE,
  SPANDREL_MOULDING_PROFILE,
  DECKING_PROFILES,
  supportsMouldingConfiguration,
  type CatalogCategory,
  type CatalogUnitType,
  type FulfillmentMode,
  type MaterialAvailability,
} from "./constants";
import { ESTIMATOR_LIMITS as limits } from "../estimator/limits";
import { MAX_SALE_MINIMUM } from "./sale-minimum";
import { panelMetersToMm, assertMouldingUsableLengthMm } from "../estimator/panel-precision";

function parseNumericInput(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseMinimumSaleQuantity(value: unknown, unitType: string, fallback: number | null = null):
  { ok: true; value: number | null } | { ok: false; error: string } {
  // METER ignores the input consistently, including allowed transitions into METER.
  if (unitType === "METER") return { ok: true, value: null };
  if (value === undefined) return { ok: true, value: fallback };
  if (value === null || value === "") return { ok: true, value: null };
  const quantity = parseNumericInput(value);
  return quantity !== null && Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= MAX_SALE_MINIMUM
    ? { ok: true, value: quantity }
    : { ok: false, error: `Minimum sale quantity must be a positive whole count, at most ${MAX_SALE_MINIMUM}.` };
}

export function parseSaleQuantityLimits(input: { minimumSaleQuantity?: unknown; maximumSaleQuantity?: unknown }, unitType: string,
  fallback: { minimumSaleQuantity?: number | null; maximumSaleQuantity?: number | null } = {}):
  { ok: true; minimum: number | null; maximum: number | null } | { ok: false; error: string } {
  const minimum = parseMinimumSaleQuantity(input.minimumSaleQuantity, unitType, fallback.minimumSaleQuantity);
  if (!minimum.ok) return minimum;
  const maximum = parseMinimumSaleQuantity(input.maximumSaleQuantity, unitType, fallback.maximumSaleQuantity);
  if (!maximum.ok) return { ok: false, error: maximum.error.replace("Minimum", "Maximum") };
  if (maximum.value !== null && maximum.value < (minimum.value ?? 1)) {
    return { ok: false, error: "Maximum sale quantity must be at least the minimum sale quantity." };
  }
  return { ok: true, minimum: minimum.value, maximum: maximum.value };
}

export function parseNonnegativeNumber(value: unknown, fallback: number): number | null {
  if (value === undefined || value === "") return fallback;
  const parsed = parseNumericInput(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

export function parseOptionalCoverage(value: unknown): number | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return parseNumericInput(value);
}

/** Full catalog saves require confirmed panel coverage, including legacy rows. */
export function parseMaterialCoverage(
  value: unknown,
  category: string,
  unitType: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const coverage = parseOptionalCoverage(value);
  if (requiresPanelCoverage(category, unitType) && (coverage === null || coverage <= 0)) {
    return { ok: false, error: "Enter a finite effective coverage greater than zero for dimensional panels." };
  }
  const blank = value === undefined || value === null ||
    (typeof value === "string" && !value.trim());
  if (!blank && (coverage === null || coverage <= 0)) {
    return { ok: false, error: "Effective coverage must be a finite number greater than zero or left blank." };
  }
  if (coverage !== null && unitType === "METER" && (category === "SPANDREL" || category === "STEEL_DECKING")) {
    try {
      panelMetersToMm(coverage, "Effective coverage", limits.panelCoverageM);
    } catch {
      return { ok: false, error: `Effective coverage must be at most ${limits.panelCoverageM} m and have at most three decimal places for spandrel and steel decking panels.` };
    }
  }
  return { ok: true, value: coverage };
}

export function parseRequiredPrice(value: unknown): number | null {
  const parsed = parseNumericInput(value);
  if (parsed === null || parsed <= 0) {
    return null;
  }
  return parsed;
}

/** Dialogs accept meters; catalog/API storage uses exact integer millimeters. */
export function parseMouldingUsableLength(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const length = parseNumericInput(value);
  try {
    const mm = panelMetersToMm(length ?? NaN, "Usable moulding length", limits.panelLengthM);
    return { ok: true, value: mm };
  } catch {
    return { ok: false, error: `Enter a usable moulding length greater than zero, at most ${limits.panelLengthM} m, with at most three decimal places.` };
  }
}

export function parseCanSellDirectly(value: unknown, fallback: boolean): boolean | null {
  return value === undefined ? fallback : typeof value === "boolean" ? value : null;
}

export function parseCatalogUnitType(
  value: unknown,
  fallback: CatalogUnitType | null = "METER",
): CatalogUnitType | null {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return isCatalogUnitType(value) ? value : null;
}

export function parseCatalogCategory(
  value: unknown,
  fallback: CatalogCategory | null = "ROOFING",
): CatalogCategory | null {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return isCatalogCategory(value) ? value : null;
}

export function parseFulfillmentMode(
  value: unknown,
  fallback: FulfillmentMode | null = "STOCKED",
): FulfillmentMode | null {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return isFulfillmentMode(value) ? value : null;
}

export function parseAllowedColors(value: unknown): string[] {
  return parseAllowedColorsInput(value);
}

export function parseMaterialAvailability(
  value: unknown,
  fallback: MaterialAvailability | null = "AVAILABLE",
): MaterialAvailability | null {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return isMaterialAvailability(value) ? value : null;
}

export type MaterialEstimatorRules = {
  availability: MaterialAvailability;
  profile: string | null;
  widthMm: number | null;
  thicknessMm: number | null;
  materialType: string | null;
  finish: string | null;
  stockLengthMm: number | null;
  overlapMm: number | null;
  minimumReusableOffcutMm: number | null;
  mouldingUsableLengthMm: number | null;
  ffdEligible: boolean;
};

type ParseEstimatorRulesResult =
  | { ok: true; data: MaterialEstimatorRules }
  | { ok: false; error: string };

function hasOwn(input: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

function parseOptionalTextField(
  input: Record<string, unknown>,
  key: string,
  fallback: string | null,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (!hasOwn(input, key)) return { ok: true, value: fallback };
  const value = input[key];
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: `${key} must be text or null.` };
  }
  const trimmed = value.trim();
  return { ok: true, value: trimmed || null };
}

function parseOptionalNumberField(
  input: Record<string, unknown>,
  key: string,
  fallback: number | null,
  options: { integer?: boolean; minimum: number; exclusiveMinimum?: boolean },
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (!hasOwn(input, key)) return { ok: true, value: fallback };
  const value = input[key];
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value === "string" && !value.trim()) {
    return { ok: true, value: null };
  }
  const parsed = parseNumericInput(value);
  if (parsed === null) {
    return { ok: false, error: `${key} must be a number or null.` };
  }
  const meetsMinimum = options.exclusiveMinimum
    ? parsed > options.minimum
    : parsed >= options.minimum;
  if (
    (options.integer && !Number.isInteger(parsed)) ||
    !meetsMinimum
  ) {
    const qualifier = options.exclusiveMinimum ? "greater than" : "at least";
    const integer = options.integer ? "whole number " : "";
    return {
      ok: false,
      error: `${key} must be a ${integer}${qualifier} ${options.minimum}.`,
    };
  }
  return { ok: true, value: parsed };
}

function parseBooleanField(
  input: Record<string, unknown>,
  key: string,
  fallback: boolean,
): { ok: true; value: boolean } | { ok: false; error: string } {
  if (!hasOwn(input, key)) return { ok: true, value: fallback };
  if (typeof input[key] !== "boolean") {
    return { ok: false, error: `${key} must be a boolean.` };
  }
  return { ok: true, value: input[key] };
}

export function validateFfdEligibility(
  rules: MaterialEstimatorRules,
  unitType: CatalogUnitType,
  category: CatalogCategory | string | null,
): string | null {
  if (!rules.ffdEligible) return null;
  if (category !== "ACCESSORIES") {
    return `FFD-eligible materials must use the ${CATALOG_CATEGORY_LABELS.ACCESSORIES} category.`;
  }
  if (unitType !== "PIECE") {
    return "FFD-eligible materials must use the PIECE unit type.";
  }
  if (rules.stockLengthMm === null || rules.stockLengthMm <= 0) {
    return "FFD-eligible materials require a positive stock length.";
  }
  if (
    rules.overlapMm === null ||
    rules.overlapMm < 0 ||
    rules.overlapMm >= rules.stockLengthMm
  ) {
    return "FFD overlap must be nonnegative and less than the stock length.";
  }
  if (
    rules.minimumReusableOffcutMm === null ||
    rules.minimumReusableOffcutMm <= 0 ||
    rules.minimumReusableOffcutMm > rules.stockLengthMm
  ) {
    return "FFD reusable offcut threshold must be positive and no greater than the stock length.";
  }
  return null;
}

export function parseMaterialListAvailability(
  value: string | null,
): { ok: true; availability: MaterialAvailability } | { ok: false; error: string } {
  if (value === null || value === "") {
    return { ok: true, availability: "AVAILABLE" };
  }
  if (!isMaterialAvailability(value)) {
    return { ok: false, error: "Unknown material availability." };
  }
  return { ok: true, availability: value };
}

export function parseMaterialEstimatorRules(
  input: Record<string, unknown>,
  unitType: CatalogUnitType,
  fallback: Partial<MaterialEstimatorRules> = {},
  category: CatalogCategory | string | null = null,
): ParseEstimatorRulesResult {
  const availability = parseMaterialAvailability(
    input.availability,
    fallback.availability ?? "AVAILABLE",
  );
  if (!availability) {
    return { ok: false, error: "Unknown material availability." };
  }

  const profile = parseOptionalTextField(
    input,
    "profile",
    fallback.profile ?? null,
  );
  if (!profile.ok) return profile;
  const materialType = parseOptionalTextField(
    input,
    "materialType",
    fallback.materialType ?? null,
  );
  if (!materialType.ok) return materialType;
  const finish = parseOptionalTextField(
    input,
    "finish",
    fallback.finish ?? null,
  );
  if (!finish.ok) return finish;

  const widthMm = parseOptionalNumberField(
    input,
    "widthMm",
    fallback.widthMm ?? null,
    { minimum: 0, exclusiveMinimum: true },
  );
  if (!widthMm.ok) return widthMm;
  const thicknessMm = parseOptionalNumberField(
    input,
    "thicknessMm",
    fallback.thicknessMm ?? null,
    { minimum: 0, exclusiveMinimum: true },
  );
  if (!thicknessMm.ok) return thicknessMm;
  const stockLengthMm = parseOptionalNumberField(
    input,
    "stockLengthMm",
    fallback.stockLengthMm ?? null,
    { integer: true, minimum: 0, exclusiveMinimum: true },
  );
  if (!stockLengthMm.ok) return stockLengthMm;
  const overlapMm = parseOptionalNumberField(
    input,
    "overlapMm",
    fallback.overlapMm ?? null,
    { integer: true, minimum: 0 },
  );
  if (!overlapMm.ok) return overlapMm;
  const minimumReusableOffcutMm = parseOptionalNumberField(
    input,
    "minimumReusableOffcutMm",
    fallback.minimumReusableOffcutMm ?? null,
    { integer: true, minimum: 0, exclusiveMinimum: true },
  );
  if (!minimumReusableOffcutMm.ok) return minimumReusableOffcutMm;
  const mouldingUsableLengthMm = parseOptionalNumberField(input, "mouldingUsableLengthMm",
    fallback.mouldingUsableLengthMm ?? null, { integer: true, minimum: 0, exclusiveMinimum: true });
  if (!mouldingUsableLengthMm.ok) return mouldingUsableLengthMm;
  if (mouldingUsableLengthMm.value !== null || supportsMouldingConfiguration(category, unitType, profile.value)) {
    try { assertMouldingUsableLengthMm(mouldingUsableLengthMm.value); }
    catch { return { ok: false, error: `Spandrel mouldings require a usable length greater than zero and at most ${limits.panelLengthM * 1000} whole millimeters.` }; }
  }
  const ffdEligible = parseBooleanField(
    input,
    "ffdEligible",
    fallback.ffdEligible ?? false,
  );
  if (!ffdEligible.ok) return ffdEligible;

  const rules: MaterialEstimatorRules = {
    availability,
    profile: profile.value,
    widthMm: widthMm.value,
    thicknessMm: thicknessMm.value,
    materialType: materialType.value,
    finish: finish.value,
    stockLengthMm: stockLengthMm.value,
    overlapMm: overlapMm.value,
    minimumReusableOffcutMm: minimumReusableOffcutMm.value,
    mouldingUsableLengthMm: mouldingUsableLengthMm.value,
    ffdEligible: ffdEligible.value,
  };
  if (category === "STEEL_DECKING" && unitType !== "METER") {
    return { ok: false, error: "Steel decking panels must use the Linear meter unit." };
  }
  if (rules.profile === SPANDREL_PANEL_PROFILE && (category !== "SPANDREL" || unitType !== "METER")) {
    return { ok: false, error: "Spandrel panels must use Spandrel / eaves and the Linear meter unit." };
  }
  if (rules.profile === SPANDREL_MOULDING_PROFILE && (category !== "SPANDREL" || unitType !== "PIECE")) {
    return { ok: false, error: "Spandrel mouldings must use Spandrel / eaves and the Piece unit." };
  }
  if (DECKING_PROFILES.some((value) => value === rules.profile) && category !== "STEEL_DECKING") {
    return { ok: false, error: "Webdeck and Flatdeck profiles must use the Steel decking category." };
  }
  const eligibilityError = validateFfdEligibility(rules, unitType, category);
  return eligibilityError
    ? { ok: false, error: eligibilityError }
    : { ok: true, data: rules };
}
