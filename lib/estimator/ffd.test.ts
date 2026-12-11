import { describe, expect, it } from "vitest";
import {
  assertFfdInvariants,
  checkFfdInvariants,
  firstFitDecreasing,
} from "./ffd";
import { estimatorCut } from "./test-fixtures";
import { EstimatorValidationError, type StockPiece } from "./types";

describe("firstFitDecreasing", () => {
  it("returns no pieces for an empty cut list", () => {
    expect(firstFitDecreasing([], 2440, 500)).toEqual([]);
  });

  it("packs an exact-stock cut into one piece", () => {
    const pieces = firstFitDecreasing(
      [estimatorCut("exact", 2440, 0)],
      2440,
      500,
    );

    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({
      usedLengthMm: 2440,
      remainingLengthMm: 0,
      remainingClassification: "SCRAP",
    });
  });

  it("shares cuts that exactly fill one stock piece", () => {
    const pieces = firstFitDecreasing(
      [
        estimatorCut("a", 1400, 0),
        estimatorCut("b", 1040, 1),
      ],
      2440,
      500,
    );

    expect(pieces).toHaveLength(1);
    expect(pieces[0].cuts.map((cut) => cut.id)).toEqual(["a", "b"]);
    expect(pieces[0].remainingLengthMm).toBe(0);
  });

  it("opens a new bin when no existing bin fits", () => {
    const pieces = firstFitDecreasing(
      [
        estimatorCut("a", 1600, 0),
        estimatorCut("b", 1000, 1),
      ],
      2440,
      500,
    );

    expect(pieces).toHaveLength(2);
  });

  it("sorts descending with stable original-order and segment ties", () => {
    const pieces = firstFitDecreasing(
      [
        estimatorCut("short", 400, 3),
        estimatorCut("later-segment", 1000, 1, 1),
        estimatorCut("later-order", 1000, 2, 0),
        estimatorCut("earlier-segment", 1000, 1, 0),
      ],
      4000,
      500,
    );

    expect(pieces[0].cuts.map((cut) => cut.id)).toEqual([
      "earlier-segment",
      "later-segment",
      "later-order",
      "short",
    ]);
  });

  it("places two compatible 750 mm cuts in the same piece", () => {
    const pieces = firstFitDecreasing(
      [
        estimatorCut("first", 750, 0),
        estimatorCut("second", 750, 1),
      ],
      2440,
      500,
    );

    expect(pieces).toHaveLength(1);
    expect(pieces[0].remainingLengthMm).toBe(940);
  });

  it("classifies offcuts at the reusable threshold boundary", () => {
    const pieces = firstFitDecreasing(
      [
        estimatorCut("reusable", 1940, 0),
        estimatorCut("scrap", 1941, 1),
      ],
      2440,
      500,
    );

    const byCutId = new Map(
      pieces.map((piece) => [piece.cuts[0].id, piece]),
    );
    expect(byCutId.get("reusable")?.remainingLengthMm).toBe(500);
    expect(byCutId.get("reusable")?.remainingClassification).toBe("REUSABLE");
    expect(byCutId.get("scrap")?.remainingLengthMm).toBe(499);
    expect(byCutId.get("scrap")?.remainingClassification).toBe("SCRAP");
  });

  it("satisfies placement and capacity invariants", () => {
    const cuts = [
      estimatorCut("a", 1750, 0),
      estimatorCut("b", 750, 1),
      estimatorCut("c", 690, 2),
    ];
    const pieces = firstFitDecreasing(cuts, 2440, 500);

    expect(checkFfdInvariants(cuts, pieces, 2440, 500)).toEqual([]);
    expect(() => assertFfdInvariants(cuts, pieces, 2440, 500)).not.toThrow();
  });

  it("reports tampered placements instead of silently accepting them", () => {
    const cut = estimatorCut("a", 1000, 0);
    const tampered: StockPiece[] = [
      {
        index: 1,
        cuts: [cut, cut],
        usedLengthMm: 2000,
        remainingLengthMm: 440,
        remainingClassification: "SCRAP",
      },
    ];

    const issues = checkFfdInvariants([cut], tampered, 2440, 500);
    expect(issues.some((issue) => issue.code === "CUT_PLACEMENT_COUNT")).toBe(
      true,
    );
    expect(() =>
      assertFfdInvariants([cut], tampered, 2440, 500),
    ).toThrow(EstimatorValidationError);
  });

  it("rejects oversized and non-integer cuts", () => {
    expect(() =>
      firstFitDecreasing([estimatorCut("large", 2441, 0)], 2440, 500),
    ).toThrow(EstimatorValidationError);
    expect(() =>
      firstFitDecreasing([estimatorCut("decimal", 100.5, 0)], 2440, 500),
    ).toThrow(EstimatorValidationError);
  });
});
