export type ThemePreference = "light" | "dark" | "system";

export const APPEARANCE_STORAGE_KEY = "roofing-appearance";

export function isThemePreference(value: string | undefined): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}
