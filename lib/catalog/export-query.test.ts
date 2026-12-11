import { describe, expect, it } from "vitest";
import { matchesInventoryExport, parseInventoryExportQuery } from "./export-query";

describe("inventory export filters", () => {
  it("accepts and isolates the Steel decking inventory category", () => {
    const query = parseInventoryExportQuery(new URLSearchParams("category=STEEL_DECKING&fulfillment=MADE_TO_ORDER"));
    expect(query.category).toBe("STEEL_DECKING");
    expect(matchesInventoryExport({ name: "Deck", category: "STEEL_DECKING", fulfillmentMode: "MADE_TO_ORDER" }, query)).toBe(true);
    expect(matchesInventoryExport({ name: "Deck", category: "ROOFING", fulfillmentMode: "MADE_TO_ORDER" }, query)).toBe(false);
  });
  it("normalizes the default and selected catalog filters", () => {
    expect(parseInventoryExportQuery(new URLSearchParams())).toEqual({ availability: "AVAILABLE", category: null, fulfillment: null, q: null });
    expect(parseInventoryExportQuery(new URLSearchParams("availability=UNAVAILABLE&category=HARDWARE&fulfillment=STOCKED&q= bolt "))).toEqual({ availability: "UNAVAILABLE", category: "HARDWARE", fulfillment: "STOCKED", q: "bolt" });
  });
  it.each(["availability=ALL", "category=other", "fulfillment=DELIVERY", "q=one&q=two", "actor=forged", `q=${"x".repeat(81)}`, "q=%00", "q=%0Atext"])("rejects invalid or ambiguous %s", (query) => {
    expect(() => parseInventoryExportQuery(new URLSearchParams(query))).toThrow();
  });
  it("shares case-insensitive name/SKU, category, fulfillment and legacy defaults with the page", () => {
    const filter = parseInventoryExportQuery(new URLSearchParams("category=HARDWARE&fulfillment=STOCKED&q= bolt "));
    expect(matchesInventoryExport({ name: "BOLT", category: "HARDWARE" }, filter)).toBe(true);
    expect(matchesInventoryExport({ name: "Fastener", sku: "HS-bolt", category: "HARDWARE", fulfillmentMode: "STOCKED" }, filter)).toBe(true);
    expect(matchesInventoryExport({ name: "Bolt", category: "ROOFING" }, filter)).toBe(false);
    expect(matchesInventoryExport({ name: "Bolt", category: "HARDWARE", fulfillmentMode: "MADE_TO_ORDER" }, filter)).toBe(false);
    expect(matchesInventoryExport({ name: "Legacy roof" }, { q: null, category: "ROOFING", fulfillment: "STOCKED" })).toBe(true);
  });
});
