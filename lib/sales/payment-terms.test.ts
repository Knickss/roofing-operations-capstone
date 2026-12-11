import { describe, expect, it } from "vitest";
import { roundMoney } from "./money";
import {
  buildPaymentNumber,
  formatCollectionState,
  formatRelativePaymentDue,
  serializeSalePayment,
  toSaleCollectionSummary,
} from "./payment";
import {
  calculateAppliedAmount,
  calculateRemainingBalance,
  deriveCollectionState,
} from "./payment-status";
import {
  calculateMinimumInitialPayment,
  calculatePaymentDueAt,
  meetsMinimumInitialPayment,
  PAYMENT_DUE_DAYS,
} from "./payment-terms";

describe("roundMoney", () => {
  it("rounds to two decimal places using the shared money convention", () => {
    expect(roundMoney(25.004)).toBe(25);
    expect(roundMoney(25.005)).toBe(25.01);
    expect(roundMoney(100000.001)).toBe(100000);
  });
});

describe("calculateMinimumInitialPayment", () => {
  it("requires 25% of a ₱100,000 invoice", () => {
    expect(calculateMinimumInitialPayment(100_000)).toBe(25_000);
    expect(meetsMinimumInitialPayment(24_999.99, 100_000)).toBe(false);
    expect(meetsMinimumInitialPayment(25_000, 100_000)).toBe(true);
  });

  it("rounds 25% of the invoice total to the nearest cent", () => {
    expect(calculateMinimumInitialPayment(100.01)).toBe(25);
    expect(calculateMinimumInitialPayment(100.03)).toBe(25.01);
    expect(calculateMinimumInitialPayment(33.33)).toBe(8.33);
  });

  it("includes a delivery fee already present in the invoice total", () => {
    expect(calculateMinimumInitialPayment(10_000 + 500)).toBe(2_625);
  });
});

describe("calculatePaymentDueAt", () => {
  it("is exactly 30 days after the first payment instant", () => {
    const paidAt = new Date("2026-09-17T08:18:00.000Z");
    const dueAt = calculatePaymentDueAt(paidAt);

    expect(dueAt.toISOString()).toBe("2026-10-17T08:18:00.000Z");
    expect(dueAt.getTime() - paidAt.getTime()).toBe(
      PAYMENT_DUE_DAYS * 24 * 60 * 60 * 1000,
    );
  });
});

describe("calculateAppliedAmount", () => {
  it("caps the applied amount at the invoice total and never goes negative", () => {
    expect(
      calculateAppliedAmount({
        totalAmount: 800,
        amountTendered: 1000,
        changeDue: 200,
      }),
    ).toBe(800);
    expect(
      calculateAppliedAmount({
        totalAmount: 500,
        amountTendered: 500,
        changeDue: 0,
      }),
    ).toBe(500);
    expect(
      calculateAppliedAmount({
        totalAmount: 400,
        amountTendered: 1000,
        changeDue: 0,
      }),
    ).toBe(400);
    expect(
      calculateAppliedAmount({
        totalAmount: 400,
        amountTendered: 0,
        changeDue: 50,
      }),
    ).toBe(0);
  });
});

describe("calculateRemainingBalance", () => {
  it("returns the unpaid remainder and never goes negative", () => {
    expect(calculateRemainingBalance(100_000, 25_000)).toBe(75_000);
    expect(calculateRemainingBalance(100.03, 25.01)).toBe(75.02);
    expect(calculateRemainingBalance(500, 500)).toBe(0);
    expect(calculateRemainingBalance(500, 500.004)).toBe(0);
    expect(calculateRemainingBalance(800, 1000)).toBe(0);
  });
});

describe("deriveCollectionState", () => {
  const dueAt = new Date("2026-10-17T08:18:00.000Z");

  it("returns PAID when cumulative applied amount covers the invoice", () => {
    expect(
      deriveCollectionState({
        saleStatus: "COMPLETED",
        totalAmount: 100_000,
        amountPaid: 100_000,
        paymentDueAt: dueAt,
        now: new Date("2026-11-01T00:00:00.000Z"),
      }),
    ).toBe("PAID");
  });

  it("returns PARTIALLY_PAID while a balance remains on or before the due instant", () => {
    expect(
      deriveCollectionState({
        saleStatus: "COMPLETED",
        totalAmount: 100_000,
        amountPaid: 25_000,
        paymentDueAt: dueAt,
        now: dueAt,
      }),
    ).toBe("PARTIALLY_PAID");
  });

  it("returns OVERDUE only after the due instant", () => {
    expect(
      deriveCollectionState({
        saleStatus: "COMPLETED",
        totalAmount: 100_000,
        amountPaid: 25_000,
        paymentDueAt: dueAt,
        now: new Date(dueAt.getTime() + 1),
      }),
    ).toBe("OVERDUE");
  });

  it("does not treat a remaining balance as overdue without a due date", () => {
    expect(
      deriveCollectionState({
        saleStatus: "COMPLETED",
        totalAmount: 500,
        amountPaid: 200,
        paymentDueAt: null,
        now: new Date("2026-12-01T00:00:00.000Z"),
      }),
    ).toBe("PARTIALLY_PAID");
  });

  it("returns VOIDED instead of an actionable collection state", () => {
    expect(
      deriveCollectionState({
        saleStatus: "VOIDED",
        totalAmount: 100_000,
        amountPaid: 25_000,
        paymentDueAt: dueAt,
        now: new Date("2026-11-01T00:00:00.000Z"),
      }),
    ).toBe("VOIDED");
  });
});

describe("payment DTOs and formatting", () => {
  it("builds a unique human-readable payment number from the invoice and sequence", () => {
    expect(buildPaymentNumber("INV-20260917-1234", 1)).toBe(
      "PAY-INV-20260917-1234-01",
    );
    expect(buildPaymentNumber("INV-20260917-1234", 12)).toBe(
      "PAY-INV-20260917-1234-12",
    );
  });

  it("serializes a payment row and collection summary for later read models", () => {
    const paidAt = new Date("2026-09-17T08:18:00.000Z");
    const dueAt = calculatePaymentDueAt(paidAt);

    expect(
      serializeSalePayment({
        id: "pay-1",
        paymentNumber: "PAY-INV-20260917-1234-01",
        sequence: 1,
        paymentMethod: "CASH",
        amountApplied: 25_000,
        amountTendered: 25_000.5,
        changeDue: 0.5,
        paidAt,
        recordedBy: { userId: "user-1", displayName: "Alex" },
      }),
    ).toEqual({
      id: "pay-1",
      paymentNumber: "PAY-INV-20260917-1234-01",
      sequence: 1,
      paymentMethod: "CASH",
      amountApplied: 25_000,
      amountTendered: 25_000.5,
      changeDue: 0.5,
      paidAt: paidAt.toISOString(),
      recordedBy: { userId: "user-1", displayName: "Alex" },
    });

    expect(
      toSaleCollectionSummary({
        saleStatus: "COMPLETED",
        totalAmount: 100_000,
        amountPaid: 25_000,
        paymentDueAt: dueAt,
        now: paidAt,
      }),
    ).toEqual({
      totalAmount: 100_000,
      amountPaid: 25_000,
      remainingBalance: 75_000,
      paymentDueAt: dueAt.toISOString(),
      collectionState: "PARTIALLY_PAID",
    });

    expect(formatCollectionState("PARTIALLY_PAID")).toBe("Partially paid");
    expect(formatCollectionState("OVERDUE")).toBe("Overdue");
    expect(formatCollectionState("PAID")).toBe("Paid");
    expect(formatCollectionState("VOIDED")).toBe("Voided");
  });
});

describe("formatRelativePaymentDue", () => {
  const today = "2026-09-25";

  it("returns No due date when the invoice has no due instant", () => {
    expect(formatRelativePaymentDue(null, "PARTIALLY_PAID", today)).toBe(
      "No due date",
    );
  });

  it("describes upcoming due dates relative to today in Manila", () => {
    expect(
      formatRelativePaymentDue(
        new Date("2026-09-25T12:00:00+08:00"),
        "PARTIALLY_PAID",
        today,
      ),
    ).toBe("Due today");
    expect(
      formatRelativePaymentDue(
        "2026-09-26T08:00:00+08:00",
        "PARTIALLY_PAID",
        today,
      ),
    ).toBe("Due tomorrow");
    expect(
      formatRelativePaymentDue(
        "2026-09-30T08:00:00+08:00",
        "PARTIALLY_PAID",
        today,
      ),
    ).toBe("Due in 5 days");
  });

  it("counts whole calendar days late", () => {
    expect(
      formatRelativePaymentDue(
        "2026-09-20T08:00:00+08:00",
        "OVERDUE",
        today,
      ),
    ).toBe("Overdue by 5 days");
    expect(
      formatRelativePaymentDue(
        "2026-09-24T08:00:00+08:00",
        "OVERDUE",
        today,
      ),
    ).toBe("Overdue by 1 day");
  });

  it("treats an overdue invoice due today as at least one day late", () => {
    expect(
      formatRelativePaymentDue(
        "2026-09-25T08:00:00+08:00",
        "OVERDUE",
        today,
      ),
    ).toBe("Overdue by 1 day");
  });
});
