import { describe, expect, it } from "vitest";
import { cooldownSeconds, cooldownTime } from "./cooldown-display";

describe("cooldown countdown", () => {
  it("rounds up remaining seconds and stops at zero", () => {
    expect(cooldownSeconds(300_000, 0)).toBe(300);
    expect(cooldownSeconds(300_000, 299_001)).toBe(1);
    expect(cooldownSeconds(300_000, 300_001)).toBe(0);
  });
  it("formats minute and second boundaries", () => {
    expect(cooldownTime(300)).toBe("5:00");
    expect(cooldownTime(61)).toBe("1:01");
    expect(cooldownTime(0)).toBe("0:00");
  });
});
