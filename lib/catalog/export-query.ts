import { CATALOG_CATEGORIES, FULFILLMENT_MODES, matchesFulfillmentFilter, type CatalogCategory, type FulfillmentMode } from "./constants";

export type InventoryExportQuery = {
  availability: "AVAILABLE" | "UNAVAILABLE";
  category: CatalogCategory | null;
  fulfillment: FulfillmentMode | null;
  q: string | null;
};

export class InventoryExportQueryError extends Error {
  readonly status = 400;
  readonly code = "INVALID_INVENTORY_EXPORT_QUERY";
}

export function parseInventoryExportQuery(params: URLSearchParams): InventoryExportQuery {
  for (const key of params.keys()) {
    if (!["availability", "category", "fulfillment", "q"].includes(key) || params.getAll(key).length !== 1) {
      throw new InventoryExportQueryError("Unsupported or repeated inventory export filter.");
    }
  }
  const availability = params.get("availability") || "AVAILABLE";
  if (availability !== "AVAILABLE" && availability !== "UNAVAILABLE") throw new InventoryExportQueryError("Invalid catalog status.");
  const category = params.get("category");
  const fulfillment = params.get("fulfillment");
  const rawSearch = params.get("q") ?? "";
  const q = rawSearch.trim() || null;
  if ((q && q.length > 80) || /[\u0000-\u001f\u007f]/u.test(rawSearch)) throw new InventoryExportQueryError("Search must contain at most 80 characters without control characters.");
  if (category && category !== "ALL" && !CATALOG_CATEGORIES.includes(category as CatalogCategory)) throw new InventoryExportQueryError("Invalid category.");
  if (fulfillment && fulfillment !== "ALL" && !FULFILLMENT_MODES.includes(fulfillment as FulfillmentMode)) throw new InventoryExportQueryError("Invalid fulfillment.");
  return { availability, category: !category || category === "ALL" ? null : category as CatalogCategory,
    fulfillment: !fulfillment || fulfillment === "ALL" ? null : fulfillment as FulfillmentMode, q };
}

// The catalog and export share these exact predicates, including legacy defaults.
export function matchesInventoryExport(material: { name: string; sku?: string | null; category?: string; fulfillmentMode?: string }, query: Pick<InventoryExportQuery, "q" | "category" | "fulfillment">) {
  const q = query.q?.trim().toLowerCase() || "";
  return (material.name.toLowerCase().includes(q) || Boolean(material.sku?.toLowerCase().includes(q))) &&
    (!query.category || (material.category || "ROOFING") === query.category) &&
    matchesFulfillmentFilter(material.fulfillmentMode, query.fulfillment ?? "ALL");
}
