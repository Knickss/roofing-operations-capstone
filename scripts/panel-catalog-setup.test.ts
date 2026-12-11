import { describe, expect, it } from "vitest";
import type { Material } from "../lib/generated/prisma/client";
import { assertPanelCatalogFixtureUrl, assertPanelCatalogTargetUrl, buildPanelCatalogPlan } from "./panel-catalog-setup";
import { STEEL_DECKING_VARIANTS } from "../lib/catalog/panel-catalog";

function material(overrides: Partial<Material> = {}): Material {
  return { id: "fixture", name: "Edited product", sku: "SPAN-040", category: "SPANDREL", unitType: "METER",
    profile: null, effectiveCoverage: null, thicknessMm: 0.4, widthMm: null, pricePerMeter: 123,
    canSellDirectly: false, availability: "UNAVAILABLE", fulfillmentMode: "STOCKED", stockQuantity: 12,
    reorderLevel: 7, wasteFactor: 1.2, allowedColors: ["White"], materialType: "Edited steel", finish: "Edited finish",
    stockLengthMm: null, overlapMm: null, minimumReusableOffcutMm: null, mouldingUsableLengthMm: null, minimumSaleQuantity: null, maximumSaleQuantity: null, ffdEligible: false,
    createdAt: new Date("2026-10-01"), updatedAt: new Date("2026-10-01"), ...overrides };
}

describe("scoped panel setup planning", () => {
  it("inserts seven decking products and reports absent spandrel without creating it", () => {
    const plan = buildPanelCatalogPlan([]);
    expect(plan.entries.filter(({ action }) => action === "INSERT")).toHaveLength(7);
    expect(plan.entries.filter(({ action }) => action === "MISSING")).toHaveLength(8);
    for (const entry of plan.entries.filter(({ action }) => action === "INSERT")) {
      expect(entry.changes).toMatchObject({ stockQuantity: 0, reorderLevel: 0, canSellDirectly: true, wasteFactor: 1, fulfillmentMode: "MADE_TO_ORDER" });
    }
  });
  it("limits existing panel changes to confirmed coverage and missing role", () => {
    const before = material();
    expect(buildPanelCatalogPlan([before]).entries[0]).toMatchObject({ action: "UPDATE", changes: { profile: "SPANDREL_PANEL", effectiveCoverage: 0.14 } });
    expect(Object.keys(buildPanelCatalogPlan([before]).entries[0].changes).sort()).toEqual(["effectiveCoverage", "profile"]);
    expect(before.effectiveCoverage).toBeNull();
    const unrelated = material({ sku: "CUSTOM-SPAN", category: "SPANDREL" });
    expect(buildPanelCatalogPlan([before, unrelated])).toEqual(buildPanelCatalogPlan([before]));
  });
  it.each([{ unitType: "PIECE" }, { category: "HARDWARE" }, { profile: "OTHER" }, { ffdEligible: true }, { thicknessMm: 0.8 }])(
    "rejects a confirmed spandrel SKU with incompatible identity %j", (change) => {
      expect(buildPanelCatalogPlan([material(change)]).entries[0]).toMatchObject({ action: "CONFLICT", changes: {} });
    },
  );
  it("accepts only matching structured decking identity while preserving edited settings", () => {
    const variant = STEEL_DECKING_VARIANTS[0];
    const before = material({ ...variant, effectiveCoverage: 0.98, pricePerMeter: 777 });
    const entry = buildPanelCatalogPlan([before]).entries.find(({ sku }) => sku === variant.sku);
    expect(entry).toMatchObject({ action: "UNCHANGED", changes: {} });
    for (const change of [{ unitType: "PIECE" }, { widthMm: 600 }, { thicknessMm: 1.5 }, { profile: null }, { category: "ROOFING" }, { ffdEligible: true }]) {
      expect(buildPanelCatalogPlan([{ ...before, ...change }]).entries.find(({ sku }) => sku === variant.sku)).toMatchObject({ action: "CONFLICT", changes: {} });
    }
  });
  it("changes the preview fingerprint when a selected record changes", () => {
    expect(buildPanelCatalogPlan([material()]).fingerprint).not.toBe(buildPanelCatalogPlan([material({ pricePerMeter: 777 })]).fingerprint);
  });
  it.each([false, true])("preserves every existing decking eligibility %s, including coverage backfills", (canSellDirectly) => {
    for (const variant of STEEL_DECKING_VARIANTS) {
      for (const effectiveCoverage of [variant.effectiveCoverage, null, 0]) {
        const before = material({ ...variant, canSellDirectly, effectiveCoverage });
        const entry = buildPanelCatalogPlan([before]).entries.find(({ sku }) => sku === variant.sku)!;
        expect(entry.changes).not.toHaveProperty("canSellDirectly");
        expect(entry.changes).toEqual(effectiveCoverage ? {} : { effectiveCoverage: variant.effectiveCoverage });
        expect(entry.before?.canSellDirectly).toBe(canSellDirectly);
      }
    }
  });
  it.each([false, true])("preserves existing spandrel panel and moulding eligibility %s", (canSellDirectly) => {
    for (const unitType of ["METER", "PIECE"]) {
      const before = material({ sku: unitType === "METER" ? "SPAN-040" : "SPAN-ACC-06", unitType, canSellDirectly });
      const entry = buildPanelCatalogPlan([before]).entries.find(({ sku }) => sku === before.sku)!;
      expect(entry.changes).not.toHaveProperty("canSellDirectly");
      expect(entry.before?.canSellDirectly).toBe(canSellDirectly);
    }
  });
  it("rejects a moulding SKU collision with a different known nominal width", () => {
    const plan = buildPanelCatalogPlan([material({ sku: "SPAN-ACC-06", unitType: "PIECE", widthMm: 304.8 })]);
    expect(plan.entries.find(({ sku }) => sku === "SPAN-ACC-06")).toMatchObject({ action: "CONFLICT", changes: {} });
  });
  it.each([undefined, "postgresql://localhost/production", "postgresql://example.invalid/roofing_panel_catalog_review_01234567", "https://localhost/roofing_panel_catalog_review_01234567"])(
    "rejects an unconfirmed fixture target %s", (url) => expect(() => assertPanelCatalogFixtureUrl(url)).toThrow(),
  );
  it("accepts only the dedicated loopback fixture names", () => {
    expect(() => assertPanelCatalogFixtureUrl("postgresql://postgres@127.0.0.1:55451/roofing_panel_catalog_review_01234567")).not.toThrow();
  });
  it("requires an explicit hosted project and binds the preview to its database identity", () => {
    const ref = "aaaaaaaaaaaaaaaaaaaa";
    const url = `postgresql://app.${ref}:fixture-password@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require`;
    expect(() => assertPanelCatalogTargetUrl(url)).toThrow(/isolated/);
    const identity = assertPanelCatalogTargetUrl(url, { supabaseProjectRef: ref });
    const other = assertPanelCatalogTargetUrl(url.replaceAll(ref, "bbbbbbbbbbbbbbbbbbbb"), { supabaseProjectRef: "bbbbbbbbbbbbbbbbbbbb" });
    expect(buildPanelCatalogPlan([material()], identity).fingerprint).not.toBe(buildPanelCatalogPlan([material()], other).fingerprint);
    expect(identity).not.toContain("fixture-password");
    expect(() => assertPanelCatalogTargetUrl(`postgresql://app:fixture-password@db.${ref}.supabase.co/postgres?sslmode=verify-full`, { supabaseProjectRef: ref })).not.toThrow();
  });
  it.each([
    "postgresql://app.bbbbbbbbbbbbbbbbbbbb:private@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require",
    "postgresql://app.aaaaaaaaaaaaaaaaaaaa:private@other.example/postgres?sslmode=require",
    "postgresql://app.aaaaaaaaaaaaaaaaaaaa:private@aws-0-ap-southeast-1.pooler.supabase.com:5432/other?sslmode=require",
    "postgresql://app.aaaaaaaaaaaaaaaaaaaa:private@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres",
    "postgresql://app.aaaaaaaaaaaaaaaaaaaa:private@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require&schema=other",
    "https://app.aaaaaaaaaaaaaaaaaaaa:private@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require",
  ])("rejects mismatched hosted target without exposing credentials", (url) => {
    expect(() => assertPanelCatalogTargetUrl(url, { supabaseProjectRef: "aaaaaaaaaaaaaaaaaaaa" })).toThrow(/explicitly confirmed/);
    try { assertPanelCatalogTargetUrl(url, { supabaseProjectRef: "aaaaaaaaaaaaaaaaaaaa" }); }
    catch (error) { expect(String(error)).not.toContain("private"); }
  });
});
