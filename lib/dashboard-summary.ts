import type { RecentTransaction } from "@/lib/analytics-types";
import {
  addCalendarDays,
  manilaDayEnd,
  manilaDayStart,
  manilaToday,
  percentChange,
} from "@/lib/analytics-dates";
import { roundMoney } from "@/lib/sales/money";
import {
  serializeOutstandingSale,
  type OutstandingSaleRecord,
} from "@/lib/sales/outstanding";
import {
  summarizeSalePaymentMethods,
  type OutstandingSale,
} from "@/lib/sales/types";
import {
  DASHBOARD_QUEUE_LIMIT,
  type DashboardOutstandingSummary,
  type DashboardSummaryResponse,
  type DashboardTodaySales,
} from "@/lib/dashboard-types";

export type DashboardRecentSaleRecord = {
  id: string;
  invoiceNumber: string;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  createdAt: Date;
  payments: Array<{ paymentMethod: string }>;
  itemCount: number;
};

export function dashboardComparisonWindows(now: Date): {
  today: string;
  currentFrom: Date;
  currentTo: Date;
  previousFrom: Date;
  previousTo: Date;
} {
  const today = manilaToday(now);
  const yesterday = addCalendarDays(today, -1);
  return {
    today,
    currentFrom: manilaDayStart(today),
    currentTo: manilaDayEnd(today),
    previousFrom: manilaDayStart(yesterday),
    previousTo: manilaDayEnd(yesterday),
  };
}

export function buildTodaySales(input: {
  date: string;
  revenue: number;
  previousRevenue: number;
  transactionCount: number;
  previousTransactionCount: number;
}): DashboardTodaySales {
  const revenue = roundMoney(input.revenue);
  const previousRevenue = roundMoney(input.previousRevenue);
  return {
    date: input.date,
    revenue,
    previousRevenue,
    transactionCount: input.transactionCount,
    previousTransactionCount: input.previousTransactionCount,
    revenueDelta: percentChange(revenue, previousRevenue),
    transactionCountDelta: percentChange(
      input.transactionCount,
      input.previousTransactionCount,
    ),
  };
}

export function compareOutstandingPriority(
  left: OutstandingSale,
  right: OutstandingSale,
): number {
  if (left.collectionState !== right.collectionState) {
    if (left.collectionState === "OVERDUE") return -1;
    if (right.collectionState === "OVERDUE") return 1;
  }

  const dueDiff = outstandingDueTime(left) - outstandingDueTime(right);
  if (dueDiff !== 0) return dueDiff;

  return (
    new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()
  );
}

export function summarizeOutstandingDashboard(
  sales: OutstandingSaleRecord[],
  options?: { now?: Date; limit?: number },
): DashboardOutstandingSummary {
  const now = options?.now ?? new Date();
  const limit = options?.limit ?? DASHBOARD_QUEUE_LIMIT;
  const items = sales
    .map((sale) => serializeOutstandingSale(sale, now))
    .filter((sale): sale is OutstandingSale => sale !== null)
    .sort(compareOutstandingPriority);

  return {
    totalRemainingBalance: roundMoney(
      items.reduce((sum, sale) => sum + sale.remainingBalance, 0),
    ),
    openCount: items.length,
    partiallyPaidCount: items.filter(
      (sale) => sale.collectionState === "PARTIALLY_PAID",
    ).length,
    overdueCount: items.filter((sale) => sale.collectionState === "OVERDUE")
      .length,
    items: items.slice(0, limit),
  };
}

export function serializeDashboardRecentTransactions(
  sales: DashboardRecentSaleRecord[],
  limit = DASHBOARD_QUEUE_LIMIT,
): RecentTransaction[] {
  return sales.slice(0, limit).map((sale) => ({
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    customerName: sale.customerName,
    paymentMethod: summarizeSalePaymentMethods(
      sale.payments,
      sale.paymentMethod,
    ),
    totalAmount: Number(sale.totalAmount),
    createdAt: sale.createdAt.toISOString(),
    itemCount: sale.itemCount,
  }));
}

export function buildDashboardSummary(input: {
  todaySales: DashboardTodaySales;
  quotationWorkflow: DashboardSummaryResponse["quotationWorkflow"];
  outstanding: DashboardOutstandingSummary;
  recentTransactions: RecentTransaction[];
}): DashboardSummaryResponse {
  return {
    todaySales: input.todaySales,
    quotationWorkflow: input.quotationWorkflow,
    outstanding: input.outstanding,
    recentTransactions: input.recentTransactions,
  };
}

function outstandingDueTime(sale: OutstandingSale): number {
  if (!sale.paymentDueAt) return Number.POSITIVE_INFINITY;
  return new Date(sale.paymentDueAt).getTime();
}
