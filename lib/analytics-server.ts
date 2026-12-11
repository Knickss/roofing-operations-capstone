import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  manilaDayEnd,
  manilaDayStart,
  previousEqualRange,
} from "@/lib/analytics-dates";
import { outstandingSaleInclude, outstandingSaleWhere, serializeOutstandingSale } from "@/lib/sales/outstanding";
import type {
  AnalyticsCollection,
  SaleWithItems,
} from "@/lib/analytics-reporting";

export {
  buildAnalyticsResponse,
  buildMonthlyTransactionSeries,
  buildPaymentCollections,
  filterCollectionsInRange,
  filterSalesInRange,
  filterSalesOnDate,
  isReportableCollection,
  summarizeCollections,
  summarizeSales,
  type AnalyticsCollection,
  type SaleWithItems,
} from "@/lib/analytics-reporting";

type AnalyticsDatabase = Pick<Prisma.TransactionClient, "sale" | "salePayment">;

export async function loadSales(from: string, to: string, db: AnalyticsDatabase = prisma): Promise<SaleWithItems[]> {
  return db.sale.findMany({
    where: {
      status: "COMPLETED",
      createdAt: {
        gte: manilaDayStart(from),
        lte: manilaDayEnd(to),
      },
    },
    orderBy: { createdAt: "desc" },
    include: {
      payments: {
        select: { paymentMethod: true },
        orderBy: { sequence: "asc" },
      },
      items: {
        include: {
          material: {
            select: {
              id: true,
              name: true,
              sku: true,
              category: true,
            },
          },
        },
      },
    },
  });
}

export async function loadMonthlySaleDates(from: string, to: string): Promise<Date[]> {
  const sales = await prisma.sale.findMany({
    where: {
      status: "COMPLETED",
      createdAt: {
        gte: manilaDayStart(from),
        lte: manilaDayEnd(to),
      },
    },
    select: { createdAt: true },
  });

  return sales.map((sale) => sale.createdAt);
}

export async function loadCollections(
  from: string,
  to: string,
  db: AnalyticsDatabase = prisma,
): Promise<AnalyticsCollection[]> {
  const payments = await db.salePayment.findMany({
    where: {
      paidAt: {
        gte: manilaDayStart(from),
        lte: manilaDayEnd(to),
      },
      sale: {
        status: "COMPLETED",
      },
    },
    select: {
      id: true,
      saleId: true,
      paymentMethod: true,
      amountApplied: true,
      paidAt: true,
      sale: {
        select: { status: true },
      },
    },
  });

  return payments.map((payment) => ({
    id: payment.id,
    saleId: payment.saleId,
    paymentMethod: payment.paymentMethod,
    amountApplied: Number(payment.amountApplied),
    paidAt: payment.paidAt,
    saleStatus: payment.sale.status,
  }));
}

/** The caller supplies one repeatable-read transaction and its snapshot timestamp. */
export async function loadAnalyticsExportData(
  db: AnalyticsDatabase, range: { from: string; to: string }, asOf: Date,
) {
  const previous = previousEqualRange(range.from, range.to);
  const [currentSales, previousSales, currentCollections, previousCollections, openSales] = await Promise.all([
    loadSales(range.from, range.to, db),
    loadSales(previous.from, previous.to, db),
    loadCollections(range.from, range.to, db),
    loadCollections(previous.from, previous.to, db),
    db.sale.findMany({
      where: {
        ...outstandingSaleWhere({ q: null }),
        amountPaid: { lt: db.sale.fields.totalAmount },
      },
      include: outstandingSaleInclude,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  return {
    ...range, asOf, currentSales, previousSales, currentCollections, previousCollections,
    outstanding: openSales.flatMap((sale) => {
      const serialized = serializeOutstandingSale(sale, asOf);
      return serialized ? [serialized] : [];
    }),
  };
}
