import type { SaleFulfillment } from "./checkout";
import type { SaleCollectionState } from "./payment-status";
import type { BusinessDocumentSnapshot } from "@/lib/business-settings/types";
import type { RoofSheetSnapshot, RoofSheetRequirement } from "@/lib/roof-sheet-requirements";
import type { SaleItemOrder } from "./item-order";

export const SALE_STATUSES = ["COMPLETED", "VOIDED"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const SALE_SOURCES = ["DIRECT", "QUOTATION"] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

export type SaleActor = {
  userId: string;
  displayName: string | null;
};

export type SaleLineSnapshot = SaleItemOrder & {
  fulfillmentModeSnapshot?: string | null;
  roofSheetSnapshot?: RoofSheetSnapshot | null;
  roofSheetRequirement?: RoofSheetRequirement | null;
  id: string;
  materialId: string;
  quantity: number;
  priceSold: number;
  subtotal: number;
  selectedColor: string | null;
  nameSnapshot: string;
  skuSnapshot: string | null;
  unitTypeSnapshot: string;
};

export const MIXED_PAYMENT_METHOD = "MIXED";

export type SaleHistoryListItem = {
  id: string;
  invoiceNumber: string;
  createdAt: string;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentDueAt: string | null;
  collectionState: SaleCollectionState;
  fulfillment: SaleFulfillment;
  deliveryFee: number;
  quotationId: string | null;
  quotation: { id: string; clientName: string } | null;
  status: SaleStatus;
  createdBy: SaleActor | null;
  itemCount: number;
};

export type SalePaymentDto = {
  id: string;
  paymentNumber: string;
  sequence: number;
  paymentMethod: string;
  amountApplied: number;
  amountTendered: number;
  changeDue: number;
  paidAt: string;
  recordedBy: SaleActor | null;
};

export type SaleCollectionSummary = {
  totalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentDueAt: string | null;
  collectionState: SaleCollectionState;
};

export type SaleDetail = SaleHistoryListItem & {
  customerPhone?: string | null;
  paymentTermsSnapshot?: import("@/lib/business-settings/rules").PaymentTerms | null;
  documentSnapshot?: BusinessDocumentSnapshot | null;
  changeDue: number;
  items: SaleLineSnapshot[];
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: SaleActor | null;
  payments: SalePaymentDto[];
};

export type OutstandingSale = {
  id: string;
  invoiceNumber: string;
  createdAt: string;
  customerName: string;
  quotationId: string | null;
  quotation: { id: string; clientName: string } | null;
  totalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentDueAt: string | null;
  collectionState: Extract<SaleCollectionState, "PARTIALLY_PAID" | "OVERDUE">;
  fulfillment: SaleFulfillment;
  deliveryFee: number;
};

export type PaymentSalesSummary = {
  collected: number;
  outstanding: number;
};

export type RecordedSalePaymentResponse = {
  payment: SalePaymentDto;
  sale: SaleDetail;
};

export type SalesHistorySummary = {
  transactionCount: number;
  voidedCount: number;
  outstandingBalance: number;
  completedCount?: number;
  grossSales?: number;
  collectedAmount?: number;
};

/** Historical type name retained for existing callers. */
export type OutstandingQuotationSale = OutstandingSale;
export type QuotationPaymentSalesSummary = PaymentSalesSummary;

export type SalesHistoryResponse = {
  items: SaleHistoryListItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  summary: SalesHistorySummary;
};

export function isSaleStatus(value: unknown): value is SaleStatus {
  return (
    typeof value === "string" &&
    SALE_STATUSES.includes(value as SaleStatus)
  );
}

export function isSaleSource(value: unknown): value is SaleSource {
  return (
    typeof value === "string" &&
    SALE_SOURCES.includes(value as SaleSource)
  );
}

export function saleLineDisplayName(item: {
  nameSnapshot?: string | null;
  selectedColor?: string | null;
}): string {
  const name = item.nameSnapshot?.trim() || "Purchased item";
  const color = item.selectedColor?.trim();
  return color ? `${name} (${color})` : name;
}

export function summarizeSalePaymentMethods(
  payments: ReadonlyArray<{ paymentMethod: string }>,
  fallback: string,
): string {
  const methods: string[] = [];
  for (const payment of payments) {
    const method = payment.paymentMethod.trim();
    if (!method || methods.includes(method)) continue;
    methods.push(method);
  }
  if (methods.length === 0) return fallback;
  if (methods.length === 1) return methods[0]!;
  return MIXED_PAYMENT_METHOD;
}

export function formatSalePaymentMethod(value: string): string {
  if (value === MIXED_PAYMENT_METHOD) return "Mixed";
  if (value === "BANK_TRANSFER") return "Bank transfer";
  if (value === "GCASH") return "GCash";
  if (value === "CASH") return "Cash";
  return value;
}

export function formatSaleFulfillment(value: string): string {
  return value === "DELIVERY" ? "Delivery" : "Store pickup";
}

export function formatSaleSource(quotationId: string | null): string {
  return quotationId ? "Quotation" : "Direct";
}

export function formatSaleStatus(status: SaleStatus): string {
  return status === "VOIDED" ? "Voided" : "Completed";
}

export function cashierLabel(actor: SaleActor | null): string {
  return actor?.displayName?.trim() || "Unknown cashier";
}

export function canVoidCompletedSale(status: SaleStatus): boolean {
  return status === "COMPLETED";
}
