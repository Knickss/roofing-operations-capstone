import { describe, expect, it } from "vitest";
import { analyticsCsvFilename, buildAnalyticsCsv, ANALYTICS_CSV_COLUMNS, type AnalyticsExportData } from "./analytics-export";
import { buildAnalyticsResponse, buildSoldProducts, type SaleWithItems } from "./analytics-reporting";
import { parseAnalyticsRange } from "./analytics-dates";

// Parse the delivered format, including quoted delimiters, doubled quotes and embedded newlines.
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = []; let cells: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (ch === '"') {
      if (quoted && csv[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted;
    } else if (ch === "," && !quoted) { cells.push(cell); cell = ""; }
    else if (ch === "\r" && csv[i + 1] === "\n" && !quoted) { rows.push([...cells, cell]); cells = []; cell = ""; i++; }
    else cell += ch;
  }
  if (quoted) throw new Error("Unclosed CSV cell");
  rows.push([...cells, cell]); return rows;
}
function records(input: AnalyticsExportData) {
  const result = buildAnalyticsCsv(input);
  const rows = parseCsv(result.csv);
  expect(rows[0]).toEqual(ANALYTICS_CSV_COLUMNS);
  expect(rows.every((row) => row.length === rows[0].length)).toBe(true);
  expect(result.rowCount).toBe(rows.length - 1);
  return rows.slice(1).map((row) => Object.fromEntries(rows[0].map((key, i) => [key, row[i]])));
}
function line(id = "mat", unit = "PIECE", quantity = 2, subtotal = 20): SaleWithItems["items"][number] {
  return { materialId: id, quantity, subtotal, unitTypeSnapshot: unit,
    material: { id, name: `Product ${id}`, sku: `SKU-${id}`, category: "HARDWARE" } };
}
function sale(id = "sale", items = [line()], deliveryFee = 5): SaleWithItems {
  return { id, invoiceNumber: `INV-${id}`, customerName: "Customer", createdAt: new Date("2026-11-01T16:00:00Z"), paymentMethod: "CASH", items,
    deliveryFee, totalAmount: items.reduce((sum, item) => sum + item.subtotal, 0) + deliveryFee };
}
function data(overrides: Partial<AnalyticsExportData> = {}): AnalyticsExportData {
  return { from: "2026-11-01", to: "2026-11-03", asOf: new Date("2026-11-06T01:02:03Z"),
    currentSales: [sale()], previousSales: [sale("previous", [line("previous", "PIECE", 10, 200)])],
    currentCollections: [
      { id: "pay", saleId: "old-invoice", amountApplied: 15, paidAt: new Date("2026-10-31T16:00:00Z"), paymentMethod: "GCASH" },
      { id: "deposit", saleId: "sale", amountApplied: 10, paidAt: new Date("2026-11-02T00:00:00Z"), paymentMethod: "CASH" },
      { id: "void", saleId: "void", amountApplied: 1000, paidAt: new Date("2026-11-02T00:00:00Z"), paymentMethod: "CASH", saleStatus: "VOIDED" },
    ], previousCollections: [], outstanding: [
      { id: "old", invoiceNumber: "INV-old", customerName: "Old customer", createdAt: "2026-08-01T00:00:00Z", quotationId: "quote", quotation: null,
        totalAmount: 100, amountPaid: 25, remainingBalance: 75, collectionState: "OVERDUE", paymentDueAt: "2026-08-05T16:00:00Z", fulfillment: "PICKUP", deliveryFee: 0 },
    ], ...overrides };
}

describe("sales performance CSV", () => {
  it("exports all products beyond dashboard limits and keeps historical units and distinct sale counts", () => {
    const items = Array.from({ length: 14 }, (_, i) => line(`p-${i}`));
    items.push(line("p-0", "PIECE", 3, 30), line("p-0", "BOX", 1, 10), line("p-0", "METER", 0.123, 1.23));
    const input = data({ currentSales: [sale("first", items), sale("second", [line("p-0", "PIECE", 4, 40), line("p-0", "METER", 0.211, 2.11)])] });
    const products = records(input).filter((row) => row.Section === "PRODUCT");
    expect(products).toHaveLength(16);
    expect(buildAnalyticsResponse(input).bestSellers).toHaveLength(8);
    expect(products.find((row) => row["Record ID"] === "p-0" && row.Unit === "PIECE")).toMatchObject({ "Quantity sold": "9", "Transaction count": "2", "Sales PHP": "90.00" });
    expect(products.find((row) => row.Unit === "BOX")).toMatchObject({ "Quantity sold": "1", "Transaction count": "1" });
    expect(products.find((row) => row.Unit === "METER")).toMatchObject({ "Quantity sold": "0.334", "Transaction count": "2" });
    expect(products.some((row) => row["Record ID"] === "previous")).toBe(false);
    expect(buildSoldProducts(input.currentSales).reduce((sum, row) => sum + row.transactionCount, 0)).toBeGreaterThan(2);
    expect(products[0].Metric).toContain("not additive across products");
  });

  it("reconciles invoice, delivery, product/category, trend, payments and all-date balances independently", () => {
    const rows = records(data());
    const selected = rows.filter((row) => row.Scope === "SELECTED_PERIOD");
    const metric = (name: string) => selected.find((row) => row.Metric === name)!.Value;
    const sum = (section: string, field: string) => selected.filter((row) => row.Section === section).reduce((total, row) => total + Number(row[field]), 0);
    expect(metric("Invoice sales PHP")).toBe("25.00");
    expect(metric("Merchandise line sales PHP (excludes delivery)")).toBe("20.00");
    expect(metric("Delivery fees PHP")).toBe("5.00");
    expect(sum("PRODUCT", "Sales PHP")).toBe(20);
    expect(sum("CATEGORY", "Sales PHP")).toBe(20);
    expect(sum("TREND", "Sales PHP")).toBe(25);
    expect(sum("TREND", "Transaction count")).toBe(1);
    expect(sum("TREND", "Collected PHP")).toBe(25);
    expect(sum("PAYMENT_METHOD", "Collected PHP")).toBe(25);
    expect(sum("PAYMENT_METHOD", "Value")).toBe(2);
    expect(selected.filter((row) => row.Section === "PAYMENT_METHOD").every((row) => row["Transaction count"] === "")).toBe(true);
    expect(metric("Invoice sales PHP change vs previous period (%)")).toBe("-87.8");
    const previous = rows.filter((row) => row.Scope === "PREVIOUS_PERIOD");
    expect(previous.every((row) => row["Period start"] === "2026-10-29" && row["Period end"] === "2026-10-31")).toBe(true);
    const outstanding = rows.filter((row) => row.Scope === "ALL_DATES_AS_OF_EXPORT");
    expect(outstanding.every((row) => row["Period start"] === "" && row["Period end"] === "")).toBe(true);
    expect(outstanding.find((row) => row.Section === "OUTSTANDING_INVOICE")).toMatchObject({ "Sale source": "Quotation", "Balance PHP": "75.00", "Paid to date PHP": "25.00", "Sale date": "2026-08-01 08:00", "Due date": "2026-08-06" });
    expect(rows.every((row) => row["As of (Asia/Manila)"] === "2026-11-06T09:02:03+08:00")).toBe(true);
  });

  it("preserves historical meter precision and removes addition residue at the recorded precision", () => {
    const products = buildSoldProducts([sale("precise", [line("precise", "METER", 0.123456, 1), line("precise", "METER", 0.000001, 1), line("tenths", "METER", 0.1, 1), line("tenths", "METER", 0.2, 2)])]);
    expect(products.find((product) => product.materialId === "precise")!.quantitySold).toBe(0.123457);
    expect(products.find((product) => product.materialId === "tenths")!.quantitySold).toBe(0.3);
  });

  it("retains zero-activity buckets and outstanding rows when the selected period is empty", () => {
    const rows = records(data({ currentSales: [], currentCollections: [] }));
    expect(rows.filter((row) => row.Section === "PRODUCT")).toEqual([]);
    expect(rows.filter((row) => row.Section === "TREND").map((row) => [row["Bucket start"], row["Sales PHP"], row["Collected PHP"]])).toEqual([
      ["2026-11-01", "0.00", "0.00"], ["2026-11-02", "0.00", "0.00"], ["2026-11-03", "0.00", "0.00"],
    ]);
    expect(rows.some((row) => row.Section === "OUTSTANDING_INVOICE")).toBe(true);
  });

  it.each([["2026-11-01", "2026-11-01", 24], ["2026-09-01", "2026-11-01", 9], ["2026-01-01", "2026-11-01", 11]])("matches collection and sales keys for %s to %s", (from, to, count) => {
    const rows = records(data({ from, to, currentSales: [], currentCollections: [] }));
    expect(rows.filter((row) => row.Section === "TREND")).toHaveLength(count);
  });

  it("protects spreadsheet text while keeping negative comparisons numeric and UTF-8 names intact", () => {
    const item = line(); item.material.name = ' =SUM(1,2)\r\n"Ñ"'; item.material.sku = "+payload";
    const input = data({ currentSales: [sale("safe", [item])], outstanding: data().outstanding.map((sale) => ({ ...sale, customerName: "@customer" })) });
    const rows = records(input);
    expect(rows.find((row) => row.Section === "PRODUCT")).toMatchObject({ Name: `'${item.material.name}`, SKU: "'+payload" });
    expect(rows.find((row) => row.Section === "OUTSTANDING_INVOICE")!.Name).toBe("'@customer");
    expect(rows.find((row) => row.Metric === "Invoice sales PHP change vs previous period (%)")!.Value).toMatch(/^-\d/);
    for (const row of rows) {
      for (const key of ["Sales PHP", "Collected PHP", "Invoice total PHP", "Paid to date PHP", "Balance PHP"]) {
        if (row[key] !== "") expect(row[key]).toMatch(/^\d+\.\d{2}$/);
      }
    }
    expect(analyticsCsvFilename(input.from, input.to)).toBe("sales-performance-2026-11-01-to-2026-11-03.csv");
  });

  it("labels undefined changes instead of inventing infinity when the previous period is zero", () => {
    const rows = records(data({ previousSales: [] }));
    expect(rows.find((row) => row.Metric === "Invoice sales PHP change vs previous period (%) — undefined: previous is zero")!.Value).toBe("");
  });
});

describe("analytics range validation", () => {
  it.each(["", "from=2026-02-30&to=2026-03-01", "from=2026-11-02&to=2026-11-01", "from=2025-01-01&to=2026-01-02", "from=2026-11-01&from=2026-11-02&to=2026-11-03", "from=2026-11-01&to=2026-11-03&limit=8"])("rejects invalid or ambiguous filters: %s", (query) => {
    expect(() => parseAnalyticsRange(new URLSearchParams(query))).toThrow();
  });
  it("accepts the existing inclusive 366-day limit", () => {
    expect(parseAnalyticsRange(new URLSearchParams("from=2025-11-01&to=2026-11-01"))).toEqual({ from: "2025-11-01", to: "2026-11-01" });
  });
});
