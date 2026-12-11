import { describe, expect, it } from "vitest";
import { parsePricelistCsv, parsePrice, UNAVAILABLE_PLACEHOLDER_PRICE } from "./pricelist";

describe("parsePrice", () => {
  it("parses per-meter, per-piece, per-box, and quoted thousands", () => {
    expect(parsePrice("263 per meter")).toEqual({
      amount: 263,
      unitType: "METER",
    });
    expect(parsePrice("83/meter")).toEqual({ amount: 83, unitType: "METER" });
    expect(parsePrice("213/pc")).toEqual({ amount: 213, unitType: "PIECE" });
    expect(parsePrice("2.50/pc")).toEqual({ amount: 2.5, unitType: "PIECE" });
    expect(parsePrice("462/box")).toEqual({ amount: 462, unitType: "BOX" });
    expect(parsePrice('"2,000"') ?? parsePrice("2,000")).toEqual({
      amount: 2000,
      unitType: "PIECE",
    });
    expect(parsePrice("2,645/pc")).toEqual({
      amount: 2645,
      unitType: "PIECE",
    });
    expect(parsePrice("493/pc 8.24kg")).toEqual({
      amount: 493,
      unitType: "PIECE",
    });
  });

  it("rejects missing or zero prices", () => {
    expect(parsePrice("")).toBeNull();
    expect(parsePrice("   ")).toBeNull();
    expect(parsePrice("0")).toBeNull();
    expect(parsePrice("0/pc")).toBeNull();
  });
});

describe("parsePricelistCsv", () => {
  const snippet = [
    '"METAL ROOF - Green, Blue, Maroon, Beige, and Brown",',
    "0.40mm,263 per meter",
    '"METAL ROOF - Terracota,  and Gray",',
    "0.40mm,297 per meter",
    "1 X 1 1/2,",
    "3 X 4,",
  ].join("\n");

  it("groups same-price metal-roof colors and ignores unpriced non-product rows", () => {
    const variants = parsePricelistCsv(snippet);
    expect(variants).toHaveLength(2);
    expect(variants.map((item) => item.sku)).toEqual([
      "ROOF-040-STD",
      "ROOF-040-PREM",
    ]);
    expect(variants.every((item) => item.unitPrice > 0)).toBe(true);
    expect(
      variants.every(
        (item) =>
          item.availability === "AVAILABLE" &&
          item.ffdEligible === false,
      ),
    ).toBe(true);
    expect(variants.find((item) => item.sku === "ROOF-040-STD")).toMatchObject({
      name: "Metal Roof Rib-Type 0.40mm",
      unitType: "METER",
      category: "ROOFING",
      unitPrice: 263,
      fulfillmentMode: "MADE_TO_ORDER",
      allowedColors: ["Green", "Blue", "Maroon", "Beige", "Brown"],
      effectiveCoverage: 1,
    });
    expect(variants.find((item) => item.sku === "ROOF-040-PREM")).toMatchObject({
      name: "Metal Roof Rib-Type 0.40mm Terracotta / Gray",
      unitPrice: 297,
      fulfillmentMode: "MADE_TO_ORDER",
      allowedColors: ["Terracotta", "Gray"],
      effectiveCoverage: 1,
    });
  });

  it("imports unpriced structural sizes as archived 1-peso SKUs", () => {
    const snippet = [
      "GALVANIZED TUBULAR,",
      "Thickness 1.20mm,",
      "1 X 1 1/2,",
      "1 X 1,297/pc",
      "GALVANIZED C-PURLINS,",
      "Thickness 1.20mm,",
      "2 X 8,",
      "2 X 3,493/pc 8.24kg",
    ].join("\n");
    const variants = parsePricelistCsv(snippet);

    expect(variants).toHaveLength(4);
    expect(variants.find((item) => item.sku === "TUB-120-1X1-12")).toMatchObject({
      name: "Galvanized Tubular 1.20mm 1 X 1 1/2",
      unitPrice: UNAVAILABLE_PLACEHOLDER_PRICE,
      availability: "UNAVAILABLE",
      unitType: "PIECE",
      category: "STRUCTURAL",
      fulfillmentMode: "MADE_TO_ORDER",
    });
    expect(variants.find((item) => item.sku === "TUB-120-1X1")).toMatchObject({
      unitPrice: 297,
      availability: "AVAILABLE",
    });
    expect(variants.find((item) => item.sku === "PUR-120-2X8")).toMatchObject({
      name: "Galvanized C-Purlin 1.20mm 2 X 8",
      unitPrice: UNAVAILABLE_PLACEHOLDER_PRICE,
      availability: "UNAVAILABLE",
      unitType: "PIECE",
      category: "STRUCTURAL",
    });
    expect(variants.find((item) => item.sku === "PUR-120-2X3")).toMatchObject({
      name: "Galvanized C-Purlin 1.20mm 2 X 3 (8.24kg)",
      unitPrice: 493,
      availability: "AVAILABLE",
    });
  });

});
