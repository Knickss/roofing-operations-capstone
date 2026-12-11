import {
  applyTenderToBalance,
  SALE_PAYMENT_METHODS,
  SaleCheckoutError,
  type SalePaymentMethod,
  type SettledPayment,
} from "./checkout";
import { roundMoney } from "./money";
import { buildPaymentNumber, type SalePaymentRecord } from "./payment";
import {
  calculateRemainingBalance,
  SALE_PAYMENT_ERROR_CODES,
} from "./payment-status";
import type { SaleStatus } from "./types";

export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

export class SalePaymentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "SalePaymentError";
    this.status = status;
    this.code = code;
  }
}

export type SubsequentPaymentInput = {
  readonly paymentMethod: SalePaymentMethod;
  readonly amount: number;
  readonly idempotencyKey: string | null;
};

export type PayableSale = {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly quotationId: string | null;
  readonly status: SaleStatus;
  readonly totalAmount: number;
  readonly amountPaid: number;
  readonly paymentCount: number;
};

export type PaymentWrite = {
  readonly saleId: string;
  readonly paymentNumber: string;
  readonly sequence: number;
  readonly paymentMethod: SalePaymentMethod;
  readonly amountApplied: number;
  readonly amountTendered: number;
  readonly changeDue: number;
  readonly paidAt: Date;
  readonly recordedByUserId: string;
  readonly idempotencyKey: string | null;
};

export type SubsequentPaymentStore = {
  findSaleForUpdate(id: string): Promise<PayableSale | null>;
  findPaymentByIdempotencyKey(key: string): Promise<SalePaymentRecord | null>;
  createPayment(input: PaymentWrite): Promise<SalePaymentRecord>;
  applyPaymentToSale(input: {
    saleId: string;
    nextAmountPaid: number;
    changeDue: number;
    expectedAmountPaid: number;
  }): Promise<boolean>;
};

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

function parsePaymentMethod(value: unknown): SalePaymentMethod {
  if (
    typeof value !== "string" ||
    !SALE_PAYMENT_METHODS.includes(value as SalePaymentMethod)
  ) {
    throw new SalePaymentError(
      "Payment method must be CASH, GCASH, or BANK_TRANSFER.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }
  return value as SalePaymentMethod;
}

function parseIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    throw new SalePaymentError(
      "Idempotency key must be a string.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new SalePaymentError(
      `Idempotency key cannot exceed ${IDEMPOTENCY_KEY_MAX_LENGTH} characters.`,
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }
  return trimmed;
}

export function parseSubsequentPaymentRequest(
  value: unknown,
): SubsequentPaymentInput {
  if (!isObject(value)) {
    throw new SalePaymentError(
      "Request body must be a JSON object.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }

  const amount = value.amount;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    throw new SalePaymentError(
      "Payment amount must be a positive number.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }

  return {
    paymentMethod: parsePaymentMethod(value.paymentMethod),
    amount,
    idempotencyKey: parseIdempotencyKey(value.idempotencyKey),
  };
}

export function settleInstallmentPayment(
  remainingBalance: number,
  paymentMethod: SalePaymentMethod,
  amount: number,
): SettledPayment {
  return applyTenderToBalance({
    remainingBalance,
    paymentMethod,
    amount,
  });
}

export function assertSaleAcceptsInstallment(sale: PayableSale): number {
  if (sale.status === "VOIDED") {
    throw new SalePaymentError(
      "This sale has been voided and cannot accept payments.",
      409,
      SALE_PAYMENT_ERROR_CODES.SALE_VOIDED,
    );
  }

  const remaining = calculateRemainingBalance(sale.totalAmount, sale.amountPaid);
  if (remaining <= 0) {
    throw new SalePaymentError(
      "This sale is already paid in full.",
      409,
      SALE_PAYMENT_ERROR_CODES.SALE_ALREADY_PAID,
    );
  }

  return remaining;
}

export async function recordSubsequentPayment(options: {
  saleId: string;
  input: SubsequentPaymentInput;
  actorUserId: string;
  store: SubsequentPaymentStore;
  now?: Date;
}): Promise<SalePaymentRecord> {
  const sale = await options.store.findSaleForUpdate(options.saleId);
  if (!sale) {
    throw new SalePaymentError(
      "Sale not found.",
      404,
      SALE_PAYMENT_ERROR_CODES.SALE_NOT_FOUND,
    );
  }

  if (options.input.idempotencyKey) {
    const existing = await options.store.findPaymentByIdempotencyKey(
      options.input.idempotencyKey,
    );
    if (existing) {
      if (existing.saleId && existing.saleId !== sale.id) {
        throw new SalePaymentError(
          "This payment could not be recorded because another payment was processed at the same time.",
          409,
          SALE_PAYMENT_ERROR_CODES.PAYMENT_CONFLICT,
        );
      }
      return existing;
    }
  }

  const remaining = assertSaleAcceptsInstallment(sale);
  const settled = settleInstallmentPayment(
    remaining,
    options.input.paymentMethod,
    options.input.amount,
  );
  const paidAt = options.now ?? new Date();
  const sequence = sale.paymentCount + 1;
  const nextAmountPaid = roundMoney(sale.amountPaid + settled.amountApplied);

  try {
    const payment = await options.store.createPayment({
      saleId: sale.id,
      paymentNumber: buildPaymentNumber(sale.invoiceNumber, sequence),
      sequence,
      paymentMethod: options.input.paymentMethod,
      amountApplied: settled.amountApplied,
      amountTendered: settled.amountTendered,
      changeDue: settled.changeDue,
      paidAt,
      recordedByUserId: options.actorUserId,
      idempotencyKey: options.input.idempotencyKey,
    });

    const applied = await options.store.applyPaymentToSale({
      saleId: sale.id,
      nextAmountPaid,
      changeDue: settled.changeDue,
      expectedAmountPaid: sale.amountPaid,
    });
    if (!applied) {
      throw new SalePaymentError(
        "This payment could not be recorded because another payment was processed at the same time.",
        409,
        SALE_PAYMENT_ERROR_CODES.PAYMENT_CONFLICT,
      );
    }

    return payment;
  } catch (error) {
    if (error instanceof SalePaymentError || error instanceof SaleCheckoutError) {
      throw error;
    }
    if (isPrismaUniqueConstraintError(error) && options.input.idempotencyKey) {
      const existing = await options.store.findPaymentByIdempotencyKey(
        options.input.idempotencyKey,
      );
      if (existing) return existing;
    }
    if (isPrismaUniqueConstraintError(error)) {
      throw new SalePaymentError(
        "This payment could not be recorded because another payment was processed at the same time.",
        409,
        SALE_PAYMENT_ERROR_CODES.PAYMENT_CONFLICT,
      );
    }
    throw error;
  }
}

export function salePaymentErrorResponse(error: unknown) {
  if (error instanceof SalePaymentError || error instanceof SaleCheckoutError) {
    return {
      status: error.status,
      body: { error: error.message, code: error.code },
    };
  }
  return null;
}
