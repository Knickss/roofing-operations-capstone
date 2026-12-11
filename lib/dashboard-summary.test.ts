import { describe, expect, it } from "vitest";
import {
  LEGACY_QUOTATION_STATUS,
  QUOTATION_STATUS,
} from "@/lib/quotation-types";
import { MIXED_PAYMENT_METHOD } from "@/lib/sales/types";
import type { OutstandingSaleRecord } from "@/lib/sales/outstanding";
import {
  approvedUnconvertedQuotationWhere,
  pendingReviewQuotationWhere,
} from "@/lib/quotations/query";
import {
  buildDashboardSummary,
  buildTodaySales,
  dashboardComparisonWindows,
  serializeDashboardRecentTransactions,
  summarizeOutstandingDashboard,
} from "./dashboard-summary";

const NOW = new Date("2026-09-26T14:00:00.000Z");
const AUGUST_SALE_AT = new Date("2026-08-02T04:00:00.000Z");
const SEPTEMBER_SALE_AT = new Date("2026-09-26T04:00:00.000Z");

function outstandingSale(
  overrides: Partial<OutstandingSaleRecord> = {},
): OutstandingSaleRecord {
  return {
    id: "sale-1",
    invoiceNumber: "INV-1",
    createdAt: AUGUST_SALE_AT,
    customerName: "Ada",
    totalAmount: 100_000,
    amountPaid: 25_000,
    paymentDueAt: new Date("2026-09-20T00:00:00.000Z"),
    quotationId: "q-1",
    quotation: { id: "q-1", clientName: "Ada" },
    status: "COMPLETED",
    fulfillment: "PICKUP",
    deliveryFee: 0,
    ...overrides,
  };
}

describe("quotation workflow filters", () => {
  it("counts pending review from issued pending and legacy draft rows only", () => {
    expect(pendingReviewQuotationWhere()).toEqual({
      archivedAt: null,
      sale: { is: null },
      OR: [
        { status: { equals: QUOTATION_STATUS.PENDING, mode: "insensitive" } },
        {
          status: {
            equals: LEGACY_QUOTATION_STATUS.DRAFT,
            mode: "insensitive",
          },
        },
      ],
    });
  });

  it("excludes archived, converted, and already-sold quotations from ready-for-sale", () => {
    expect(approvedUnconvertedQuotationWhere()).toEqual({
      archivedAt: null,
      sale: { is: null },
      status: { equals: QUOTATION_STATUS.APPROVED, mode: "insensitive" },
    });
  });
});

describe("today sales KPI", () => {
  it("compares Manila today invoice value and transaction count against yesterday", () => {
    expect(
      buildTodaySales({
        date: "2026-09-26",
        revenue: 90_810,
        previousRevenue: 2_500,
        transactionCount: 2,
        previousTransactionCount: 1,
      }),
    ).toEqual({
      date: "2026-09-26",
      revenue: 90_810,
      previousRevenue: 2_500,
      transactionCount: 2,
      previousTransactionCount: 1,
      revenueDelta: ((90_810 - 2_500) / 2_500) * 100,
      transactionCountDelta: 100,
    });
  });

  it("treats a jump from zero yesterday as a new total for sales and transactions", () => {
    const todaySales = buildTodaySales({
      date: "2026-09-26",
      revenue: 90_810,
      previousRevenue: 0,
      transactionCount: 2,
      previousTransactionCount: 0,
    });

    expect(todaySales.revenueDelta).toBeNull();
    expect(todaySales.transactionCountDelta).toBeNull();
  });

  it("treats matching zero baselines as no change", () => {
    expect(
      buildTodaySales({
        date: "2026-09-26",
        revenue: 0,
        previousRevenue: 0,
        transactionCount: 0,
        previousTransactionCount: 0,
      }),
    ).toMatchObject({
      revenueDelta: 0,
      transactionCountDelta: 0,
    });
  });

  it("compares full Manila calendar days so evening sales still count as yesterday", () => {
    const morning = new Date("2026-09-30T01:14:00.000Z");
    expect(dashboardComparisonWindows(morning)).toEqual({
      today: "2026-09-30",
      currentFrom: new Date("2026-09-29T16:00:00.000Z"),
      currentTo: new Date("2026-09-30T15:59:59.999Z"),
      previousFrom: new Date("2026-09-28T16:00:00.000Z"),
      previousTo: new Date("2026-09-29T15:59:59.999Z"),
    });

    const justAfterMidnight = new Date("2026-09-28T16:30:00.000Z");
    expect(dashboardComparisonWindows(justAfterMidnight)).toEqual({
      today: "2026-09-29",
      currentFrom: new Date("2026-09-28T16:00:00.000Z"),
      currentTo: new Date("2026-09-29T15:59:59.999Z"),
      previousFrom: new Date("2026-09-27T16:00:00.000Z"),
      previousTo: new Date("2026-09-28T15:59:59.999Z"),
    });
  });

  it("shares today sales across dashboard roles", () => {
    const todaySales = buildTodaySales({
      date: "2026-09-26",
      revenue: 10_000,
      previousRevenue: 5_000,
      transactionCount: 1,
      previousTransactionCount: 2,
    });
    const outstanding = summarizeOutstandingDashboard([]);
    const shared = {
      todaySales,
      quotationWorkflow: { drafts: 3, pendingReview: 1, approvedReady: 2 },
      outstanding,
      recentTransactions: [],
    };

    expect(buildDashboardSummary(shared).todaySales).toEqual(todaySales);
  });
});

describe("outstanding dashboard rollup", () => {
  it("keeps direct and quotation balances and drops paid and voided sales", () => {
    const summary = summarizeOutstandingDashboard(
      [
        outstandingSale({
          id: "partial",
          invoiceNumber: "INV-PARTIAL",
          paymentDueAt: new Date("2026-10-01T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "overdue",
          invoiceNumber: "INV-OVERDUE",
          customerName: "Yu",
          amountPaid: 10_000,
          paymentDueAt: new Date("2026-09-01T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "paid",
          invoiceNumber: "INV-PAID",
          amountPaid: 100_000,
        }),
        outstandingSale({
          id: "voided",
          invoiceNumber: "INV-VOID",
          status: "VOIDED",
        }),
        outstandingSale({
          id: "direct",
          invoiceNumber: "INV-DIRECT",
          quotationId: null,
          quotation: null,
        }),
      ],
      { now: NOW },
    );

    expect(summary.openCount).toBe(3);
    expect(summary.partiallyPaidCount).toBe(1);
    expect(summary.overdueCount).toBe(2);
    expect(summary.totalRemainingBalance).toBe(240_000);
    expect(summary.items.map((sale) => sale.id)).toEqual(["overdue", "direct", "partial"]);
  });

  it("prioritizes overdue invoices, then the earliest due date, and keeps only the top queue", () => {
    const summary = summarizeOutstandingDashboard(
      [
        outstandingSale({
          id: "later-partial",
          invoiceNumber: "INV-LATER",
          paymentDueAt: new Date("2026-10-20T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "earlier-partial",
          invoiceNumber: "INV-EARLIER",
          paymentDueAt: new Date("2026-10-02T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "overdue-later",
          invoiceNumber: "INV-OD-2",
          paymentDueAt: new Date("2026-09-10T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "overdue-earlier",
          invoiceNumber: "INV-OD-1",
          paymentDueAt: new Date("2026-09-01T00:00:00.000Z"),
        }),
        outstandingSale({
          id: "no-due",
          invoiceNumber: "INV-NODUE",
          paymentDueAt: null,
        }),
        outstandingSale({
          id: "sixth",
          invoiceNumber: "INV-SIXTH",
          paymentDueAt: new Date("2026-11-01T00:00:00.000Z"),
        }),
      ],
      { now: NOW, limit: 5 },
    );

    expect(summary.openCount).toBe(6);
    expect(summary.items.map((sale) => sale.id)).toEqual([
      "overdue-earlier",
      "overdue-later",
      "earlier-partial",
      "later-partial",
      "sixth",
    ]);
  });
});

describe("recent dashboard transactions", () => {
  it("keeps globally latest completed sales, including prior months, and summarizes mixed methods", () => {
    const transactions = serializeDashboardRecentTransactions(
      [
        {
          id: "sale-sep",
          invoiceNumber: "INV-20260926-0001",
          customerName: "Vodyanitsa",
          paymentMethod: "GCASH",
          totalAmount: 58_210,
          createdAt: SEPTEMBER_SALE_AT,
          payments: [{ paymentMethod: "GCASH" }, { paymentMethod: "CASH" }],
          itemCount: 3,
        },
        {
          id: "sale-aug",
          invoiceNumber: "INV-20260802-0001",
          customerName: "Janis",
          paymentMethod: "CASH",
          totalAmount: 63_452.53,
          createdAt: AUGUST_SALE_AT,
          payments: [{ paymentMethod: "CASH" }],
          itemCount: 2,
        },
      ],
      5,
    );

    expect(transactions).toEqual([
      {
        id: "sale-sep",
        invoiceNumber: "INV-20260926-0001",
        customerName: "Vodyanitsa",
        paymentMethod: MIXED_PAYMENT_METHOD,
        totalAmount: 58_210,
        createdAt: SEPTEMBER_SALE_AT.toISOString(),
        itemCount: 3,
      },
      {
        id: "sale-aug",
        invoiceNumber: "INV-20260802-0001",
        customerName: "Janis",
        paymentMethod: "CASH",
        totalAmount: 63_452.53,
        createdAt: AUGUST_SALE_AT.toISOString(),
        itemCount: 2,
      },
    ]);
  });
});
