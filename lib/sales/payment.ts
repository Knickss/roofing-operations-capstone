import { daysInclusive, seriesBucketKey } from "@/lib/analytics-dates";
import { formatDateShort, formatDateTime } from "@/lib/formatters";
import {
  calculateRemainingBalance,
  deriveCollectionState,
  type SaleCollectionState,
} from "./payment-status";
import {
  formatSalePaymentMethod,
  type SaleActor,
  type SaleCollectionSummary,
  type SalePaymentDto,
  type SaleStatus,
} from "./types";

export type { SaleCollectionSummary, SalePaymentDto };

export type SalePaymentRecord = {
  id: string;
  saleId?: string;
  paymentNumber: string;
  sequence: number;
  paymentMethod: string;
  amountApplied: number;
  amountTendered: number;
  changeDue: number;
  paidAt: Date;
  recordedBy: SaleActor | null;
};

export function buildPaymentNumber(
  invoiceNumber: string,
  sequence: number,
): string {
  return `PAY-${invoiceNumber}-${String(sequence).padStart(2, "0")}`;
}

export function formatCollectionState(state: SaleCollectionState): string {
  switch (state) {
    case "PAID":
      return "Paid";
    case "PARTIALLY_PAID":
      return "Partially paid";
    case "OVERDUE":
      return "Overdue";
    case "VOIDED":
      return "Voided";
  }
}

export function formatPaymentDueAt(value: Date | string | null): string | null {
  if (!value) return null;
  return formatDateShort(value);
}

export function formatRelativePaymentDue(
  paymentDueAt: Date | string | null,
  collectionState: Extract<SaleCollectionState, "PARTIALLY_PAID" | "OVERDUE">,
  today: string,
): string {
  if (!paymentDueAt) return "No due date";

  const dueInstant =
    typeof paymentDueAt === "string" ? new Date(paymentDueAt) : paymentDueAt;
  const dueDate = seriesBucketKey(dueInstant, "day");

  if (collectionState === "OVERDUE" || dueDate < today) {
    const calendarDaysLate =
      dueDate < today ? daysInclusive(dueDate, today) - 1 : 0;
    const daysLate = Math.max(
      calendarDaysLate,
      collectionState === "OVERDUE" ? 1 : 0,
    );
    return `Overdue by ${daysLate} ${daysLate === 1 ? "day" : "days"}`;
  }

  if (dueDate === today) return "Due today";

  const daysUntil = daysInclusive(today, dueDate) - 1;
  if (daysUntil === 1) return "Due tomorrow";
  return `Due in ${daysUntil} days`;
}

export function formatPaymentPaidAt(value: Date | string): string {
  return formatDateTime(value);
}

export function serializeSalePayment(payment: SalePaymentRecord): SalePaymentDto {
  return {
    id: payment.id,
    paymentNumber: payment.paymentNumber,
    sequence: payment.sequence,
    paymentMethod: payment.paymentMethod,
    amountApplied: Number(payment.amountApplied),
    amountTendered: Number(payment.amountTendered),
    changeDue: Number(payment.changeDue),
    paidAt: payment.paidAt.toISOString(),
    recordedBy: payment.recordedBy
      ? {
          userId: payment.recordedBy.userId,
          displayName: payment.recordedBy.displayName,
        }
      : null,
  };
}

export function toSaleCollectionSummary(input: {
  saleStatus: SaleStatus;
  totalAmount: number;
  amountPaid: number;
  paymentDueAt: Date | null;
  now: Date;
}): SaleCollectionSummary {
  const totalAmount = Number(input.totalAmount);
  const amountPaid = Number(input.amountPaid);
  return {
    totalAmount,
    amountPaid,
    remainingBalance: calculateRemainingBalance(totalAmount, amountPaid),
    paymentDueAt: input.paymentDueAt?.toISOString() ?? null,
    collectionState: deriveCollectionState({
      ...input,
      totalAmount,
      amountPaid,
    }),
  };
}

export { formatSalePaymentMethod };
