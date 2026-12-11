import { buildAnalyticsResponse, buildSoldProducts, type AnalyticsCollection, type SaleWithItems } from "@/lib/analytics-reporting";
import type { AnalyticsKpi } from "@/lib/analytics-types";
import { serializeCsv } from "@/lib/csv";
import { roundMoney } from "@/lib/sales/money";
import { formatSaleCsvDate, formatSaleCsvDateTime } from "@/lib/sales/export-csv";
import { formatCollectionState } from "@/lib/sales/payment";
import { formatSaleSource, type OutstandingSale } from "@/lib/sales/types";

export const ANALYTICS_CSV_COLUMNS = [
  "Section", "Scope", "Period start", "Period end", "As of (Asia/Manila)",
  "Record ID", "Name", "SKU", "Category", "Unit", "Metric", "Value", "Bucket start",
  "Sales PHP", "Collected PHP", "Transaction count", "Quantity sold",
  "Invoice total PHP", "Paid to date PHP", "Balance PHP", "Sale date", "Due date", "Collection status", "Sale source",
] as const;

type CsvRow = Partial<Record<typeof ANALYTICS_CSV_COLUMNS[number], string | number>>;
type Scope = "SELECTED_PERIOD" | "PREVIOUS_PERIOD" | "ALL_DATES_AS_OF_EXPORT";
export type AnalyticsExportData = {
  from: string;
  to: string;
  asOf: Date;
  currentSales: SaleWithItems[];
  previousSales: SaleWithItems[];
  currentCollections: AnalyticsCollection[];
  previousCollections: AnalyticsCollection[];
  outstanding: OutstandingSale[];
};

const money = (value: number) => roundMoney(value).toFixed(2);
const KPI_METRICS: Record<keyof AnalyticsKpi, string> = {
  revenue: "Invoice sales PHP",
  collected: "Collections PHP (actual payment dates)",
  transactionCount: "Non-voided sale count",
  averageOrderValue: "Average invoice value PHP",
};

export function analyticsCsvFilename(from: string, to: string): string {
  // The existing audited-export contract permits letters, digits and hyphens.
  return `sales-performance-${from}-to-${to}.csv`;
}

export function buildAnalyticsCsv(input: AnalyticsExportData): { csv: string; rowCount: number } {
  const report = buildAnalyticsResponse(input);
  const rows: CsvRow[] = [];
  // Include the UTC offset and seconds: this is a snapshot instant, not a report date.
  const asOf = `${new Date(input.asOf.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19)}+08:00`;
  function row(section: string, scope: Scope, values: CsvRow) {
    const range = scope === "PREVIOUS_PERIOD" ? report.previousRange : report.range;
    rows.push({
      Section: section, Scope: scope, "As of (Asia/Manila)": asOf,
      ...(scope === "ALL_DATES_AS_OF_EXPORT" ? {} : { "Period start": range.from, "Period end": range.to }),
      ...values,
    });
  }

  for (const [scope, kpi, sales] of [
    ["SELECTED_PERIOD", report.current, input.currentSales],
    ["PREVIOUS_PERIOD", report.previous, input.previousSales],
  ] as const) {
    for (const key of Object.keys(KPI_METRICS) as Array<keyof AnalyticsKpi>) {
      row("SUMMARY", scope, { Metric: KPI_METRICS[key], Value: key === "transactionCount" ? kpi[key] : money(kpi[key]) });
    }
    const merchandise = roundMoney(sales.reduce((total, sale) => total + sale.items.reduce((sum, item) => sum + Number(item.subtotal), 0), 0));
    // Invoice totals already include delivery; preserve the reporting definitions without allocating it to products.
    const delivery = roundMoney(sales.reduce((sum, sale) => sum + Number(sale.deliveryFee ?? 0), 0));
    row("SUMMARY", scope, { Metric: "Merchandise line sales PHP (excludes delivery)", Value: money(merchandise) });
    row("SUMMARY", scope, { Metric: "Delivery fees PHP", Value: money(delivery) });
  }
  for (const key of Object.keys(KPI_METRICS) as Array<keyof AnalyticsKpi>) {
    const delta = report.deltas[key];
    row("SUMMARY", "SELECTED_PERIOD", {
      Metric: `${KPI_METRICS[key]} change vs previous period (%)${delta === null ? " — undefined: previous is zero" : ""}`,
      ...(delta === null ? {} : { Value: roundMoney(delta) }),
    });
  }

  const collections = new Map(report.collectionsSeries.map((bucket) => [bucket.key, bucket]));
  for (const bucket of report.revenueSeries) {
    row("TREND", "SELECTED_PERIOD", {
      Metric: `${report.granularity} bucket`, "Bucket start": bucket.key,
      "Sales PHP": money(bucket.revenue), "Collected PHP": money(collections.get(bucket.key)!.collected),
      "Transaction count": bucket.transactionCount,
    });
  }
  for (const product of buildSoldProducts(input.currentSales)) {
    row("PRODUCT", "SELECTED_PERIOD", {
      "Record ID": product.materialId, Name: product.name, SKU: product.sku ?? "", Category: product.category,
      Unit: product.unitType, Metric: "Distinct contributing sales per product/unit (not additive across products)",
      "Sales PHP": money(product.revenue), "Transaction count": product.transactionCount, "Quantity sold": product.quantitySold,
    });
  }
  for (const category of report.categorySales) {
    row("CATEGORY", "SELECTED_PERIOD", { Category: category.category, Metric: "Merchandise line sales (excludes delivery)", "Sales PHP": money(category.revenue) });
  }
  for (const method of report.paymentMethods) {
    row("PAYMENT_METHOD", "SELECTED_PERIOD", { Name: method.paymentMethod, Metric: "Payment count (actual payment dates)", Value: method.paymentCount, "Collected PHP": money(method.collected) });
  }
  const balance = roundMoney(input.outstanding.reduce((sum, sale) => sum + sale.remainingBalance, 0));
  row("OUTSTANDING_SUMMARY", "ALL_DATES_AS_OF_EXPORT", { Metric: "Remaining balance PHP", Value: money(balance), "Balance PHP": money(balance) });
  row("OUTSTANDING_SUMMARY", "ALL_DATES_AS_OF_EXPORT", { Metric: "Open invoice count", Value: input.outstanding.length });
  row("OUTSTANDING_SUMMARY", "ALL_DATES_AS_OF_EXPORT", { Metric: "Overdue invoice count", Value: input.outstanding.filter((sale) => sale.collectionState === "OVERDUE").length });
  for (const sale of input.outstanding) {
    row("OUTSTANDING_INVOICE", "ALL_DATES_AS_OF_EXPORT", {
      "Record ID": sale.id, Name: sale.customerName, Metric: sale.invoiceNumber,
      "Invoice total PHP": money(sale.totalAmount), "Paid to date PHP": money(sale.amountPaid), "Balance PHP": money(sale.remainingBalance),
      "Sale date": formatSaleCsvDateTime(sale.createdAt), "Due date": formatSaleCsvDate(sale.paymentDueAt),
      "Collection status": formatCollectionState(sale.collectionState), "Sale source": formatSaleSource(sale.quotationId),
    });
  }
  return {
    csv: serializeCsv([ANALYTICS_CSV_COLUMNS, ...rows.map((entry) => ANALYTICS_CSV_COLUMNS.map((column) => entry[column] ?? ""))]),
    rowCount: rows.length,
  };
}
