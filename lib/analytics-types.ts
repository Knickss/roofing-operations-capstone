export type AnalyticsGranularity = "hour" | "day" | "week" | "month";

export type AnalyticsKpi = {
  /** Non-voided invoice totals booked at sale creation. */
  revenue: number;
  /** Amount applied from payment rows in the period, excluding voided sales. */
  collected: number;
  transactionCount: number;
  averageOrderValue: number;
};

export type AnalyticsDelta = {
  revenue: number | null;
  collected: number | null;
  transactionCount: number | null;
  averageOrderValue: number | null;
};

export type RevenueSeriesPoint = {
  key: string;
  label: string;
  revenue: number;
  transactionCount: number;
};

export type MonthlyTransactionPoint = {
  key: string;
  label: string;
  transactionCount: number;
};

export type CollectionsSeriesPoint = {
  key: string;
  label: string;
  collected: number;
  paymentCount: number;
};

export type BestSellerQuantity = {
  unitType: string;
  quantitySold: number;
};

export type BestSellerItem = {
  materialId: string;
  name: string;
  sku: string | null;
  revenue: number;
  quantities: BestSellerQuantity[];
};

/** Each count is distinct within this material/unit group, not additive across products. */
export type AnalyticsProduct = {
  materialId: string;
  name: string;
  sku: string | null;
  category: string;
  unitType: string;
  quantitySold: number;
  revenue: number;
  transactionCount: number;
};

export type PaymentMethodBreakdown = {
  paymentMethod: string;
  collected: number;
  paymentCount: number;
  share: number;
};

export type CategorySalesPoint = {
  category: string;
  revenue: number;
  share: number;
};

export type RecentTransaction = {
  id: string;
  invoiceNumber: string;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  createdAt: string;
  itemCount: number;
};

export type AnalyticsPeriod = {
  from: string;
  to: string;
  start: string;
  end: string;
};

export type AnalyticsResponse = {
  range: AnalyticsPeriod;
  previousRange: AnalyticsPeriod;
  granularity: AnalyticsGranularity;
  current: AnalyticsKpi;
  previous: AnalyticsKpi;
  deltas: AnalyticsDelta;
  revenueSeries: RevenueSeriesPoint[];
  monthlyTransactions: MonthlyTransactionPoint[];
  previousRevenueSeries: RevenueSeriesPoint[];
  collectionsSeries: CollectionsSeriesPoint[];
  previousCollectionsSeries: CollectionsSeriesPoint[];
  bestSellers: BestSellerItem[];
  categorySales: CategorySalesPoint[];
  paymentMethods: PaymentMethodBreakdown[];
  recentTransactions: RecentTransaction[];
};
