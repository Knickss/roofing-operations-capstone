import { SALES_HISTORY_MAX_SEARCH_LENGTH } from "./history-query";
import {
  calculateRemainingBalance,
  deriveCollectionState,
} from "./payment-status";
import { roundMoney } from "./money";
import type {
  OutstandingSale,
  PaymentSalesSummary,
  SaleStatus,
} from "./types";
import type { SaleFulfillment } from "./checkout";

export class OutstandingSalesQueryError extends Error {
  readonly status = 400;
  readonly code = "INVALID_QUERY";

  constructor(message: string) {
    super(message);
    this.name = "OutstandingSalesQueryError";
  }
}

export type OutstandingSalesQuery = {
  q: string | null;
};

export type OutstandingSaleRecord = {
  id: string;
  invoiceNumber: string;
  createdAt: Date;
  customerName: string;
  totalAmount: number;
  amountPaid: number;
  paymentDueAt: Date | null;
  quotationId: string | null;
  quotation: { id: string; clientName: string } | null;
  status: SaleStatus;
  fulfillment: SaleFulfillment;
  deliveryFee: number;
};

export function parseOutstandingSalesQuery(
  searchParams: URLSearchParams,
): OutstandingSalesQuery {
  const rawSearch = searchParams.get("q")?.trim() ?? "";
  if (rawSearch.length > SALES_HISTORY_MAX_SEARCH_LENGTH) {
    throw new OutstandingSalesQueryError(
      `Search cannot exceed ${SALES_HISTORY_MAX_SEARCH_LENGTH} characters.`,
    );
  }
  return { q: rawSearch.length > 0 ? rawSearch : null };
}

export function isOutstandingSale(sale: {
  status: SaleStatus;
  quotationId: string | null;
  totalAmount: number;
  amountPaid: number;
}): boolean {
  return (
    sale.status === "COMPLETED" &&
    calculateRemainingBalance(sale.totalAmount, sale.amountPaid) > 0
  );
}

export function summarizePaymentSales(
  sales: ReadonlyArray<{ totalAmount: number; amountPaid: number }>,
): PaymentSalesSummary {
  let collected = 0;
  let outstanding = 0;

  for (const sale of sales) {
    const remaining = calculateRemainingBalance(
      sale.totalAmount,
      sale.amountPaid,
    );
    if (remaining <= 0) continue;

    collected = roundMoney(collected + Number(sale.amountPaid));
    outstanding = roundMoney(outstanding + remaining);
  }

  return { collected, outstanding };
}

export function serializeOutstandingSale(
  sale: OutstandingSaleRecord,
  now = new Date(),
): OutstandingSale | null {
  if (!isOutstandingSale(sale)) {
    return null;
  }

  const collection = deriveCollectionState({
    saleStatus: sale.status,
    totalAmount: sale.totalAmount,
    amountPaid: sale.amountPaid,
    paymentDueAt: sale.paymentDueAt,
    now,
  });
  if (collection !== "PARTIALLY_PAID" && collection !== "OVERDUE") {
    return null;
  }

  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    createdAt: sale.createdAt.toISOString(),
    customerName: sale.customerName,
    quotationId: sale.quotationId,
    quotation: sale.quotation,
    totalAmount: Number(sale.totalAmount),
    amountPaid: Number(sale.amountPaid),
    remainingBalance: calculateRemainingBalance(
      sale.totalAmount,
      sale.amountPaid,
    ),
    paymentDueAt: sale.paymentDueAt?.toISOString() ?? null,
    collectionState: collection,
    fulfillment: sale.fulfillment,
    deliveryFee: Number(sale.deliveryFee),
  };
}

export const outstandingSaleInclude = {
  quotation: {
    select: { id: true, clientName: true },
  },
} as const;

export function outstandingSaleWhere(query: OutstandingSalesQuery) {
  return {
    status: "COMPLETED" as const,
    ...(query.q
      ? {
          OR: [
            {
              invoiceNumber: { contains: query.q, mode: "insensitive" as const },
            },
            {
              customerName: { contains: query.q, mode: "insensitive" as const },
            },
          ],
        }
      : {}),
  };
}

// Compatibility for existing consumers of the former quotation-only workspace.
export const isOutstandingQuotationSale = isOutstandingSale;
export const summarizeQuotationPaymentSales = summarizePaymentSales;
export const serializeOutstandingQuotationSale = serializeOutstandingSale;
