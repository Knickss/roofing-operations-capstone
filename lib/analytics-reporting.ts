import type {
  AnalyticsGranularity,
  AnalyticsResponse,
  AnalyticsProduct,
  BestSellerItem,
  CategorySalesPoint,
  CollectionsSeriesPoint,
  PaymentMethodBreakdown,
  MonthlyTransactionPoint,
  RevenueSeriesPoint,
} from "@/lib/analytics-types";
import {
  buildSeriesKeys,
  chooseGranularity,
  manilaDayEnd,
  manilaDayStart,
  percentChange,
  previousEqualRange,
  seriesBucketKey,
  seriesBucketLabel,
} from "@/lib/analytics-dates";
import { roundMoney } from "@/lib/sales/money";
import { summarizeSalePaymentMethods } from "@/lib/sales/types";

export type SaleWithItems = {
  id: string;
  invoiceNumber: string;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  deliveryFee?: number;
  createdAt: Date;
  payments?: Array<{ paymentMethod: string }>;
  items: Array<{
    quantity: number;
    subtotal: number;
    materialId: string;
    unitTypeSnapshot: string;
    material: {
      id: string;
      name: string;
      sku: string | null;
      category: string;
    };
  }>;
};

export function buildSoldProducts(sales: SaleWithItems[]): AnalyticsProduct[] {
  const products = new Map<string, AnalyticsProduct & { saleIds: Set<string>; quantityPrecision: number }>();
  for (const sale of sales) {
    for (const item of sale.items) {
      const unitType = item.unitTypeSnapshot || "METER";
      const key = JSON.stringify([item.materialId, unitType]);
      const product = products.get(key) ?? {
        materialId: item.materialId, name: item.material.name, sku: item.material.sku,
        category: item.material.category || "Uncategorized", unitType,
        quantitySold: 0, revenue: 0, transactionCount: 0, saleIds: new Set<string>(), quantityPrecision: 0,
      };
      product.quantitySold += Number(item.quantity);
      const [digits, exponent = "0"] = String(item.quantity).split("e");
      product.quantityPrecision = Math.max(product.quantityPrecision, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
      product.revenue = roundMoney(product.revenue + Number(item.subtotal));
      product.saleIds.add(sale.id);
      products.set(key, product);
    }
  }
  return Array.from(products.values(), ({ saleIds, quantityPrecision, ...product }) => ({
    ...product,
    // Remove addition residue without imposing a new precision cap on historical meter sales.
    quantitySold: quantityPrecision <= 100 ? Number(product.quantitySold.toFixed(quantityPrecision)) : product.quantitySold,
    transactionCount: saleIds.size,
  })).sort((a, b) => b.revenue - a.revenue || a.materialId.localeCompare(b.materialId) || a.unitType.localeCompare(b.unitType));
}

export type AnalyticsCollection = {
  id: string;
  saleId: string;
  paymentMethod: string;
  amountApplied: number;
  paidAt: Date;
  saleStatus?: string;
};

export function isReportableCollection(payment: AnalyticsCollection): boolean {
  return payment.saleStatus !== "VOIDED";
}

export function summarizeSales(sales: SaleWithItems[]) {
  const revenue = roundMoney(
    sales.reduce((sum, sale) => sum + Number(sale.totalAmount), 0),
  );
  const transactionCount = sales.length;

  return {
    revenue,
    transactionCount,
    averageOrderValue:
      transactionCount > 0 ? roundMoney(revenue / transactionCount) : 0,
  };
}

export function summarizeCollections(payments: AnalyticsCollection[]): number {
  return roundMoney(
    payments
      .filter(isReportableCollection)
      .reduce((sum, payment) => sum + Number(payment.amountApplied), 0),
  );
}

export function filterSalesOnDate(
  sales: SaleWithItems[],
  dateOnly: string,
): SaleWithItems[] {
  return filterSalesInRange(sales, dateOnly, dateOnly);
}

export function filterSalesInRange(
  sales: SaleWithItems[],
  from: string,
  to: string,
): SaleWithItems[] {
  const start = manilaDayStart(from);
  const end = manilaDayEnd(to);
  return sales.filter(
    (sale) => sale.createdAt >= start && sale.createdAt <= end,
  );
}

export function filterCollectionsInRange(
  payments: AnalyticsCollection[],
  from: string,
  to: string,
): AnalyticsCollection[] {
  const start = manilaDayStart(from);
  const end = manilaDayEnd(to);
  return payments.filter(
    (payment) => payment.paidAt >= start && payment.paidAt <= end,
  );
}

function buildRevenueSeries(
  sales: SaleWithItems[],
  from: string,
  to: string,
  granularity: AnalyticsGranularity,
): RevenueSeriesPoint[] {
  const keys = buildSeriesKeys(from, to, granularity);
  const buckets = new Map(
    keys.map((key) => [
      key,
      {
        key,
        label: seriesBucketLabel(key, granularity),
        revenue: 0,
        transactionCount: 0,
      } satisfies RevenueSeriesPoint,
    ]),
  );

  for (const sale of sales) {
    const key = seriesBucketKey(sale.createdAt, granularity);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.revenue = roundMoney(bucket.revenue + Number(sale.totalAmount));
    bucket.transactionCount += 1;
  }

  return keys.map((key) => buckets.get(key)!);
}

function buildCategorySales(sales: SaleWithItems[]): CategorySalesPoint[] {
  const revenueByCategory = new Map<string, number>();

  for (const sale of sales) {
    for (const item of sale.items) {
      const category = item.material.category || "Uncategorized";
      revenueByCategory.set(
        category,
        (revenueByCategory.get(category) ?? 0) + Number(item.subtotal),
      );
    }
  }

  const rankedCategories = Array.from(revenueByCategory, ([category, revenue]) => ({
    category,
    revenue: roundMoney(revenue),
  }))
    .filter((entry) => entry.revenue > 0)
    .sort(
      (left, right) =>
        right.revenue - left.revenue || left.category.localeCompare(right.category),
    );
  const totalRevenue = roundMoney(
    rankedCategories.reduce((sum, entry) => sum + entry.revenue, 0),
  );

  return rankedCategories.map((entry) => ({
    ...entry,
    share: totalRevenue > 0 ? entry.revenue / totalRevenue : 0,
  }));
}

export function buildMonthlyTransactionSeries(
  saleDates: Date[],
  from: string,
  to: string,
): MonthlyTransactionPoint[] {
  const buckets = new Map(
    buildSeriesKeys(from, to, "month").map((key) => [key, 0]),
  );

  for (const date of saleDates) {
    const key = seriesBucketKey(date, "month");
    if (buckets.has(key)) buckets.set(key, buckets.get(key)! + 1);
  }

  return Array.from(buckets, ([key, transactionCount]) => ({
    key,
    label: seriesBucketLabel(key, "month"),
    transactionCount,
  }));
}

function buildCollectionsSeries(
  payments: AnalyticsCollection[],
  from: string,
  to: string,
  granularity: AnalyticsGranularity,
): CollectionsSeriesPoint[] {
  const keys = buildSeriesKeys(from, to, granularity);
  const buckets = new Map(
    keys.map((key) => [
      key,
      {
        key,
        label: seriesBucketLabel(key, granularity),
        collected: 0,
        paymentCount: 0,
      } satisfies CollectionsSeriesPoint,
    ]),
  );

  for (const payment of payments) {
    if (!isReportableCollection(payment)) continue;
    const key = seriesBucketKey(payment.paidAt, granularity);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    bucket.collected = roundMoney(
      bucket.collected + Number(payment.amountApplied),
    );
    bucket.paymentCount += 1;
  }

  return keys.map((key) => buckets.get(key)!);
}

function buildBestSellers(sales: SaleWithItems[], limit = 8): BestSellerItem[] {
  const byMaterial = new Map<
    string,
    {
      materialId: string;
      name: string;
      sku: string | null;
      revenue: number;
      quantities: Map<string, number>;
    }
  >();

  for (const sale of sales) {
    for (const item of sale.items) {
      const unitType = item.unitTypeSnapshot || "METER";
      const existing = byMaterial.get(item.materialId);
      if (existing) {
        existing.revenue = roundMoney(existing.revenue + Number(item.subtotal));
        existing.quantities.set(
          unitType,
          (existing.quantities.get(unitType) ?? 0) + Number(item.quantity),
        );
      } else {
        byMaterial.set(item.materialId, {
          materialId: item.materialId,
          name: item.material.name,
          sku: item.material.sku,
          revenue: roundMoney(Number(item.subtotal)),
          quantities: new Map([[unitType, Number(item.quantity)]]),
        });
      }
    }
  }

  return Array.from(byMaterial.values())
    .map((item) => ({
      materialId: item.materialId,
      name: item.name,
      sku: item.sku,
      revenue: item.revenue,
      quantities: Array.from(item.quantities.entries())
        .map(([unitType, quantitySold]) => ({ unitType, quantitySold }))
        .sort((a, b) => {
          if (b.quantitySold !== a.quantitySold) {
            return b.quantitySold - a.quantitySold;
          }
          return a.unitType.localeCompare(b.unitType);
        }),
    }))
    .sort((a, b) => {
      if (b.revenue !== a.revenue) {
        return b.revenue - a.revenue;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

export function buildPaymentCollections(
  payments: AnalyticsCollection[],
): PaymentMethodBreakdown[] {
  const reportable = payments.filter(isReportableCollection);
  const byMethod = new Map<string, { collected: number; paymentCount: number }>();
  const totalCollected = summarizeCollections(reportable);

  for (const payment of reportable) {
    const method = payment.paymentMethod || "UNKNOWN";
    const existing = byMethod.get(method) ?? { collected: 0, paymentCount: 0 };
    existing.collected = roundMoney(
      existing.collected + Number(payment.amountApplied),
    );
    existing.paymentCount += 1;
    byMethod.set(method, existing);
  }

  return Array.from(byMethod.entries())
    .map(([paymentMethod, stats]) => ({
      paymentMethod,
      collected: stats.collected,
      paymentCount: stats.paymentCount,
      share: totalCollected > 0 ? stats.collected / totalCollected : 0,
    }))
    .sort((a, b) => b.collected - a.collected);
}

export function buildAnalyticsResponse(input: {
  from: string;
  to: string;
  currentSales: SaleWithItems[];
  previousSales: SaleWithItems[];
  currentCollections: AnalyticsCollection[];
  previousCollections: AnalyticsCollection[];
}): AnalyticsResponse {
  const previous = previousEqualRange(input.from, input.to);
  const granularity = chooseGranularity(input.from, input.to);
  const booked = summarizeSales(input.currentSales);
  const previousBooked = summarizeSales(input.previousSales);
  const current = {
    ...booked,
    collected: summarizeCollections(input.currentCollections),
  };
  const previousKpi = {
    ...previousBooked,
    collected: summarizeCollections(input.previousCollections),
  };

  return {
    range: {
      from: input.from,
      to: input.to,
      start: manilaDayStart(input.from).toISOString(),
      end: manilaDayEnd(input.to).toISOString(),
    },
    previousRange: {
      from: previous.from,
      to: previous.to,
      start: manilaDayStart(previous.from).toISOString(),
      end: manilaDayEnd(previous.to).toISOString(),
    },
    granularity,
    current,
    previous: previousKpi,
    deltas: {
      revenue: percentChange(current.revenue, previousKpi.revenue),
      collected: percentChange(current.collected, previousKpi.collected),
      transactionCount: percentChange(
        current.transactionCount,
        previousKpi.transactionCount,
      ),
      averageOrderValue: percentChange(
        current.averageOrderValue,
        previousKpi.averageOrderValue,
      ),
    },
    revenueSeries: buildRevenueSeries(
      input.currentSales,
      input.from,
      input.to,
      granularity,
    ),
    monthlyTransactions: buildMonthlyTransactionSeries(
      input.currentSales.map((sale) => sale.createdAt),
      input.from,
      input.to,
    ),
    previousRevenueSeries: buildRevenueSeries(
      input.previousSales,
      previous.from,
      previous.to,
      granularity,
    ),
    collectionsSeries: buildCollectionsSeries(
      input.currentCollections,
      input.from,
      input.to,
      granularity,
    ),
    previousCollectionsSeries: buildCollectionsSeries(
      input.previousCollections,
      previous.from,
      previous.to,
      granularity,
    ),
    bestSellers: buildBestSellers(input.currentSales),
    categorySales: buildCategorySales(input.currentSales),
    paymentMethods: buildPaymentCollections(input.currentCollections),
    recentTransactions: input.currentSales.slice(0, 10).map((sale) => ({
      id: sale.id,
      invoiceNumber: sale.invoiceNumber,
      customerName: sale.customerName,
      paymentMethod: summarizeSalePaymentMethods(
        sale.payments ?? [],
        sale.paymentMethod,
      ),
      totalAmount: Number(sale.totalAmount),
      createdAt: sale.createdAt.toISOString(),
      itemCount: sale.items.length,
    })),
  };
}
