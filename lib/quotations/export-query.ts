import { type IssuedQuotationView } from "@/lib/quotation-types";
import { formatQuotationNumber } from "./document";

export type QuotationExportQuery = { view: IssuedQuotationView; q: string | null };

export class QuotationExportQueryError extends Error {
  readonly status = 400;
  readonly code = "INVALID_QUOTATION_EXPORT_QUERY";
}

export function parseQuotationExportQuery(params: URLSearchParams): QuotationExportQuery {
  for (const key of params.keys()) {
    if (!["view", "q"].includes(key) || params.getAll(key).length !== 1) {
      throw new QuotationExportQueryError("Unsupported or repeated quotation export filter.");
    }
  }
  const view = params.get("view") ?? "active";
  if (view !== "active" && view !== "sold" && view !== "rejected" && view !== "archived") {
    throw new QuotationExportQueryError("Select an issued quotation view to export.");
  }
  const search = params.get("q") ?? "";
  if (search.length > 200 || /[\u0000-\u001f\u007f]/u.test(search)) {
    throw new QuotationExportQueryError("Search must contain at most 200 characters without control characters.");
  }
  return { view, q: search.trim() || null };
}

/** Share the table's search predicate so displayed and exported references agree. */
export function quotationMatchesSearch(quotation: {
  id: string; clientName: string; createdAt: string | Date;
}, search: string | null): boolean {
  const query = search?.trim().toLowerCase();
  if (!query) return true;
  return quotation.clientName.toLowerCase().includes(query) ||
    formatQuotationNumber({ ...quotation, createdAt: new Date(quotation.createdAt).toISOString() }).toLowerCase().includes(query);
}
