import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import POSPage from "./pos-client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/business-rules-provider", () => ({ useBusinessRules: () => DEFAULT_BUSINESS_RULES }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "fixture-user" }) }));
vi.mock("@/components/pos/use-pos-checkout", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/pos/use-pos-checkout")>();
  const { STEEL_DECKING_VARIANTS } = await import("@/lib/catalog/panel-catalog");
  const base = { sku: null, stockQuantity: 1000, availability: "AVAILABLE", canSellDirectly: true, pricePerMeter: 80 };
  const panel = { ...base, id: "panel", name: "Plain spandrel", category: "SPANDREL", unitType: "METER", allowedColors: ["White"] };
  return { usePosCheckout: (options: Parameters<typeof original.usePosCheckout>[0]) => ({
    ...original.usePosCheckout({ ...options, loadCatalog: false }), isLoadingCatalog: false,
    materials: [panel,
      ...STEEL_DECKING_VARIANTS.map((variant) => ({ ...base, ...variant, id: variant.sku, pricePerMeter: variant.unitPrice })),
      { ...panel, id: "wood", name: "Woodseries spandrel", allowedColors: [] },
      { ...base, id: "deck", name: "Webdeck", category: "STEEL_DECKING", unitType: "METER" },
      { ...base, id: "mould", name: "Manual moulding", category: "SPANDREL", unitType: "PIECE" },
      { ...base, id: "roof", name: "Ribtype", category: "ROOFING", unitType: "METER" },
      { ...panel, id: "disabled", name: "Disabled panel", canSellDirectly: false },
      { ...panel, id: "archived", name: "Archived panel", availability: "UNAVAILABLE" }],
  }) };
});

it("offers panel ordering and Steel decking filters while preserving eligibility and separate piece adds", () => {
  const html = renderToStaticMarkup(createElement(POSPage));
  expect(html).toContain("Steel decking");
  for (const name of ["Plain spandrel", "Woodseries spandrel", "Webdeck"]) {
    expect(html).toContain(`aria-label="Order panels for ${name}"`);
  }
  expect(html).toContain('aria-label="Add Manual moulding to basket"');
  expect(html).toContain('aria-label="Order sheets for Ribtype"');
  expect(html).not.toContain("Disabled panel");
  expect(html).not.toContain("Archived panel");
  expect(html).not.toMatch(/estimator.only/i);
});

it("offers panel ordering for all seven enabled decking variants", async () => {
  const { STEEL_DECKING_VARIANTS } = await import("@/lib/catalog/panel-catalog");
  const html = renderToStaticMarkup(createElement(POSPage));
  for (const variant of STEEL_DECKING_VARIANTS) {
    expect(html).toContain(`aria-label="Order panels for ${variant.name}"`);
  }
});
