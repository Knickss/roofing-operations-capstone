import { describe, expect, it, vi } from "vitest";
import type { SalePaymentRecord } from "./payment";
import {
  assertSaleAcceptsInstallment,
  parseSubsequentPaymentRequest,
  recordSubsequentPayment,
  SalePaymentError,
  settleInstallmentPayment,
  type PayableSale,
  type SubsequentPaymentStore,
} from "./payments";
import {
  isOutstandingQuotationSale,
  parseOutstandingSalesQuery,
  serializeOutstandingQuotationSale,
  summarizeQuotationPaymentSales,
} from "./outstanding";

const partialSale: PayableSale = {
  id: "sale-1",
  invoiceNumber: "INV-20260917-1234",
  quotationId: "quote-1",
  status: "COMPLETED",
  totalAmount: 100_000,
  amountPaid: 25_000,
  paymentCount: 1,
};

function paymentRecord(
  overrides: Partial<SalePaymentRecord> = {},
): SalePaymentRecord {
  return {
    id: "pay-2",
    saleId: "sale-1",
    paymentNumber: "PAY-INV-20260917-1234-02",
    sequence: 2,
    paymentMethod: "GCASH",
    amountApplied: 10_000,
    amountTendered: 10_000,
    changeDue: 0,
    paidAt: new Date("2026-09-18T08:18:00.000Z"),
    recordedBy: { userId: "user-1", displayName: "Alex" },
    ...overrides,
  };
}

function createStore(
  overrides: Partial<SubsequentPaymentStore> = {},
): SubsequentPaymentStore {
  return {
    findSaleForUpdate: vi.fn(async () => partialSale),
    findPaymentByIdempotencyKey: vi.fn(async () => null),
    createPayment: vi.fn(async (input) =>
      paymentRecord({
        paymentNumber: input.paymentNumber,
        sequence: input.sequence,
        paymentMethod: input.paymentMethod,
        amountApplied: input.amountApplied,
        amountTendered: input.amountTendered,
        changeDue: input.changeDue,
        paidAt: input.paidAt,
      }),
    ),
    applyPaymentToSale: vi.fn(async () => true),
    ...overrides,
  };
}

describe("parseSubsequentPaymentRequest", () => {
  it("parses a positive amount, method, and optional idempotency key", () => {
    expect(
      parseSubsequentPaymentRequest({
        paymentMethod: "CASH",
        amount: 15000.555,
        idempotencyKey: "  pay-1  ",
      }),
    ).toEqual({
      paymentMethod: "CASH",
      amount: 15000.555,
      idempotencyKey: "pay-1",
    });
  });

  it("rejects missing, non-positive, and unknown methods", () => {
    expect(() => parseSubsequentPaymentRequest({})).toThrow(SalePaymentError);
    expect(() =>
      parseSubsequentPaymentRequest({
        paymentMethod: "CASH",
        amount: 0,
      }),
    ).toThrow(SalePaymentError);

    try {
      parseSubsequentPaymentRequest({
        paymentMethod: "CASH",
      });
      throw new Error("expected parseSubsequentPaymentRequest to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "INVALID_PAYMENT" });
    }

    try {
      parseSubsequentPaymentRequest({
        paymentMethod: "CRYPTO",
        amount: 10,
      });
      throw new Error("expected parseSubsequentPaymentRequest to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "INVALID_PAYMENT" });
    }
  });
});

describe("settleInstallmentPayment", () => {
  it("lets cash over-tender produce change without exceeding the remaining balance", () => {
    expect(settleInstallmentPayment(75_000, "CASH", 80_000)).toEqual({
      amountTendered: 80_000,
      amountApplied: 75_000,
      changeDue: 5_000,
    });
  });

  it("rejects non-cash amounts above the remaining balance", () => {
    try {
      settleInstallmentPayment(75_000, "GCASH", 75_000.01);
      throw new Error("expected settleInstallmentPayment to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE" });
    }
  });
});

describe("assertSaleAcceptsInstallment", () => {
  it("rejects voided and fully paid sales while accepting direct balances", () => {
    try {
      assertSaleAcceptsInstallment({ ...partialSale, status: "VOIDED" });
      throw new Error("expected assertSaleAcceptsInstallment to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "SALE_VOIDED" });
    }

    expect(assertSaleAcceptsInstallment({ ...partialSale, quotationId: null })).toBe(75_000);

    try {
      assertSaleAcceptsInstallment({ ...partialSale, amountPaid: 100_000 });
      throw new Error("expected assertSaleAcceptsInstallment to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "SALE_ALREADY_PAID" });
    }

    expect(assertSaleAcceptsInstallment(partialSale)).toBe(75_000);
  });
});

describe("recordSubsequentPayment", () => {
  const now = new Date("2026-09-18T08:18:00.000Z");

  it("appends an immutable installment and updates the cumulative applied amount", async () => {
    const store = createStore();

    await expect(
      recordSubsequentPayment({
        saleId: "sale-1",
        actorUserId: "user-1",
        now,
        input: {
          paymentMethod: "BANK_TRANSFER",
          amount: 10_000,
          idempotencyKey: "key-1",
        },
        store,
      }),
    ).resolves.toMatchObject({
      sequence: 2,
      paymentMethod: "BANK_TRANSFER",
      amountApplied: 10_000,
    });

    expect(store.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        saleId: "sale-1",
        sequence: 2,
        paymentNumber: "PAY-INV-20260917-1234-02",
        amountApplied: 10_000,
        idempotencyKey: "key-1",
      }),
    );
    expect(store.applyPaymentToSale).toHaveBeenCalledWith({
      saleId: "sale-1",
      nextAmountPaid: 35_000,
      changeDue: 0,
      expectedAmountPaid: 25_000,
    });
  });

  it("replays a repeated idempotency key instead of recording a second payment", async () => {
    const existing = paymentRecord({ id: "pay-existing" });
    const store = createStore({
      findPaymentByIdempotencyKey: vi.fn(async () => existing),
    });

    await expect(
      recordSubsequentPayment({
        saleId: "sale-1",
        actorUserId: "user-1",
        input: {
          paymentMethod: "GCASH",
          amount: 10_000,
          idempotencyKey: "key-1",
        },
        store,
      }),
    ).resolves.toEqual(existing);

    expect(store.createPayment).not.toHaveBeenCalled();
    expect(store.applyPaymentToSale).not.toHaveBeenCalled();
  });

  it("treats a concurrent final payment as a conflict", async () => {
    const store = createStore({
      applyPaymentToSale: vi.fn(async () => false),
    });

    await expect(
      recordSubsequentPayment({
        saleId: "sale-1",
        actorUserId: "user-1",
        input: {
          paymentMethod: "GCASH",
          amount: 75_000,
          idempotencyKey: null,
        },
        store,
      }),
    ).rejects.toMatchObject({
      code: "PAYMENT_CONFLICT",
      status: 409,
    });
  });

  it("replays when a unique idempotency constraint is hit", async () => {
    const existing = paymentRecord({ id: "pay-existing" });
    const store = createStore({
      createPayment: vi.fn(async () => {
        throw { code: "P2002" };
      }),
      findPaymentByIdempotencyKey: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existing),
    });

    await expect(
      recordSubsequentPayment({
        saleId: "sale-1",
        actorUserId: "user-1",
        input: {
          paymentMethod: "GCASH",
          amount: 10_000,
          idempotencyKey: "key-1",
        },
        store,
      }),
    ).resolves.toEqual(existing);
    expect(store.applyPaymentToSale).not.toHaveBeenCalled();
  });

  it("does not create a payment for a voided sale", async () => {
    const store = createStore({
      findSaleForUpdate: vi.fn(async () => ({
        ...partialSale,
        status: "VOIDED" as const,
      })),
    });

    await expect(
      recordSubsequentPayment({
        saleId: "sale-1",
        actorUserId: "user-1",
        input: {
          paymentMethod: "CASH",
          amount: 10_000,
          idempotencyKey: null,
        },
        store,
      }),
    ).rejects.toMatchObject({ code: "SALE_VOIDED" });
    expect(store.createPayment).not.toHaveBeenCalled();
  });
});

describe("outstanding quotation sales", () => {
  it("parses search and keeps direct and quotation sales with a remaining balance", () => {
    expect(parseOutstandingSalesQuery(new URLSearchParams("q=Acme"))).toEqual({
      q: "Acme",
    });

    expect(
      isOutstandingQuotationSale({
        status: "COMPLETED",
        quotationId: "quote-1",
        totalAmount: 100_000,
        amountPaid: 25_000,
      }),
    ).toBe(true);
    expect(
      isOutstandingQuotationSale({
        status: "COMPLETED",
        quotationId: "quote-1",
        totalAmount: 100_000,
        amountPaid: 100_000,
      }),
    ).toBe(false);
    expect(
      isOutstandingQuotationSale({
        status: "VOIDED",
        quotationId: "quote-1",
        totalAmount: 100_000,
        amountPaid: 25_000,
      }),
    ).toBe(false);
    expect(
      isOutstandingQuotationSale({
        status: "COMPLETED",
        quotationId: null,
        totalAmount: 500,
        amountPaid: 200,
      }),
    ).toBe(true);
  });

  it("summarizes collected vs remaining on open invoices only", () => {
    expect(
      summarizeQuotationPaymentSales([
        { totalAmount: 100_000, amountPaid: 100_000 },
        { totalAmount: 136_152.53, amountPaid: 34_175 },
        { totalAmount: 80_000, amountPaid: 20_000 },
      ]),
    ).toEqual({
      collected: 54_175,
      outstanding: 161_977.53,
    });
    expect(summarizeQuotationPaymentSales([])).toEqual({
      collected: 0,
      outstanding: 0,
    });
  });

  it("serializes due date and overdue collection state", () => {
    const dueAt = new Date("2026-10-17T08:18:00.000Z");
    expect(
      serializeOutstandingQuotationSale(
        {
          id: "sale-1",
          invoiceNumber: "INV-20260917-1234",
          createdAt: new Date("2026-09-17T08:18:00.000Z"),
          customerName: "Acme",
          totalAmount: 100_000,
          amountPaid: 25_000,
          paymentDueAt: dueAt,
          quotationId: "quote-1",
          quotation: { id: "quote-1", clientName: "Acme" },
          status: "COMPLETED",
          fulfillment: "PICKUP",
          deliveryFee: 0,
        },
        new Date(dueAt.getTime() + 1),
      ),
    ).toMatchObject({
      remainingBalance: 75_000,
      collectionState: "OVERDUE",
      paymentDueAt: dueAt.toISOString(),
    });
  });
});
