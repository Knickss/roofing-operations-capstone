import type { Cut } from "./types";

const decimal = new Intl.NumberFormat("en-PH", {
  maximumFractionDigits: 3,
});

export function formatMetersFromMm(value: number): string {
  return `${decimal.format(value / 1000)} m`;
}

export function describeRunAssembly({
  lengthMm,
  quantity,
  segmentCount,
  stockLengthMm,
  overlapMm,
}: {
  readonly lengthMm: number;
  readonly quantity: number;
  readonly segmentCount: number;
  readonly stockLengthMm: number;
  readonly overlapMm: number;
}): string {
  const length = formatMetersFromMm(lengthMm);
  const stock = formatMetersFromMm(stockLengthMm);
  const each = quantity === 1 ? "This" : "Each";

  if (segmentCount <= 1) {
    return `${each} ${length} run fits on one ${stock} stock piece.`;
  }

  const overlap =
    overlapMm > 0
      ? `, including ${overlapMm} mm overlap at each joint`
      : "";

  return `${each} ${length} run requires ${segmentCount} segments because stock length is ${stock}${overlap}.`;
}

export interface CutListRun {
  readonly sourceRunId: string;
  readonly label: string;
  readonly copyCount: number;
  readonly segmentLengthsMm: readonly number[];
}

export function summarizeCutListByRun(
  cuts: readonly Cut[],
): readonly CutListRun[] {
  const order: string[] = [];
  const byRun = new Map<
    string,
    {
      label: string;
      copies: Map<number, { index: number; lengthMm: number }[]>;
    }
  >();

  for (const cut of cuts) {
    let run = byRun.get(cut.sourceRunId);
    if (!run) {
      run = { label: cut.sourceRunLabel, copies: new Map() };
      byRun.set(cut.sourceRunId, run);
      order.push(cut.sourceRunId);
    }

    const segments = run.copies.get(cut.copyIndex) ?? [];
    segments.push({ index: cut.segmentIndex, lengthMm: cut.lengthMm });
    run.copies.set(cut.copyIndex, segments);
  }

  return order.map((sourceRunId) => {
    const run = byRun.get(sourceRunId);
    if (!run) {
      return {
        sourceRunId,
        label: "",
        copyCount: 0,
        segmentLengthsMm: [],
      };
    }

    const copies = [...run.copies.entries()].toSorted((left, right) => left[0] - right[0]);
    const firstCopy = (copies[0]?.[1] ?? []).toSorted(
      (left, right) => left.index - right.index,
    );

    return {
      sourceRunId,
      label: run.label,
      copyCount: run.copies.size,
      segmentLengthsMm: firstCopy.map((segment) => segment.lengthMm),
    };
  });
}

export function formatCutListPattern(
  segmentLengthsMm: readonly number[],
): string {
  return segmentLengthsMm.map((length) => formatMetersFromMm(length)).join(" + ");
}

export function formatGutterCount(copyCount: number): string {
  return copyCount === 1 ? "1 gutter" : `${copyCount} gutters`;
}

export function formatStockCutLabel({
  sourceRunLabel,
  copyIndex,
  copyCount,
  lengthMm,
}: {
  readonly sourceRunLabel: string;
  readonly copyIndex: number;
  readonly copyCount: number;
  readonly lengthMm: number;
}): string {
  const length = formatMetersFromMm(lengthMm);
  const copy =
    copyCount > 1 ? ` (${copyIndex + 1} of ${copyCount})` : "";
  return `${length} for ${sourceRunLabel}${copy}`;
}
