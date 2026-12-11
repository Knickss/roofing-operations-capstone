import { describe, expect, it } from "vitest";
import {
  SALE_TRANSACTION_CSV_COLUMNS,
  buildSalesTransactionsCsv,
  formatSaleCsvDate,
  formatSaleCsvDateTime,
  saleToCsvRow,
  salesTransactionsCsvFilename,
} from "./export-csv";
import { MIXED_PAYMENT_METHOD, type SaleHistoryListItem } from "./types";
import { directSaleReceiptFixtures } from "./receipt.test-fixtures";

const paidAt = "2026-09-11T04:00:00.000Z";
const dueAt = "2026-10-17T08:18:00.000Z";

function sale(
  overrides: Partial<SaleHistoryListItem> = {},
): SaleHistoryListItem {
  return {
    id: "sale-1",
    invoiceNumber: "INV-20260911-1234",
    createdAt: paidAt,
    customerName: "Jamie",
    paymentMethod: "CASH",
    totalAmount: 650,
    amountPaid: 650,
    remainingBalance: 0,
    paymentDueAt: null,
    collectionState: "PAID",
    fulfillment: "DELIVERY",
    deliveryFee: 150,
    quotationId: null,
    quotation: null,
    status: "COMPLETED",
    createdBy: { userId: "user-1", displayName: "Alex" },
    itemCount: 2,
    ...overrides,
  };
}

describe("saleToCsvRow", () => {
  it("retains invoice-level columns and saved money for direct panel sales", () => {
    const direct = directSaleReceiptFixtures();
    for (const record of Object.values(direct)) {
      const row = saleToCsvRow(record);
      expect(row).toHaveLength(SALE_TRANSACTION_CSV_COLUMNS.length);
      expect(row[3]).toBe("Direct");
      expect(row[8]).toBe(String(record.items.length));
      expect(row.slice(9, 12)).toEqual([record.totalAmount, record.amountPaid, record.remainingBalance].map((value) => value.toFixed(2)));
      expect(buildSalesTransactionsCsv([record])).not.toMatch(/panels|Length group|takeoff|itemsDigest/);
    }
    expect(saleToCsvRow(direct.rounded)[9]).toBe("60.19");
  });
  it("maps a completed sale into spreadsheet-friendly labels and money", () => {
    expect(saleToCsvRow(sale())).toEqual([
      "INV-20260911-1234",
      "2026-09-11 12:00",
      "Jamie",
      "Direct",
      "Cash",
      "Delivery",
      "Completed",
      "Paid",
      "2",
      "650.00",
      "650.00",
      "0.00",
      "",
      "150.00",
      "Alex",
      "",
    ]);
  });

  it("labels mixed payments, quotation source, and optional due dates", () => {
    expect(
      saleToCsvRow(
        sale({
          paymentMethod: MIXED_PAYMENT_METHOD,
          quotationId: "quote-3",
          quotation: { id: "quote-3", clientName: "Acme" },
          customerName: "Acme",
          totalAmount: 100_000,
          amountPaid: 65_000,
          remainingBalance: 35_000,
          paymentDueAt: dueAt,
          collectionState: "PARTIALLY_PAID",
          fulfillment: "PICKUP",
          deliveryFee: 0,
          itemCount: 1,
        }),
      ),
    ).toEqual([
      "INV-20260911-1234",
      "2026-09-11 12:00",
      "Acme",
      "Quotation",
      "Mixed",
      "Store pickup",
      "Completed",
      "Partially paid",
      "1",
      "100000.00",
      "65000.00",
      "35000.00",
      "2026-10-17",
      "0.00",
      "Alex",
      "quote-3",
    ]);
  });

  it("leaves cashier unknown and quotation id blank when missing", () => {
    const row = saleToCsvRow(
      sale({
        createdBy: null,
        quotationId: null,
        paymentDueAt: null,
      }),
    );
    expect(row[14]).toBe("Unknown cashier");
    expect(row[15]).toBe("");
    expect(row[12]).toBe("");
  });
});

describe("buildSalesTransactionsCsv", () => {
  it("includes a header row and escapes hostile spreadsheet input", () => {
    const csv = buildSalesTransactionsCsv([
      sale({
        invoiceNumber: "=1+1",
        customerName: "+cmd",
      }),
    ]);
    const [header, row] = csv.split("\r\n");

    expect(header).toBe(
      SALE_TRANSACTION_CSV_COLUMNS.map((column) => `"${column}"`).join(","),
    );
    expect(row).toContain(`"'=1+1"`);
    expect(row).toContain(`"'+cmd"`);
  });
});

describe("salesTransactionsCsvFilename", () => {
  it("uses the applied Manila date range", () => {
    expect(salesTransactionsCsvFilename("2026-09-01", "2026-09-17")).toBe(
      "sales-transactions-2026-09-01-to-2026-09-17.csv",
    );
  });
});

describe("Manila CSV dates", () => {
  it("formats instants in Asia/Manila", () => {
    expect(formatSaleCsvDateTime("2026-09-16T02:00:00.000Z")).toBe(
      "2026-09-16 10:00",
    );
    expect(formatSaleCsvDate("2026-09-16T02:00:00.000Z")).toBe("2026-09-16");
    expect(formatSaleCsvDate(null)).toBe("");
  });
});
