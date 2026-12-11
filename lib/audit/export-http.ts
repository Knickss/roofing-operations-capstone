import "server-only";
import { NextResponse } from "next/server";
import { AuditQueryError } from "./query";
import { InventoryExportQueryError } from "@/lib/catalog/export-query";
import { SalesHistoryQueryError } from "@/lib/sales/history-query";
import { QuotationExportQueryError } from "@/lib/quotations/export-query";
import { ExportAccessError, type GeneratedCsv } from "./exports";
import { auditDatabaseNotReadyResponse, auditNoStore } from "./http";
import { AnalyticsRangeError } from "@/lib/analytics-dates";

export function csvExportResponse({ csv, filename, rowCount }: GeneratedCsv) {
  return new NextResponse(`\uFEFF${csv}`, { headers: {
    "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Export-Row-Count": String(rowCount),
  } });
}

export function csvExportError(error: unknown) {
  if (error instanceof AnalyticsRangeError || error instanceof AuditQueryError || error instanceof InventoryExportQueryError || error instanceof SalesHistoryQueryError || error instanceof QuotationExportQueryError || error instanceof ExportAccessError) {
    return auditNoStore(NextResponse.json({ error: error.message, code: error.code }, { status: error.status }));
  }
  const databaseNotReady = auditDatabaseNotReadyResponse(error);
  if (databaseNotReady) return databaseNotReady;
  console.error("[audit] CSV generation or audit persistence failed.");
  return auditNoStore(NextResponse.json({ error: "Could not generate the CSV. Please try again.", code: "CSV_EXPORT_FAILED" }, { status: 500 }));
}
