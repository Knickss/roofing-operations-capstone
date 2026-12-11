import { ESTIMATOR_LIMITS as limits } from "./limits";
import { roofSlopeLengthM } from "./roof-takeoff";
import { panelMetersToMm } from "./panel-precision";
import type { EstimatorRequestInput } from "./request";
import { EstimatorValidationError, type EstimatorValidationIssue, type EstimateTotals, type CommercialLine } from "./types";

// Shared by the UI, saved-draft validation and server preflight. These checks
// reject oversized inputs; they never rewrite measurements or quantities.
export function estimatorNumericIssues(input: EstimatorRequestInput): EstimatorValidationIssue[] {
  const issues: EstimatorValidationIssue[] = [];
  for (const section of ["spandrelTakeoffs", "deckingTakeoffs"] as const) {
    for (const [index, panel] of (input[section] ?? []).entries()) {
      for (const key of ["widthM", "panelLengthM"] as const) {
        try {
          panelMetersToMm(panel[key], `${section}[${index}].${key}`, key === "widthM" ? limits.panelWidthM : limits.panelLengthM);
        } catch (error) {
          if (!(error instanceof EstimatorValidationError)) throw error;
          issues.push(...error.issues);
        }
      }
    }
  }
  for (const [index, roof] of (input.roofTakeoffs ?? []).entries()) {
    if (Number.isFinite(roof.widthM) && roof.widthM > limits.roofWidthM) {
      issues.push({ code: "ROOF_WIDTH_LIMIT", field: `roofTakeoffs[${index}].widthM`,
        message: `Roof width must not exceed ${limits.roofWidthM} m per roof entry.` });
    }
    const validLengthMode = roof.lengthMode === "SLOPE_LENGTH" ||
      (roof.lengthMode === "HORIZONTAL_RUN" && Number.isFinite(roof.pitchDegrees) && roof.pitchDegrees >= 0 && roof.pitchDegrees < 89);
    if (validLengthMode && Number.isFinite(roof.lengthM) && roof.lengthM > 0 && roofSlopeLengthM(roof) > limits.roofSlopeLengthM) {
      issues.push({ code: "ROOF_LENGTH_LIMIT", field: `roofTakeoffs[${index}].lengthM`,
        message: `Actual roof slope length must not exceed ${limits.roofSlopeLengthM} m per roof entry. Horizontal run is adjusted by the roof pitch.` });
    }
  }
  for (const [index, run] of (input.fixedRuns ?? []).entries()) {
    if (Number.isFinite(run.lengthMm) && run.lengthMm > limits.runLengthMm) {
      issues.push({ code: "RUN_LENGTH_LIMIT", field: `fixedRuns[${index}].lengthMm`, runId: run.id,
        message: `Gutter / flashing length must not exceed ${limits.runLengthMm / 1000} m per run.` });
    }
  }
  for (const [index, contingency] of (input.contingencies ?? []).entries()) {
    if (Number.isFinite(contingency.extraStockPieces) && contingency.extraStockPieces > limits.extraStockPieces) {
      issues.push({ code: "CONTINGENCY_QUANTITY_LIMIT", field: `contingencies[${index}].extraStockPieces`, materialId: contingency.materialId,
        message: `Spare pieces must not exceed ${limits.extraStockPieces} per material/color group.` });
    }
  }
  for (const [index, addOn] of (input.manualAddOns ?? []).entries()) {
    if (Number.isFinite(addOn.quantity) && addOn.quantity > limits.manualAddOnQuantity) {
      issues.push({ code: "ADD_ON_QUANTITY_LIMIT", field: `manualAddOns[${index}].quantity`, materialId: addOn.materialId,
        message: `Add-on quantity must not exceed ${limits.manualAddOnQuantity} pieces or boxes per line.` });
    }
  }
  return issues;
}

export function assertEstimatorNumericBounds(input: EstimatorRequestInput): void {
  const issues = estimatorNumericIssues(input);
  if (issues.length > 0) throw new EstimatorValidationError(issues);
}

export function assertEstimatorAmountBounds(totals: EstimateTotals, lines: readonly CommercialLine[]): void {
  const validAmount = (value: number) => Number.isFinite(value) && value >= 0 && value <= limits.totalAmount;
  if (lines.some((line) => !Number.isFinite(line.quantity) || line.quantity <= 0 || !validAmount(line.subtotal)) ||
      !validAmount(totals.roofSubtotal) || !validAmount(totals.fixedRunSubtotal) ||
      !validAmount(totals.manualAddOnSubtotal ?? 0) || !validAmount(totals.spandrelSubtotal ?? 0) ||
      !validAmount(totals.mouldingSubtotal ?? 0) || !validAmount(totals.deckingSubtotal ?? 0) ||
      !validAmount(totals.totalAmount) || totals.totalAmount <= 0) {
    throw new EstimatorValidationError({ code: "INVALID_ESTIMATE_AMOUNT", field: "totalAmount",
      message: "Estimate amounts must be valid and the total must be positive and within the supported POS amount limit." });
  }
}
