import { describe, expect, it } from "vitest";
import {
  buildRoleSalesHistorySummary,
  buildSaleHistoryWhere,
  buildSalesHistorySummary,
  parseSalesHistoryQuery,
  salesHistorySkip,
  SalesHistoryQueryError,
} from "./history-query";

const TODAY = "2026-09-11";

function params(query: string) {
  return new URLSearchParams(query);
}

describe("parseSalesHistoryQuery", () => {
  it("defaults to the current Manila month, page 1, and page size 20", () => {
    expect(parseSalesHistoryQuery(params(""), TODAY)).toEqual({
      from: "2026-09-01",
      to: "2026-09-11",
      q: null,
      paymentMethod: null,
      fulfillment: null,
      source: null,
      status: null,
      page: 1,
      pageSize: 20,
    });
  });

  it("parses filters, search, and pagination", () => {
    expect(
      parseSalesHistoryQuery(
        params(
          "from=2026-09-01&to=2026-09-11&q=INV-20260911&paymentMethod=GCASH&fulfillment=DELIVERY&source=QUOTATION&status=COMPLETED&page=2&pageSize=10",
        ),
        TODAY,
      ),
    ).toMatchObject({
      from: "2026-09-01",
      to: "2026-09-11",
      q: "INV-20260911",
      paymentMethod: "GCASH",
      fulfillment: "DELIVERY",
      source: "QUOTATION",
      status: "COMPLETED",
      page: 2,
      pageSize: 10,
    });
  });

  it("treats ALL as an unset filter", () => {
    expect(
      parseSalesHistoryQuery(
        params("paymentMethod=ALL&fulfillment=ALL&source=ALL&status=ALL"),
        TODAY,
      ),
    ).toMatchObject({
      paymentMethod: null,
      fulfillment: null,
      source: null,
      status: null,
    });
  });

  it("caps page size and rejects invalid dates, ranges, and enums", () => {
    expect(parseSalesHistoryQuery(params("pageSize=999"), TODAY).pageSize).toBe(
      50,
    );

    expect(() =>
      parseSalesHistoryQuery(params("from=2026-13-01&to=2026-09-11"), TODAY),
    ).toThrow(SalesHistoryQueryError);

    expect(() =>
      parseSalesHistoryQuery(params("from=2026-09-11&to=2026-09-01"), TODAY),
    ).toThrow(/on or before/);

    expect(() =>
      parseSalesHistoryQuery(params("from=2025-01-01&to=2026-09-11"), TODAY),
    ).toThrow(/366 days/);

    expect(() =>
      parseSalesHistoryQuery(params("paymentMethod=CRYPTO"), TODAY),
    ).toThrow(/paymentMethod/);

    expect(() =>
      parseSalesHistoryQuery(params("source=ONLINE"), TODAY),
    ).toThrow(/DIRECT or QUOTATION/);

    expect(() => parseSalesHistoryQuery(params("page=0"), TODAY)).toThrow(
      /positive integer/,
    );
  });
});

describe("buildSaleHistoryWhere", () => {
  it("builds a date window plus optional search and source filters", () => {
    const query = parseSalesHistoryQuery(
      params(
        "from=2026-09-01&to=2026-09-11&q=Jamie&source=DIRECT&status=VOIDED",
      ),
      TODAY,
    );

    expect(buildSaleHistoryWhere(query)).toMatchObject({
      quotationId: null,
      status: "VOIDED",
      OR: [
        { invoiceNumber: { contains: "Jamie", mode: "insensitive" } },
        { customerName: { contains: "Jamie", mode: "insensitive" } },
      ],
    });
    expect(buildSaleHistoryWhere(query).createdAt.gte.toISOString()).toBe(
      "2026-08-31T16:00:00.000Z",
    );
    expect(salesHistorySkip({ ...query, page: 3, pageSize: 20 })).toBe(40);
  });

  it("filters quotation-sourced sales with a non-null quotationId", () => {
    const query = parseSalesHistoryQuery(params("source=QUOTATION"), TODAY);
    expect(buildSaleHistoryWhere(query).quotationId).toEqual({ not: null });
  });

  it("filters payment methods through related payment rows", () => {
    const query = parseSalesHistoryQuery(params("paymentMethod=GCASH"), TODAY);
    expect(buildSaleHistoryWhere(query).payments).toEqual({
      some: { paymentMethod: "GCASH" },
    });
    expect(buildSaleHistoryWhere(query)).not.toHaveProperty("paymentMethod");
  });
});

describe("buildSalesHistorySummary", () => {
  it("keeps invoice total, collected amount, and outstanding balance distinct", () => {
    expect(
      buildSalesHistorySummary({
        transactionCount: 4,
        completedCount: 3,
        voidedCount: 1,
        completedInvoiceTotal: 100_000,
        completedAmountPaid: 40_000,
      }),
    ).toEqual({
      transactionCount: 4,
      completedCount: 3,
      voidedCount: 1,
      grossSales: 100_000,
      collectedAmount: 40_000,
      outstandingBalance: 60_000,
    });
  });

  it("excludes voided invoices from outstanding by using completed totals only", () => {
    expect(
      buildSalesHistorySummary({
        transactionCount: 2,
        completedCount: 1,
        voidedCount: 1,
        completedInvoiceTotal: 50_000,
        completedAmountPaid: 50_000,
      }).outstandingBalance,
    ).toBe(0);
  });

  it("omits filtered financial aggregates for employees and uses all-date outstanding", () => {
    const filteredSummary = buildSalesHistorySummary({
      transactionCount: 4,
      completedCount: 3,
      voidedCount: 1,
      completedInvoiceTotal: 100_000,
      completedAmountPaid: 40_000,
    });

    expect(
      buildRoleSalesHistorySummary(filteredSummary, false, 12_345.67),
    ).toEqual({
      transactionCount: 4,
      voidedCount: 1,
      outstandingBalance: 12_345.67,
    });
    expect(
      buildRoleSalesHistorySummary(filteredSummary, true, 12_345.67),
    ).toEqual({
      ...filteredSummary,
      outstandingBalance: 12_345.67,
    });
  });
});
