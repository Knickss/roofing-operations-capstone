import {
  CATALOG_UNIT_LABELS,
  formatCategoryLabel,
  formatFulfillmentLabel,
  isCatalogUnitType,
} from "@/lib/catalog/constants";
import { serializeCsv } from "@/lib/csv";

export const MATERIAL_CSV_COLUMNS = [
  "SKU",
  "Product",
  "Category",
  "Fulfillment",
  "Unit",
  "Unit price",
  "Effective coverage (m)",
  "Usable moulding length (m)",
  "Stock quantity",
  "Reorder level",
  "Allowed colors",
  "Status",
] as const;

export type MaterialCsvStatus = "Active" | "Archived";

export type MaterialCsvSource = {
  name: string;
  sku?: string | null;
  category?: string;
  fulfillmentMode?: string;
  unitType?: string;
  pricePerMeter: number;
  effectiveCoverage?: number | null;
  mouldingUsableLengthMm?: number | null;
  stockQuantity?: number;
  reorderLevel?: number;
  allowedColors?: string[];
};

function formatUnitTypeLabel(unitType?: string | null): string {
  if (isCatalogUnitType(unitType)) {
    return CATALOG_UNIT_LABELS[unitType];
  }
  return unitType || "";
}

export function materialToCsvRow(
  material: MaterialCsvSource,
  status: MaterialCsvStatus,
): string[] {
  return [
    material.sku?.trim() || "",
    material.name,
    formatCategoryLabel(material.category),
    formatFulfillmentLabel(material.fulfillmentMode),
    formatUnitTypeLabel(material.unitType),
    Number(material.pricePerMeter || 0).toFixed(2),
    material.effectiveCoverage == null
      ? ""
      : String(material.effectiveCoverage),
    material.mouldingUsableLengthMm == null ? "" : String(material.mouldingUsableLengthMm / 1000),
    material.stockQuantity ?? "",
    material.reorderLevel ?? "",
    (material.allowedColors ?? []).join(", "),
    status,
  ].map((value) => String(value));
}

export function buildMaterialsCsv(
  materials: readonly MaterialCsvSource[],
  status: MaterialCsvStatus,
): string {
  return serializeCsv([
    [...MATERIAL_CSV_COLUMNS],
    ...materials.map((material) => materialToCsvRow(material, status)),
  ]);
}

export function materialsCsvFilename(
  catalogTab: "active" | "archived",
  now = new Date(),
): string {
  const date = now.toLocaleDateString("en-CA", {
    timeZone: "Asia/Manila",
  });
  return `products-${catalogTab}-${date}.csv`;
}
