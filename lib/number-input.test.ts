import { describe, expect, it } from "vitest";
import { stepNumberInput } from "./number-input";

const length = { increment: 0.01, min: 0.001 };

describe("numeric input arrows", () => {
  it("leaves blank positive measurements blank on down and starts at a hundredth on up", () => {
    expect(stepNumberInput("", -1, length)).toBeNull();
    expect(stepNumberInput("", 1, length)).toBe("0.01");
    expect(stepNumberInput("0.01", -1, length)).toBeNull();
    expect(stepNumberInput("0.001", -1, length)).toBeNull();
  });

  it("preserves manually entered precision when increasing and decreasing", () => {
    expect(stepNumberInput("9.255", 1, length)).toBe("9.265");
    expect(stepNumberInput("9.265", -1, length)).toBe("9.255");
    expect(stepNumberInput("0.005", -1, length)).toBeNull();
    expect(stepNumberInput("0.005", 1, length)).toBe("0.015");
    expect(stepNumberInput("0.0003048", 1, { increment: 0.01, min: 0 })).toBe("0.0103048");
  });

  it("keeps zero, positive counts, money, and upper bounds within their allowed range", () => {
    expect(stepNumberInput("0", -1, { increment: 1, min: 0 })).toBeNull();
    expect(stepNumberInput("1", -1, { increment: 1, min: 1 })).toBeNull();
    expect(stepNumberInput("1", -1, { increment: 1, min: 0 })).toBe("0");
    expect(stepNumberInput("0.01", -1, { increment: 0.01, min: 0 })).toBe("0");
    expect(stepNumberInput("100", 1, { increment: 0.01, min: 0.01, max: 100 })).toBeNull();
    expect(stepNumberInput("88.9", 1, { increment: 0.1, min: 0, max: 88.999 })).toBeNull();
    expect(stepNumberInput("", 1, { increment: 1, min: 5, max: 10 })).toBe("5");
  });

  it("does not accumulate floating-point tails across repeated arrows", () => {
    let value = "0";
    for (let index = 0; index < 100; index++) {
      value = stepNumberInput(value, 1, { increment: 0.01, min: 0 })!;
    }
    expect(value).toBe("1");
    expect(stepNumberInput("1e-3", 1, length)).toBe("0.011");
  });

  it("ignores nonfinite values and unsafe arithmetic", () => {
    expect(stepNumberInput("Infinity", 1, length)).toBeNull();
    expect(stepNumberInput("NaN", 1, length)).toBeNull();
    expect(stepNumberInput(String(Number.MAX_SAFE_INTEGER), 1, { increment: 1, min: 0 })).toBeNull();
  });
});
