import {
  EstimatorValidationError,
  type Cut,
  type EstimatorValidationIssue,
  type FixedRunInput,
  type ProcessedRun,
} from "./types";

function positiveIntegerIssue(
  value: number,
  field: string,
  message: string,
  runId?: string,
): EstimatorValidationIssue | undefined {
  if (!Number.isSafeInteger(value) || value <= 0) {
    return {
      code: "INVALID_POSITIVE_INTEGER",
      field,
      runId,
      message,
    };
  }
}

export interface RunJoinPlan {
  readonly segmentCount: number;
  readonly jointCount: number;
  readonly overlapAddedMm: number;
  readonly physicalLengthMm: number;
}

export interface PreprocessedRuns {
  readonly cuts: readonly Cut[];
  readonly processedRuns: readonly ProcessedRun[];
}

export function deriveRunJoinPlan(
  lengthMm: number,
  stockLengthMm: number,
  overlapMm: number,
): RunJoinPlan {
  const segmentCount =
    lengthMm <= stockLengthMm
      ? 1
      : Math.ceil((lengthMm - overlapMm) / (stockLengthMm - overlapMm));
  const jointCount = segmentCount - 1;
  const overlapAddedMm = jointCount * overlapMm;
  const physicalLengthMm = lengthMm + overlapAddedMm;

  return {
    segmentCount,
    jointCount,
    overlapAddedMm,
    physicalLengthMm,
  };
}

export function summarizeProcessedRuns(
  sourceRunId: string,
  processedRuns: readonly ProcessedRun[] | undefined,
):
  | {
      readonly copyCount: number;
      readonly segmentCount: number;
      readonly jointCount: number;
      readonly overlapAddedMm: number;
      readonly physicalLengthMm: number;
    }
  | undefined {
  const copies = (processedRuns ?? []).filter(
    (run) => run.sourceRunId === sourceRunId,
  );
  if (copies.length === 0) return undefined;

  const firstCopy = copies[0];
  if (!firstCopy) return undefined;

  return copies.reduce(
    (summary, run) => ({
      copyCount: summary.copyCount + 1,
      segmentCount: run.segmentCount,
      jointCount: summary.jointCount + run.jointCount,
      overlapAddedMm: summary.overlapAddedMm + run.overlapAddedMm,
      physicalLengthMm: summary.physicalLengthMm + run.physicalLengthMm,
    }),
    {
      copyCount: 0,
      segmentCount: firstCopy.segmentCount,
      jointCount: 0,
      overlapAddedMm: 0,
      physicalLengthMm: 0,
    },
  );
}

export function preprocessRuns(
  runs: readonly FixedRunInput[],
  stockLengthMm: number,
  overlapMm: number,
): PreprocessedRuns {
  const issues: EstimatorValidationIssue[] = [];
  const stockIssue = positiveIntegerIssue(
    stockLengthMm,
    "stockLengthMm",
    "Stock length must be a positive integer number of millimeters.",
  );
  if (stockIssue) issues.push(stockIssue);

  if (
    !Number.isSafeInteger(overlapMm) ||
    overlapMm < 0 ||
    overlapMm >= stockLengthMm
  ) {
    issues.push({
      code: "INVALID_OVERLAP",
      field: "overlapMm",
      message:
        "Overlap must be a nonnegative integer smaller than the stock length.",
    });
  }

  runs.forEach((run) => {
    const lengthIssue = positiveIntegerIssue(
      run.lengthMm,
      "lengthMm",
      `Run "${run.label || run.id}" length must be a positive integer number of millimeters.`,
      run.id,
    );
    if (lengthIssue) issues.push(lengthIssue);

    const quantityIssue = positiveIntegerIssue(
      run.quantity,
      "quantity",
      `Run "${run.label || run.id}" quantity must be a positive integer.`,
      run.id,
    );
    if (quantityIssue) issues.push(quantityIssue);
  });

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }

  const cuts: Cut[] = [];
  const processedRuns: ProcessedRun[] = [];
  let originalOrder = 0;

  runs.forEach((run, sourceRunOrder) => {
    for (let copyIndex = 0; copyIndex < run.quantity; copyIndex += 1) {
      const joinPlan = deriveRunJoinPlan(
        run.lengthMm,
        stockLengthMm,
        overlapMm,
      );
      const { segmentCount, physicalLengthMm } = joinPlan;
      const finalRemainderMm =
        physicalLengthMm - (segmentCount - 1) * stockLengthMm;

      for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex += 1) {
        const lengthMm =
          segmentIndex < segmentCount - 1
            ? stockLengthMm
            : finalRemainderMm;

        if (
          !Number.isSafeInteger(lengthMm) ||
          lengthMm <= 0 ||
          lengthMm > stockLengthMm
        ) {
          throw new EstimatorValidationError({
            code: "INVALID_GENERATED_CUT",
            field: "lengthMm",
            runId: run.id,
            message: `Run "${run.label || run.id}" produced an invalid ${lengthMm} mm cut.`,
          });
        }

        cuts.push(
          Object.freeze({
            id: `${run.id}:${copyIndex}:${segmentIndex}`,
            sourceRunId: run.id,
            sourceRunLabel: run.label,
            sourceRunOrder,
            copyIndex,
            originalOrder,
            segmentIndex,
            lengthMm,
          }),
        );
      }

      processedRuns.push(
        Object.freeze({
          sourceRunId: run.id,
          sourceRunLabel: run.label,
          sourceRunOrder,
          copyIndex,
          originalOrder,
          installedLengthMm: run.lengthMm,
          segmentCount: joinPlan.segmentCount,
          jointCount: joinPlan.jointCount,
          overlapAddedMm: joinPlan.overlapAddedMm,
          physicalLengthMm: joinPlan.physicalLengthMm,
        }),
      );

      originalOrder += 1;
    }
  });

  return Object.freeze({
    cuts: Object.freeze(cuts),
    processedRuns: Object.freeze(processedRuns),
  });
}
