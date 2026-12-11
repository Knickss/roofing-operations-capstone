import {
  daysInclusive,
  isValidDateOnly,
  manilaDayEnd,
  manilaDayStart,
  manilaToday,
  startOfMonth,
} from "@/lib/analytics-dates";
import {
  SALE_FULFILLMENTS,
  SALE_PAYMENT_METHODS,
  type SaleFulfillment,
  type SalePaymentMethod,
} from "./checkout";
import { calculateRemainingBalance } from "./payment-status";
import { roundMoney } from "./money";
import {
  isSaleSource,
  isSaleStatus,
  type SalesHistorySummary,
  type SaleSource,
  type SaleStatus,
} from "./types";

export const SALES_HISTORY_MAX_RANGE_DAYS = 366;
export const SALES_HISTORY_DEFAULT_PAGE_SIZE = 20;
export const SALES_HISTORY_MAX_PAGE_SIZE = 50;
export const SALES_HISTORY_MAX_SEARCH_LENGTH = 80;

export class SalesHistoryQueryError extends Error {
  readonly status = 400;
  readonly code: string;

  constructor(message: string, code = "INVALID_QUERY") {
    super(message);
    this.name = "SalesHistoryQueryError";
    this.code = code;
  }
}

export type SalesHistoryQuery = {
  from: string;
  to: string;
  q: string | null;
  paymentMethod: SalePaymentMethod | null;
  fulfillment: SaleFulfillment | null;
  source: SaleSource | null;
  status: SaleStatus | null;
  page: number;
  pageSize: number;
};

export type SaleHistoryWhere = {
  createdAt: { gte: Date; lte: Date };
  OR?: Array<
    | { invoiceNumber: { contains: string; mode: "insensitive" } }
    | { customerName: { contains: string; mode: "insensitive" } }
  >;
  payments?: { some: { paymentMethod: SalePaymentMethod } };
  fulfillment?: SaleFulfillment;
  quotationId?: null | { not: null };
  status?: SaleStatus;
};

function optionalEnum<T extends string>(
  value: string | null,
  allowed: readonly T[],
  field: string,
): T | null {
  if (value === null || value === "" || value === "ALL") return null;
  if (!allowed.includes(value as T)) {
    throw new SalesHistoryQueryError(
      `${field} must be one of: ${allowed.join(", ")}.`,
    );
  }
  return value as T;
}

function parsePositiveInt(
  value: string | null,
  fallback: number,
  field: string,
): number {
  if (value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new SalesHistoryQueryError(`"${field}" must be a positive integer.`);
  }
  return parsed;
}

export function parseSalesHistoryQuery(
  searchParams: URLSearchParams,
  today = manilaToday(),
): SalesHistoryQuery {
  const from = searchParams.get("from")?.trim() || startOfMonth(today);
  const to = searchParams.get("to")?.trim() || today;

  if (!isValidDateOnly(from) || !isValidDateOnly(to)) {
    throw new SalesHistoryQueryError(
      "Query params `from` and `to` must be valid YYYY-MM-DD dates.",
    );
  }
  if (from > to) {
    throw new SalesHistoryQueryError("`from` must be on or before `to`.");
  }
  if (daysInclusive(from, to) > SALES_HISTORY_MAX_RANGE_DAYS) {
    throw new SalesHistoryQueryError(
      `Date range cannot exceed ${SALES_HISTORY_MAX_RANGE_DAYS} days.`,
    );
  }

  const rawSearch = searchParams.get("q")?.trim() ?? "";
  if (rawSearch.length > SALES_HISTORY_MAX_SEARCH_LENGTH) {
    throw new SalesHistoryQueryError(
      `Search cannot exceed ${SALES_HISTORY_MAX_SEARCH_LENGTH} characters.`,
    );
  }

  const paymentMethod = optionalEnum(
    searchParams.get("paymentMethod"),
    SALE_PAYMENT_METHODS,
    "paymentMethod",
  );
  const fulfillment = optionalEnum(
    searchParams.get("fulfillment"),
    SALE_FULFILLMENTS,
    "fulfillment",
  );
  const sourceValue = searchParams.get("source");
  const source =
    sourceValue === null || sourceValue === "" || sourceValue === "ALL"
      ? null
      : isSaleSource(sourceValue)
        ? sourceValue
        : (() => {
            throw new SalesHistoryQueryError(
              "source must be DIRECT or QUOTATION.",
            );
          })();
  const statusValue = searchParams.get("status");
  const status =
    statusValue === null || statusValue === "" || statusValue === "ALL"
      ? null
      : isSaleStatus(statusValue)
        ? statusValue
        : (() => {
            throw new SalesHistoryQueryError(
              "status must be COMPLETED or VOIDED.",
            );
          })();

  const page = parsePositiveInt(searchParams.get("page"), 1, "page");
  const pageSize = Math.min(
    parsePositiveInt(
      searchParams.get("pageSize"),
      SALES_HISTORY_DEFAULT_PAGE_SIZE,
      "pageSize",
    ),
    SALES_HISTORY_MAX_PAGE_SIZE,
  );

  return {
    from,
    to,
    q: rawSearch.length > 0 ? rawSearch : null,
    paymentMethod,
    fulfillment,
    source,
    status,
    page,
    pageSize,
  };
}

export function buildSaleHistoryWhere(
  query: SalesHistoryQuery,
): SaleHistoryWhere {
  const where: SaleHistoryWhere = {
    createdAt: {
      gte: manilaDayStart(query.from),
      lte: manilaDayEnd(query.to),
    },
  };

  if (query.q) {
    where.OR = [
      { invoiceNumber: { contains: query.q, mode: "insensitive" } },
      { customerName: { contains: query.q, mode: "insensitive" } },
    ];
  }
  if (query.paymentMethod) {
    where.payments = { some: { paymentMethod: query.paymentMethod } };
  }
  if (query.fulfillment) where.fulfillment = query.fulfillment;
  if (query.status) where.status = query.status;
  if (query.source === "DIRECT") where.quotationId = null;
  if (query.source === "QUOTATION") where.quotationId = { not: null };

  return where;
}

export function salesHistorySkip(query: SalesHistoryQuery): number {
  return (query.page - 1) * query.pageSize;
}

export function buildSalesHistorySummary(input: {
  transactionCount: number;
  completedCount: number;
  voidedCount: number;
  completedInvoiceTotal: number;
  completedAmountPaid: number;
}): SalesHistorySummary {
  const grossSales = roundMoney(Number(input.completedInvoiceTotal));
  const collectedAmount = roundMoney(Number(input.completedAmountPaid));
  return {
    transactionCount: input.transactionCount,
    completedCount: input.completedCount,
    voidedCount: input.voidedCount,
    grossSales,
    collectedAmount,
    outstandingBalance: calculateRemainingBalance(grossSales, collectedAmount),
  };
}

export function buildRoleSalesHistorySummary(
  summary: ReturnType<typeof buildSalesHistorySummary>,
  isAdmin: boolean,
  currentOutstandingBalance: number,
) {
  if (isAdmin) {
    return {
      ...summary,
      outstandingBalance: roundMoney(currentOutstandingBalance),
    };
  }

  return {
    transactionCount: summary.transactionCount,
    voidedCount: summary.voidedCount,
    outstandingBalance: roundMoney(currentOutstandingBalance),
  };
}
