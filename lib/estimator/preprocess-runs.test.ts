import { describe, expect, it } from "vitest";
import {
  deriveRunJoinPlan,
  preprocessRuns,
  summarizeProcessedRuns,
} from "./preprocess-runs";
import { EstimatorValidationError, type FixedRunInput } from "./types";

function run(
  lengthMm: number,
  quantity = 1,
  id = "run-1",
): FixedRunInput {
  return {
    id,
    label: `Run ${id}`,
    materialId: "material-1",
    lengthMm,
    quantity,
  };
}

describe("deriveRunJoinPlan", () => {
  it("uses one segment and no overlap for an under-stock run", () => {
    expect(deriveRunJoinPlan(2000, 2440, 190)).toEqual({
      segmentCount: 1,
      jointCount: 0,
      overlapAddedMm: 0,
      physicalLengthMm: 2000,
    });
  });

  it("adds one 190 mm overlap for a 4 m run", () => {
    expect(deriveRunJoinPlan(4000, 2440, 190)).toEqual({
      segmentCount: 2,
      jointCount: 1,
      overlapAddedMm: 190,
      physicalLengthMm: 4190,
    });
  });

  it("covers the exact two-piece boundary without a remainder cut", () => {
    expect(deriveRunJoinPlan(4690, 2440, 190)).toEqual({
      segmentCount: 2,
      jointCount: 1,
      overlapAddedMm: 190,
      physicalLengthMm: 4880,
    });
  });
});

describe("preprocessRuns", () => {
  it("returns one exact-stock cut without overlap", () => {
    const result = preprocessRuns([run(2440)], 2440, 190);

    expect(result.cuts).toMatchObject([
      { lengthMm: 2440, segmentIndex: 0, copyIndex: 0 },
    ]);
    expect(result.processedRuns).toMatchObject([
      {
        sourceRunId: "run-1",
        installedLengthMm: 2440,
        segmentCount: 1,
        jointCount: 0,
        overlapAddedMm: 0,
        physicalLengthMm: 2440,
      },
    ]);
  });

  it("turns a 4 m run with 190 mm overlap into [2440, 1750]", () => {
    const result = preprocessRuns([run(4000)], 2440, 190);

    expect(result.cuts.map((cut) => cut.lengthMm)).toEqual([2440, 1750]);
    expect(result.processedRuns).toMatchObject([
      {
        jointCount: 1,
        overlapAddedMm: 190,
        physicalLengthMm: 4190,
        segmentCount: 2,
      },
    ]);
  });

  it("expands quantities and preserves source, copy, order, and segment", () => {
    const result = preprocessRuns([run(3000, 2)], 2440, 190);

    expect(result.cuts.map((cut) => cut.lengthMm)).toEqual([
      2440, 750, 2440, 750,
    ]);
    expect(result.cuts.map((cut) => cut.copyIndex)).toEqual([0, 0, 1, 1]);
    expect(result.cuts.map((cut) => cut.originalOrder)).toEqual([0, 0, 1, 1]);
    expect(result.cuts.map((cut) => cut.segmentIndex)).toEqual([0, 1, 0, 1]);
    expect(result.cuts.every((cut) => cut.sourceRunId === "run-1")).toBe(true);
    expect(result.processedRuns).toMatchObject([
      {
        copyIndex: 0,
        originalOrder: 0,
        jointCount: 1,
        overlapAddedMm: 190,
        physicalLengthMm: 3190,
      },
      {
        copyIndex: 1,
        originalOrder: 1,
        jointCount: 1,
        overlapAddedMm: 190,
        physicalLengthMm: 3190,
      },
    ]);
  });

  it("handles exact integer coverage boundaries", () => {
    expect(
      preprocessRuns([run(4690)], 2440, 190).cuts.map((cut) => cut.lengthMm),
    ).toEqual([2440, 2440]);
    expect(preprocessRuns([run(4690)], 2440, 190).processedRuns).toMatchObject([
      {
        segmentCount: 2,
        jointCount: 1,
        overlapAddedMm: 190,
        physicalLengthMm: 4880,
      },
    ]);
    expect(
      preprocessRuns([run(4691)], 2440, 190).cuts.map((cut) => cut.lengthMm),
    ).toEqual([2440, 2440, 191]);
    expect(preprocessRuns([run(4691)], 2440, 190).processedRuns).toMatchObject([
      {
        segmentCount: 3,
        jointCount: 2,
        overlapAddedMm: 380,
        physicalLengthMm: 5071,
      },
    ]);
  });

  it.each([
    { runs: [run(0)], stock: 2440, overlap: 190 },
    { runs: [run(1000.5)], stock: 2440, overlap: 190 },
    { runs: [run(1000, 1.5)], stock: 2440, overlap: 190 },
    { runs: [run(1000)], stock: 0, overlap: 0 },
    { runs: [run(1000)], stock: 2440, overlap: 2440 },
    { runs: [run(1000)], stock: 2440, overlap: -1 },
  ])("rejects invalid integer cutting input %#", ({ runs, stock, overlap }) => {
    expect(() => preprocessRuns(runs, stock, overlap)).toThrow(
      EstimatorValidationError,
    );
  });
});

describe("summarizeProcessedRuns", () => {
  it("aggregates expanded copies for one source run", () => {
    const { processedRuns } = preprocessRuns([run(3000, 2)], 2440, 190);

    expect(summarizeProcessedRuns("run-1", processedRuns)).toEqual({
      copyCount: 2,
      segmentCount: 2,
      jointCount: 2,
      overlapAddedMm: 380,
      physicalLengthMm: 6380,
    });
  });

  it("returns undefined when the source run is missing", () => {
    expect(summarizeProcessedRuns("missing", [])).toBeUndefined();
    expect(summarizeProcessedRuns("missing", undefined)).toBeUndefined();
  });
});
