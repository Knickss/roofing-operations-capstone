import type { ThemePreference } from "@/lib/appearance";
import type { RoofLengthMode } from "@/lib/estimator/types";
import type { QuotationLifecycleView } from "@/lib/quotation-types";
import { internalDestination } from "@/lib/auth/session-policy";

// Personal presentation/workflow data only. Never use metadata for authorization.
export const PREFERENCES_METADATA_KEY = "roofing_preferences";
export const TABLE_PAGE_SIZES = [5, 10, 15, 20, 50] as const;
export const LANDING_PAGES = [
  { value: "/", label: "Dashboard" },
  { value: "/estimator", label: "Estimator" },
  { value: "/quotations", label: "Quotations" },
  { value: "/pos", label: "Point of Sale" },
] as const;

export type UserPreferences = {
  appearance: ThemePreference;
  tablePageSize: (typeof TABLE_PAGE_SIZES)[number];
  landingPage: (typeof LANDING_PAGES)[number]["value"];
  estimatorPitchDegrees: number;
  estimatorLengthMode: RoofLengthMode;
  estimatorRedirectToDrafts: boolean;
  quotationsDefaultTab: QuotationLifecycleView;
  posQuotationsDefaultTab: "approved" | "outstanding";
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  appearance: "system", tablePageSize: 20, landingPage: "/",
  estimatorPitchDegrees: 15, estimatorLengthMode: "HORIZONTAL_RUN",
  estimatorRedirectToDrafts: false, quotationsDefaultTab: "active",
  posQuotationsDefaultTab: "approved",
};

export class PreferenceValidationError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

function validPreference(key: keyof UserPreferences, value: unknown): boolean {
  switch (key) {
    case "appearance": return value === "light" || value === "dark" || value === "system";
    case "tablePageSize": return TABLE_PAGE_SIZES.some((size) => size === value);
    case "landingPage": return LANDING_PAGES.some((page) => page.value === value);
    case "estimatorPitchDegrees": return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 88.99;
    case "estimatorLengthMode": return value === "HORIZONTAL_RUN" || value === "SLOPE_LENGTH";
    case "estimatorRedirectToDrafts": return typeof value === "boolean";
    case "quotationsDefaultTab": return typeof value === "string" && ["drafts", "active", "sold", "rejected", "archived"].includes(value);
    case "posQuotationsDefaultTab": return value === "approved" || value === "outstanding";
  }
}

export function parsePreferencePatch(value: unknown): Partial<UserPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length === 0) {
    throw new PreferenceValidationError("Choose preferences to save.");
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!Object.hasOwn(DEFAULT_USER_PREFERENCES, key)) throw new PreferenceValidationError("Unsupported preference.", key);
    if (!validPreference(key as keyof UserPreferences, entry)) throw new PreferenceValidationError(
      key === "estimatorPitchDegrees" ? "Enter a roof pitch from 0 to 88.99 degrees." : "Choose a supported preference value.", key,
    );
  }
  return value as Partial<UserPreferences>;
}

// Metadata is user-editable, including outside our UI. Validate each value on read.
export function resolveUserPreferences(metadata: unknown): UserPreferences {
  const result = { ...DEFAULT_USER_PREFERENCES };
  if (!metadata || typeof metadata !== "object" || !(PREFERENCES_METADATA_KEY in metadata)) return result;
  const stored: unknown = metadata[PREFERENCES_METADATA_KEY];
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return result;
  for (const [key, value] of Object.entries(stored)) {
    if (Object.hasOwn(result, key) && validPreference(key as keyof UserPreferences, value)) Object.assign(result, { [key]: value });
  }
  return result;
}

export function preferredLoginDestination(requested: unknown, metadata: unknown): string {
  const destination = internalDestination(requested);
  if (requested === "/") return "/";
  return destination === "/" ? resolveUserPreferences(metadata).landingPage : destination;
}
