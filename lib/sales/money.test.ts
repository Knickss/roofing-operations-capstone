import { describe, expect, it } from "vitest";
import { isStoredMoneyAmount, roundMoney } from "./money";

describe("isStoredMoneyAmount", () => {
  it.each([0, 0.01, 60.18, 100_000])("accepts nonnegative cent amounts: %s", (value) => {
    expect(isStoredMoneyAmount(value)).toBe(true);
  });
  it.each([undefined, null, "60.18", -1, NaN, Infinity, 60.181, Number.MAX_SAFE_INTEGER])("rejects malformed, fractional-cent, or unsafe amounts: %s", (value) => {
    expect(isStoredMoneyAmount(value)).toBe(false);
  });
});

describe("roundMoney", () => {
  it.each([
    [1.005, 1.01],
    [25.005, 25.01],
    [12.125 * 0.3048 * 350, 1293.5],
    [3.375 * 0.3048 * 350, 360.05],
    [10 * 4.35 * 399.99, 17399.57],
    [25.004, 25],
    [1293.49499999, 1293.49],
    [1293.49500001, 1293.5],
    [17399.56499999, 17399.56],
    [17399.56500001, 17399.57],
    [100000.001, 100000],
    [90071992547409.88, 90071992547409.88],
    [-1.005, -1],
    [-1.006, -1.01],
    [0, 0],
  ])("rounds %s to %s without rounding materially below-half values up", (value, expected) => {
    expect(roundMoney(value)).toBe(expected);
    expect(roundMoney(roundMoney(value))).toBe(expected);
  });

  it("preserves non-finite values for callers to validate", () => {
    expect(roundMoney(Number.NaN)).toBeNaN();
    expect(roundMoney(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(roundMoney(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY);
  });
});
