import { roundMoney } from "./money";
import { DEFAULT_BUSINESS_RULES, type PaymentTerms } from "@/lib/business-settings/rules";

export const INITIAL_PAYMENT_RATE = 0.25;
export const PAYMENT_DUE_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function calculateMinimumInitialPayment(invoiceTotal: number, terms: PaymentTerms = DEFAULT_BUSINESS_RULES): number {
  return roundMoney(roundMoney(invoiceTotal) * terms.initialPaymentPercent / 100);
}

export function meetsMinimumInitialPayment(
  amount: number,
  invoiceTotal: number,
  terms: PaymentTerms = DEFAULT_BUSINESS_RULES,
): boolean {
  return roundMoney(amount) >= calculateMinimumInitialPayment(invoiceTotal, terms);
}

export function calculatePaymentDueAt(paidAt: Date, terms: PaymentTerms = DEFAULT_BUSINESS_RULES): Date {
  return new Date(paidAt.getTime() + terms.balanceDueDays * MS_PER_DAY);
}
