import {
  EstimatorValidationError,
  type Cut,
  type EstimatorValidationIssue,
  type StockPiece,
} from "./types";

interface MutableStockPiece {
  index: number;
  cuts: Cut[];
  usedLengthMm: number;
  remainingLengthMm: number;
}

function validateFfdConfiguration(
  cuts: readonly Cut[],
  stockLengthMm: number,
  minimumReusableOffcutMm: number,
): void {
  const issues: EstimatorValidationIssue[] = [];

  if (!Number.isSafeInteger(stockLengthMm) || stockLengthMm <= 0) {
    issues.push({
      code: "INVALID_STOCK_LENGTH",
      field: "stockLengthMm",
      message: "Stock length must be a positive integer number of millimeters.",
    });
  }
  if (
    !Number.isSafeInteger(minimumReusableOffcutMm) ||
    minimumReusableOffcutMm < 0
  ) {
    issues.push({
      code: "INVALID_OFFCUT_THRESHOLD",
      field: "minimumReusableOffcutMm",
      message:
        "Minimum reusable offcut must be a nonnegative integer number of millimeters.",
    });
  }

  cuts.forEach((cut) => {
    if (
      !Number.isSafeInteger(cut.lengthMm) ||
      cut.lengthMm <= 0 ||
      cut.lengthMm > stockLengthMm
    ) {
      issues.push({
        code: "INVALID_CUT_LENGTH",
        field: "lengthMm",
        runId: cut.sourceRunId,
        message: `Cut "${cut.id}" must be a positive integer no longer than the stock length.`,
      });
    }
  });

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

export function checkFfdInvariants(
  requiredCuts: readonly Cut[],
  stockPieces: readonly StockPiece[],
  stockLengthMm: number,
  minimumReusableOffcutMm: number,
): readonly EstimatorValidationIssue[] {
  const issues: EstimatorValidationIssue[] = [];
  const expectedCuts = new Map<string, Cut>();
  const placementCounts = new Map<string, number>();

  if (!Number.isSafeInteger(stockLengthMm) || stockLengthMm <= 0) {
    issues.push({
      code: "INVALID_STOCK_LENGTH",
      field: "stockLengthMm",
      message: "Invariant checking requires a positive integer stock length.",
    });
  }
  if (
    !Number.isSafeInteger(minimumReusableOffcutMm) ||
    minimumReusableOffcutMm < 0
  ) {
    issues.push({
      code: "INVALID_OFFCUT_THRESHOLD",
      field: "minimumReusableOffcutMm",
      message:
        "Invariant checking requires a nonnegative integer offcut threshold.",
    });
  }

  requiredCuts.forEach((cut) => {
    if (
      !Number.isSafeInteger(cut.lengthMm) ||
      cut.lengthMm <= 0 ||
      cut.lengthMm > stockLengthMm
    ) {
      issues.push({
        code: "INVALID_REQUIRED_CUT",
        runId: cut.sourceRunId,
        message: `Required cut "${cut.id}" is invalid for this stock length.`,
      });
    }
    if (expectedCuts.has(cut.id)) {
      issues.push({
        code: "DUPLICATE_CUT_ID",
        runId: cut.sourceRunId,
        message: `Required cut ID "${cut.id}" is not unique.`,
      });
    }
    expectedCuts.set(cut.id, cut);
  });

  stockPieces.forEach((piece, pieceOffset) => {
    const usedLengthMm = piece.cuts.reduce(
      (total, cut) => total + cut.lengthMm,
      0,
    );

    if (piece.index !== pieceOffset + 1) {
      issues.push({
        code: "INVALID_PIECE_INDEX",
        message: `Stock piece ${piece.index} is not in creation order.`,
      });
    }
    if (
      usedLengthMm > stockLengthMm ||
      piece.usedLengthMm !== usedLengthMm ||
      piece.remainingLengthMm !== stockLengthMm - usedLengthMm
    ) {
      issues.push({
        code: "STOCK_OVERFLOW_OR_TOTAL_MISMATCH",
        message: `Stock piece ${piece.index} has inconsistent or overflowing lengths.`,
      });
    }

    const expectedClassification =
      piece.remainingLengthMm >= minimumReusableOffcutMm
        ? "REUSABLE"
        : "SCRAP";
    if (piece.remainingClassification !== expectedClassification) {
      issues.push({
        code: "INVALID_REMAINDER_CLASSIFICATION",
        message: `Stock piece ${piece.index} has an incorrect remainder classification.`,
      });
    }

    piece.cuts.forEach((cut) => {
      placementCounts.set(cut.id, (placementCounts.get(cut.id) ?? 0) + 1);
      const expected = expectedCuts.get(cut.id);
      if (!expected) {
        issues.push({
          code: "UNKNOWN_CUT_PLACEMENT",
          runId: cut.sourceRunId,
          message: `Unknown cut "${cut.id}" was placed.`,
        });
      } else if (expected.lengthMm !== cut.lengthMm) {
        issues.push({
          code: "CUT_LENGTH_MISMATCH",
          runId: cut.sourceRunId,
          message: `Placed cut "${cut.id}" does not match its required length.`,
        });
      }
    });
  });

  requiredCuts.forEach((cut) => {
    const count = placementCounts.get(cut.id) ?? 0;
    if (count !== 1) {
      issues.push({
        code: "CUT_PLACEMENT_COUNT",
        runId: cut.sourceRunId,
        message: `Cut "${cut.id}" must be placed exactly once; found ${count} placements.`,
      });
    }
  });

  return Object.freeze(issues);
}

export function assertFfdInvariants(
  requiredCuts: readonly Cut[],
  stockPieces: readonly StockPiece[],
  stockLengthMm: number,
  minimumReusableOffcutMm: number,
): void {
  const issues = checkFfdInvariants(
    requiredCuts,
    stockPieces,
    stockLengthMm,
    minimumReusableOffcutMm,
  );
  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

export function firstFitDecreasing(
  cuts: readonly Cut[],
  stockLengthMm: number,
  minimumReusableOffcutMm: number,
): readonly StockPiece[] {
  validateFfdConfiguration(cuts, stockLengthMm, minimumReusableOffcutMm);

  const sortedCuts = cuts
    .map((cut, inputOrder) => ({ cut, inputOrder }))
    .sort(
      (left, right) =>
        right.cut.lengthMm - left.cut.lengthMm ||
        left.cut.originalOrder - right.cut.originalOrder ||
        left.cut.segmentIndex - right.cut.segmentIndex ||
        left.inputOrder - right.inputOrder,
    )
    .map(({ cut }) => cut);
  const mutablePieces: MutableStockPiece[] = [];

  sortedCuts.forEach((cut) => {
    let destination = mutablePieces.find(
      (piece) => piece.remainingLengthMm >= cut.lengthMm,
    );

    if (!destination) {
      destination = {
        index: mutablePieces.length + 1,
        cuts: [],
        usedLengthMm: 0,
        remainingLengthMm: stockLengthMm,
      };
      mutablePieces.push(destination);
    }

    destination.cuts.push(cut);
    destination.usedLengthMm += cut.lengthMm;
    destination.remainingLengthMm -= cut.lengthMm;
  });

  const result = Object.freeze(
    mutablePieces.map((piece) =>
      Object.freeze({
        index: piece.index,
        cuts: Object.freeze([...piece.cuts]),
        usedLengthMm: piece.usedLengthMm,
        remainingLengthMm: piece.remainingLengthMm,
        remainingClassification:
          piece.remainingLengthMm >= minimumReusableOffcutMm
            ? ("REUSABLE" as const)
            : ("SCRAP" as const),
      }),
    ),
  );

  assertFfdInvariants(
    cuts,
    result,
    stockLengthMm,
    minimumReusableOffcutMm,
  );
  return result;
}
