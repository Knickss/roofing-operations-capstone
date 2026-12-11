import { describe, expect, it } from "vitest";
import {
  calculateAppliedAmount,
  calculateRemainingBalance,
  deriveCollectionState,
} from "./payment-status";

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
