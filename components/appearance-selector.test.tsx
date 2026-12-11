import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AppearanceSelector } from "./appearance-selector";
import { UserPreferencesProvider } from "./user-preferences-provider";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import { TooltipProvider } from "@/components/ui/tooltip";

it("renders appearance controls on public pages before an account is available", () => {
  expect(renderToStaticMarkup(<TooltipProvider><AppearanceSelector /></TooltipProvider>)).toContain('aria-label="Appearance"');
});

it("renders appearance controls within the authenticated preferences provider", () => {
  expect(renderToStaticMarkup(<TooltipProvider><UserPreferencesProvider initialPreferences={{ ...DEFAULT_USER_PREFERENCES, appearance: "dark" }}><AppearanceSelector /></UserPreferencesProvider></TooltipProvider>)).toContain('aria-label="Appearance"');
});
