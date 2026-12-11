import { describe, expect, it } from "vitest";
import {
  describeRunAssembly,
  formatCutListPattern,
  formatGutterCount,
  formatStockCutLabel,
  summarizeCutListByRun,
} from "./cutting-plan-copy";
import type { Cut } from "./types";

function cut(overrides: Partial<Cut> & Pick<Cut, "id" | "lengthMm">): Cut {
  return {
    sourceRunId: "run-1",
    sourceRunLabel: "Required run 1",
    sourceRunOrder: 0,
    copyIndex: 0,
    originalOrder: 0,
    segmentIndex: 0,
    ...overrides,
  };
}

describe("describeRunAssembly", () => {
  it("explains a run that fits on one stock piece", () => {
    expect(
      describeRunAssembly({
        lengthMm: 2000,
        quantity: 1,
        segmentCount: 1,
        stockLengthMm: 2440,
        overlapMm: 190,
      }),
    ).toBe("This 2 m run fits on one 2.44 m stock piece.");
  });

  it("explains a joined run that is longer than stock", () => {
    expect(
      describeRunAssembly({
        lengthMm: 4000,
        quantity: 4,
        segmentCount: 2,
        stockLengthMm: 2440,
        overlapMm: 190,
      }),
    ).toBe(
      "Each 4 m run requires 2 segments because stock length is 2.44 m, including 190 mm overlap at each joint.",
    );
  });
});

describe("summarizeCutListByRun", () => {
  it("groups identical copies into one cut pattern", () => {
    const cuts: Cut[] = [0, 1, 2, 3].flatMap((copyIndex) => [
      cut({
        id: `${copyIndex}-0`,
        copyIndex,
        originalOrder: copyIndex,
        segmentIndex: 0,
        lengthMm: 2440,
      }),
      cut({
        id: `${copyIndex}-1`,
        copyIndex,
        originalOrder: copyIndex,
        segmentIndex: 1,
        lengthMm: 1750,
      }),
    ]);

    expect(summarizeCutListByRun(cuts)).toEqual([
      {
        sourceRunId: "run-1",
        label: "Required run 1",
        copyCount: 4,
        segmentLengthsMm: [2440, 1750],
      },
    ]);
    expect(formatCutListPattern([2440, 1750])).toBe("2.44 m + 1.75 m");
  });
});

describe("gutter wording", () => {
  it("describes quantity as gutters", () => {
    expect(formatGutterCount(1)).toBe("1 gutter");
    expect(formatGutterCount(4)).toBe("4 gutters");
  });
});

describe("formatStockCutLabel", () => {
  it("puts cut length first, then the run it belongs to", () => {
    expect(
      formatStockCutLabel({
        sourceRunLabel: "Run 1",
        copyIndex: 0,
        copyCount: 1,
        lengthMm: 2440,
      }),
    ).toBe("2.44 m for Run 1");
  });

  it("identifies which copy when a run has quantity greater than one", () => {
    expect(
      formatStockCutLabel({
        sourceRunLabel: "Run 1",
        copyIndex: 1,
        copyCount: 4,
        lengthMm: 1750,
      }),
    ).toBe("1.75 m for Run 1 (2 of 4)");
  });
});
