import { ESTIMATOR_LIMITS as limits } from "./limits";
import { EstimatorValidationError } from "./types";

/** Application precision, not a supplier cut restriction. Roof/pitch rules are unchanged. */
export const PANEL_METERS_DECIMAL_PLACES = 3;
/** Initial catalog value for the business's existing mouldings; never a calculation fallback. */
export const SPANDREL_MOULDING_USABLE_LENGTH_MM = 2_250;
const MM_PER_METER = 10 ** PANEL_METERS_DECIMAL_PLACES;

export function panelMetersToMm(value: number, field: string, maximumM: number): number {
  const mm = Math.round(value * MM_PER_METER);
  if (!Number.isFinite(value) || value <= 0 || value > maximumM ||
      !Number.isSafeInteger(mm) || mm / MM_PER_METER !== value) {
    throw new EstimatorValidationError({ code: "INVALID_PANEL_DIMENSION", field,
      message: `${field} must be positive, at most ${maximumM} m, and have at most three decimal places (application millimeter precision).` });
  }
  return mm;
}

export function assertPanelCount(value: number, maximum: number = limits.panelCount): void {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) {
    throw new EstimatorValidationError({ code: "PANEL_COUNT_LIMIT", field: "panelCount",
      message: `Panel count must be a positive safe integer, at most ${maximum}.` });
  }
}

/** Integer ceiling avoids an extra panel at exact decimal coverage multiples. */
export function calculatePanelDimensions(widthM: number, panelLengthM: number, effectiveCoverageM: number) {
  const widthMm = panelMetersToMm(widthM, "widthM", limits.panelWidthM);
  const lengthMm = panelMetersToMm(panelLengthM, "panelLengthM", limits.panelLengthM);
  const coverageMm = panelMetersToMm(effectiveCoverageM, "effectiveCoverageM", limits.panelCoverageM);
  const panelCount = Math.floor((widthMm - 1) / coverageMm) + 1;
  assertPanelCount(panelCount);
  const totalMm = panelCount * lengthMm;
  if (!Number.isSafeInteger(totalMm) || totalMm > limits.panelTotalLinearMeters * MM_PER_METER) {
    throw new EstimatorValidationError({ code: "PANEL_METERS_LIMIT", field: "totalLinearMeters",
      message: `Panel billing quantity must not exceed ${limits.panelTotalLinearMeters} m.` });
  }
  return Object.freeze({ widthM, panelLengthM, effectiveCoverageM, panelCount, totalLinearMeters: totalMm / MM_PER_METER });
}

/** One combined entry's perimeter. The usable divisor already includes lapping. */
export function assertMouldingUsableLengthMm(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0 || value > limits.panelLengthM * MM_PER_METER) {
    throw new EstimatorValidationError({ code: "INVALID_MOULDING_USABLE_LENGTH", field: "mouldingUsableLengthMm",
      message: `Usable moulding length must be positive, at most ${limits.panelLengthM} m, and have at most three decimal places.` });
  }
}

export function calculateMouldingDimensions(widthM: number, panelLengthM: number, usableLengthMm: number) {
  assertMouldingUsableLengthMm(usableLengthMm);
  const widthMm = panelMetersToMm(widthM, "widthM", limits.panelWidthM);
  const lengthMm = panelMetersToMm(panelLengthM, "panelLengthM", limits.panelLengthM);
  const perimeterMm = 2 * widthMm + 2 * lengthMm;
  const pieceCount = Math.floor((perimeterMm - 1) / usableLengthMm) + 1;
  assertPanelCount(pieceCount);
  return Object.freeze({ widthM, panelLengthM, perimeterM: perimeterMm / MM_PER_METER,
    usableLengthM: usableLengthMm / MM_PER_METER, pieceCount });
}
