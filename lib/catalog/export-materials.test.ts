import { describe, expect, it } from "vitest";
import {
  MATERIAL_CSV_COLUMNS,
  buildMaterialsCsv,
  materialToCsvRow,
  materialsCsvFilename,
} from "./export-materials";

const rib = {
  name: 'Corrugated "rib", 0.40',
  sku: "HS-001",
  category: "ROOFING",
  fulfillmentMode: "STOCKED",
  unitType: "METER",
  pricePerMeter: 245,
  effectiveCoverage: 0.76,
  stockQuantity: 120,
  reorderLevel: 20,
  allowedColors: ["Red", "Blue"],
};

describe("materialToCsvRow", () => {
  it("exports the configured usable moulding length in meters", () => {
    expect(materialToCsvRow({ ...rib, category: "SPANDREL", unitType: "PIECE", mouldingUsableLengthMm: 2123 }, "Active")[7]).toBe("2.123");
  });
  it("exports decking with its category, meter rate and installed coverage", () => {
    expect(materialToCsvRow({ ...rib, name: "Flatdeck 24-inch 0.80 mm", category: "STEEL_DECKING", pricePerMeter: 350,
      effectiveCoverage: 0.46, fulfillmentMode: "MADE_TO_ORDER" }, "Active").slice(1, 7)).toEqual([
      "Flatdeck 24-inch 0.80 mm", "Steel decking", "Supplier-order", "Linear meter", "350.00", "0.46",
    ]);
  });
  it("maps catalog fields into spreadsheet-friendly values", () => {
    expect(materialToCsvRow(rib, "Active")).toEqual([
      "HS-001",
      'Corrugated "rib", 0.40',
      "Roofing profiles",
      "In-store stock",
      "Linear meter",
      "245.00",
      "0.76",
      "",
      "120",
      "20",
      "Red, Blue",
      "Active",
    ]);
  });

  it("leaves optional catalog fields blank", () => {
    expect(
      materialToCsvRow(
        {
          name: "Custom flashing",
          pricePerMeter: 80,
          fulfillmentMode: "MADE_TO_ORDER",
        },
        "Archived",
      ),
    ).toEqual([
      "",
      "Custom flashing",
      "Uncategorized",
      "Supplier-order",
      "",
      "80.00",
      "",
      "",
      "",
      "",
      "",
      "Archived",
    ]);
  });
});

describe("buildMaterialsCsv", () => {
  it("includes a header row and escaped product values", () => {
    const csv = buildMaterialsCsv([rib], "Active");
    const [header, row] = csv.split("\r\n");

    expect(header).toBe(
      MATERIAL_CSV_COLUMNS.map((column) => `"${column}"`).join(","),
    );
    expect(row).toContain('"Corrugated ""rib"", 0.40"');
    expect(row).toContain('"Red, Blue"');
  });
});

describe("materialsCsvFilename", () => {
  it("uses the Manila calendar date", () => {
    expect(
      materialsCsvFilename(
        "active",
        new Date("2026-09-16T02:00:00.000Z"),
      ),
    ).toBe("products-active-2026-09-16.csv");
  });
});
