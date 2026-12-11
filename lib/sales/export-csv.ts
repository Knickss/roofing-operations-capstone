import { serializeCsv } from "@/lib/csv";
import { formatCollectionState } from "@/lib/sales/payment";
import {
  cashierLabel,
  formatSaleFulfillment,
  formatSalePaymentMethod,
  formatSaleSource,
  formatSaleStatus,
  type SaleHistoryListItem,
} from "@/lib/sales/types";

export const SALE_TRANSACTION_CSV_COLUMNS = [
  "Invoice",
  "Date",
  "Customer",
  "Source",
  "Payment method",
  "Fulfillment",
  "Sale status",
  "Collection status",
  "Item count",
  "Total",
  "Amount paid",
  "Balance",
  "Payment due date",
  "Delivery fee",
  "Cashier",
  "Quotation ID",
] as const;

function formatMoney(value: number): string {
  return Number(value || 0).toFixed(2);
}

function manilaDateParts(value: string | Date): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
} {
  const date = typeof value === "string" ? new Date(value) : value;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const lookup = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour: lookup.hour === "24" ? "00" : lookup.hour,
    minute: lookup.minute,
  };
}

export function formatSaleCsvDateTime(value: string | Date): string {
  const parts = manilaDateParts(value);
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function formatSaleCsvDate(value: string | Date | null): string {
  if (!value) return "";
  const parts = manilaDateParts(value);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function saleToCsvRow(sale: SaleHistoryListItem): string[] {
  return [
    sale.invoiceNumber,
    formatSaleCsvDateTime(sale.createdAt),
    sale.customerName,
    formatSaleSource(sale.quotationId),
    formatSalePaymentMethod(sale.paymentMethod),
    formatSaleFulfillment(sale.fulfillment),
    formatSaleStatus(sale.status),
    formatCollectionState(sale.collectionState),
    String(sale.itemCount),
    formatMoney(sale.totalAmount),
    formatMoney(sale.amountPaid),
    formatMoney(sale.remainingBalance),
    formatSaleCsvDate(sale.paymentDueAt),
    formatMoney(sale.deliveryFee),
    cashierLabel(sale.createdBy),
    sale.quotationId ?? "",
  ];
}

export function buildSalesTransactionsCsv(
  sales: readonly SaleHistoryListItem[],
): string {
  return serializeCsv([
    [...SALE_TRANSACTION_CSV_COLUMNS],
    ...sales.map(saleToCsvRow),
  ]);
}

export function salesTransactionsCsvFilename(from: string, to: string): string {
  return `sales-transactions-${from}-to-${to}.csv`;
}
