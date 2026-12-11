import { roundMoney } from "./money";
import type { SaleStatus } from "./types";

export const COLLECTION_STATES = ["PAID", "PARTIALLY_PAID", "OVERDUE"] as const;
export type CollectionState = (typeof COLLECTION_STATES)[number];
export type SaleCollectionState = CollectionState | "VOIDED";

export const SALE_PAYMENT_ERROR_CODES = {
  INITIAL_PAYMENT_BELOW_MINIMUM: "INITIAL_PAYMENT_BELOW_MINIMUM",
  MISSING_QUOTATION_PAYMENT: "MISSING_QUOTATION_PAYMENT",
  INVALID_PAYMENT: "INVALID_PAYMENT",
  PAYMENT_EXCEEDS_BALANCE: "PAYMENT_EXCEEDS_BALANCE",
  DIRECT_SALE_INSTALLMENT: "DIRECT_SALE_INSTALLMENT",
  SALE_ALREADY_PAID: "SALE_ALREADY_PAID",
  SALE_VOIDED: "SALE_VOIDED",
  PAYMENT_CONFLICT: "PAYMENT_CONFLICT",
  SALE_NOT_FOUND: "SALE_NOT_FOUND",
} as const;

export type SalePaymentErrorCode =
  (typeof SALE_PAYMENT_ERROR_CODES)[keyof typeof SALE_PAYMENT_ERROR_CODES];

export function calculateAppliedAmount(input: {
  totalAmount: number;
  amountTendered: number;
  changeDue: number;
}): number {
  const covered = roundMoney(
    roundMoney(input.amountTendered) - roundMoney(input.changeDue),
  );
  return roundMoney(
    Math.min(roundMoney(input.totalAmount), Math.max(0, covered)),
  );
}

export function calculateRemainingBalance(
  totalAmount: number,
  amountPaid: number,
): number {
  return roundMoney(
    Math.max(0, roundMoney(totalAmount) - roundMoney(amountPaid)),
  );
}

export function deriveCollectionState(input: {
  saleStatus: SaleStatus;
  totalAmount: number;
  amountPaid: number;
  paymentDueAt: Date | null;
  now: Date;
}): SaleCollectionState {
  if (input.saleStatus === "VOIDED") {
    return "VOIDED";
  }

  if (calculateRemainingBalance(input.totalAmount, input.amountPaid) <= 0) {
    return "PAID";
  }

  if (
    input.paymentDueAt !== null &&
    input.now.getTime() > input.paymentDueAt.getTime()
  ) {
    return "OVERDUE";
  }

  return "PARTIALLY_PAID";
}
