import type { RecentTransaction } from "@/lib/analytics-types";
import type { OutstandingSale } from "@/lib/sales/types";

export const DASHBOARD_QUEUE_LIMIT = 5;

export type DashboardTodaySales = {
  date: string;
  revenue: number;
  previousRevenue: number;
  transactionCount: number;
  previousTransactionCount: number;
  revenueDelta: number | null;
  transactionCountDelta: number | null;
};

export type DashboardQuotationWorkflow = {
  drafts: number;
  pendingReview: number;
  approvedReady: number;
};

export type DashboardOutstandingSummary = {
  totalRemainingBalance: number;
  openCount: number;
  partiallyPaidCount: number;
  overdueCount: number;
  items: OutstandingSale[];
};

export type DashboardSummaryResponse = {
  todaySales: DashboardTodaySales;
  quotationWorkflow: DashboardQuotationWorkflow;
  outstanding: DashboardOutstandingSummary;
  recentTransactions: RecentTransaction[];
};
