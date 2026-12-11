import { deriveRunJoinPlan } from "./preprocess-runs";
import { assertEstimatorRequestBounds, RequestValidationError, type EstimatorRequestInput } from "./request";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { EstimatorValidationError, type EstimatorMaterial } from "./types";
import { assertEstimatorNumericBounds } from "./numeric-bounds";
import { calculatePanelDimensions } from "./panel-precision";

// No expanded cuts, copies or grouping collections are allocated here. Check
// the entire request before any group can enter preprocessing/FFD.
export function assertEstimatorWorkload(
  input: EstimatorRequestInput,
  materials: readonly EstimatorMaterial[],
): void {
  assertEstimatorRequestBounds(input);
  assertEstimatorNumericBounds(input);
  // Panel arithmetic allocates no physical-panel copies. Preflight each count
  // and the combined meter/count envelope before expanding any gutter cuts.
  for (const section of ["spandrelTakeoffs", "deckingTakeoffs"] as const) {
    let count = 0;
    let billingMm = 0;
    for (const [index, panel] of (input[section] ?? []).entries()) {
      const material = materials.find((candidate) => candidate.id === panel.materialId);
      if (!material) throw new EstimatorValidationError({ code: "STALE_MATERIAL", field: `${section}[${index}].materialId`,
        materialId: panel.materialId, message: `Material "${panel.materialId}" no longer exists in the catalog.` });
      const dimensions = (() => {
        try {
          return calculatePanelDimensions(panel.widthM, panel.panelLengthM, material.effectiveCoverage ?? NaN);
        } catch (error) {
          if (!(error instanceof EstimatorValidationError)) throw error;
          throw new EstimatorValidationError(error.issues.map((issue) => ({
            ...issue, field: `${section}[${index}].${issue.field}`, materialId: material.id,
          })));
        }
      })();
      count += dimensions.panelCount;
      billingMm += Math.round(dimensions.totalLinearMeters * 1000);
      if (!Number.isSafeInteger(count) || count > limits.panelTotalCount ||
          !Number.isSafeInteger(billingMm) || billingMm > limits.panelTotalLinearMeters * 1000) {
        throw new RequestValidationError("Combined panel requirements exceed the supported count or billing-meter limits.", {
          field: section, message: `Use at most ${limits.panelTotalCount} panels and ${limits.panelTotalLinearMeters} billing meters per panel section.`,
        });
      }
    }
  }
  let copies = 0;
  let cuts = 0;
  for (const run of input.fixedRuns ?? []) {
    if (!Number.isSafeInteger(run.lengthMm) || run.lengthMm <= 0) {
      throw new EstimatorValidationError({ code: "INVALID_POSITIVE_INTEGER", field: "lengthMm", runId: run.id,
        message: `Run "${run.label || run.id}" length must be a positive integer number of millimeters.` });
    }
    if (!Number.isSafeInteger(run.quantity) || run.quantity <= 0) {
      throw new EstimatorValidationError({ code: "INVALID_POSITIVE_INTEGER", field: "quantity", runId: run.id,
        message: `Run "${run.label || run.id}" quantity must be a positive integer.` });
    }
    const material = materials.find((candidate) => candidate.id === run.materialId);
    if (!material) {
      throw new EstimatorValidationError({ code: "STALE_MATERIAL", field: "fixedRuns.materialId", runId: run.id,
        materialId: run.materialId, message: `Material "${run.materialId}" no longer exists in the catalog.` });
    }
    const { stockLengthMm, overlapMm, minimumReusableOffcutMm } = material;
    if (stockLengthMm === null || !Number.isSafeInteger(stockLengthMm) || stockLengthMm <= 0 ||
        overlapMm === null || !Number.isSafeInteger(overlapMm) || overlapMm < 0 || overlapMm >= stockLengthMm ||
        minimumReusableOffcutMm === null || !Number.isSafeInteger(minimumReusableOffcutMm) || minimumReusableOffcutMm < 0) {
      throw new EstimatorValidationError({ code: "INVALID_FFD_CATALOG_RULES", field: "material", runId: run.id,
        materialId: material.id, message: `${material.name} has invalid stock, overlap, or reusable-offcut rules.` });
    }
    const plan = deriveRunJoinPlan(run.lengthMm, stockLengthMm, overlapMm);
    if (!Number.isSafeInteger(plan.segmentCount) || plan.segmentCount <= 0 ||
        !Number.isSafeInteger(plan.overlapAddedMm) || !Number.isSafeInteger(plan.physicalLengthMm) ||
        !Number.isSafeInteger((plan.segmentCount - 1) * stockLengthMm)) {
      throw new RequestValidationError("Run join arithmetic exceeds the supported safe integer range.", {
        field: "fixedRuns", message: "Use a safely representable run length and catalog join plan.",
      });
    }
    // Division/remaining budgets reject unsafe products and sums before they
    // are evaluated, including Number.MAX_SAFE_INTEGER quantities.
    if (run.quantity > limits.runCopies - copies) {
      throw new RequestValidationError(`Use at most ${limits.runCopies} total fixed-run copies.`, {
        field: "fixedRuns", message: `Combined fixed-run quantities must not exceed ${limits.runCopies}.`,
      });
    }
    if (plan.segmentCount > Math.floor((limits.cuts - cuts) / run.quantity)) {
      throw new RequestValidationError(`Use at most ${limits.cuts} total fixed-run cuts.`, {
        field: "fixedRuns", message: `Combined fixed-run cuts must not exceed ${limits.cuts}.`,
      });
    }
    copies += run.quantity;
    cuts += run.quantity * plan.segmentCount;
  }
}
