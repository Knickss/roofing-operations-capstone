import { prisma } from "@/lib/prisma";
import {
  DASHBOARD_QUEUE_LIMIT,
  type DashboardSummaryResponse,
} from "@/lib/dashboard-types";
import {
  buildTodaySales,
  dashboardComparisonWindows,
  serializeDashboardRecentTransactions,
  summarizeOutstandingDashboard,
} from "@/lib/dashboard-summary";
import {
  approvedUnconvertedQuotationWhere,
  pendingReviewQuotationWhere,
} from "@/lib/quotations/query";
import {
  outstandingSaleInclude,
  outstandingSaleWhere,
} from "@/lib/sales/outstanding";
import { isSaleStatus } from "@/lib/sales/types";

export async function loadDashboardSummary(input: {
  now?: Date;
}): Promise<DashboardSummaryResponse> {
  const now = input.now ?? new Date();
  const windows = dashboardComparisonWindows(now);

  const salesAggregates = Promise.all([
    prisma.sale.aggregate({
      where: {
        status: "COMPLETED",
        createdAt: {
          gte: windows.currentFrom,
          lte: windows.currentTo,
        },
      },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
    prisma.sale.aggregate({
      where: {
        status: "COMPLETED",
        createdAt: {
          gte: windows.previousFrom,
          lte: windows.previousTo,
        },
      },
      _sum: { totalAmount: true },
      _count: { _all: true },
    }),
  ]);

  const [
    aggregates,
    drafts,
    pendingReview,
    approvedReady,
    outstandingSales,
    recentSales,
  ] = await Promise.all([
    salesAggregates,
    prisma.quotationDraft.count(),
    prisma.quotation.count({ where: pendingReviewQuotationWhere() }),
    prisma.quotation.count({ where: approvedUnconvertedQuotationWhere() }),
    prisma.sale.findMany({
      where: outstandingSaleWhere({ q: null }),
      include: outstandingSaleInclude,
    }),
    prisma.sale.findMany({
      where: { status: "COMPLETED" },
      orderBy: { createdAt: "desc" },
      take: DASHBOARD_QUEUE_LIMIT,
      select: {
        id: true,
        invoiceNumber: true,
        customerName: true,
        paymentMethod: true,
        totalAmount: true,
        createdAt: true,
        payments: {
          select: { paymentMethod: true },
          orderBy: { sequence: "asc" },
        },
        _count: { select: { items: true } },
      },
    }),
  ]);

  return {
    todaySales: buildTodaySales({
      date: windows.today,
      revenue: Number(aggregates[0]._sum.totalAmount ?? 0),
      previousRevenue: Number(aggregates[1]._sum.totalAmount ?? 0),
      transactionCount: aggregates[0]._count._all,
      previousTransactionCount: aggregates[1]._count._all,
    }),
    quotationWorkflow: {
      drafts,
      pendingReview,
      approvedReady,
    },
    outstanding: summarizeOutstandingDashboard(
      outstandingSales.flatMap((sale) =>
        isSaleStatus(sale.status) ? [{ ...sale, status: sale.status }] : [],
      ),
      { now },
    ),
    recentTransactions: serializeDashboardRecentTransactions(
      recentSales.map((sale) => ({
        ...sale,
        itemCount: sale._count.items,
      })),
    ),
  };
}
