import { formatEstimatorDecimal } from "./formatters";
import { formatBillingUnit, normalizeRoofColor } from "./roof-sheet-requirements";
import { isSnapshotText, snapshotObject } from "./estimator/commercial-source";
import { ESTIMATOR_LIMITS as limits } from "./estimator/limits";
import { assertPanelCount, panelMetersToMm } from "./estimator/panel-precision";
import { EstimatorValidationError, type PanelKind, type PanelTakeoffResult } from "./estimator/types";

export interface PanelRequirementBatch {
  readonly sourceTakeoffId: string;
  readonly sourceTakeoffLabel: string;
  readonly panelCount: number;
  readonly panelLengthM: number;
  readonly totalLinearMeters: number;
}

export interface PanelRequirementSnapshot {
  readonly version: 1;
  readonly kind: PanelKind;
  readonly materialId: string;
  readonly selectedColor: string | null;
  readonly totalPanelCount: number;
  /** Frozen billing meters; never substitute panel count or an average length. */
  readonly totalLinearMeters: number;
  readonly batches: readonly PanelRequirementBatch[];
}

export interface PanelRequirementLine {
  readonly materialId: string;
  readonly selectedColor?: string | null;
  readonly quantity: number;
  readonly unitTypeSnapshot?: string | null;
  readonly material?: { readonly unitType?: string | null };
  readonly kind?: PanelKind;
}

export function isPanelKind(value: unknown): value is PanelKind {
  return value === "SPANDREL" || value === "DECKING";
}

/** Closed JSON boundary with exact integer-mm reconciliation, independent of catalog data. */
export function parsePanelRequirementSnapshot(value: unknown, line: PanelRequirementLine): PanelRequirementSnapshot | null {
  const saved = snapshotObject(value);
  if (!saved || saved.version !== 1 || !isPanelKind(saved.kind) ||
      (line.kind !== undefined && line.kind !== saved.kind) ||
      (line.unitTypeSnapshot ?? line.material?.unitType) !== "METER" ||
      !isSnapshotText(saved.materialId, limits.id) || saved.materialId !== line.materialId ||
      !(saved.selectedColor === null || isSnapshotText(saved.selectedColor, limits.selectedColor)) ||
      normalizeRoofColor(saved.selectedColor as string | null) !== normalizeRoofColor(line.selectedColor) ||
      !Array.isArray(saved.batches) || saved.batches.length === 0 || saved.batches.length > limits.panelTakeoffs) return null;
  try {
    assertPanelCount(saved.totalPanelCount as number, limits.panelTotalCount);
    const totalMm = panelMetersToMm(saved.totalLinearMeters as number, "totalLinearMeters", limits.panelTotalLinearMeters);
    if (totalMm !== panelMetersToMm(line.quantity, "quantity", limits.panelTotalLinearMeters)) return null;
    const batches: PanelRequirementBatch[] = [];
    const ids = new Set<string>();
    let count = 0;
    let metersMm = 0;
    for (const entry of saved.batches) {
      const batch = snapshotObject(entry);
      if (!batch || !isSnapshotText(batch.sourceTakeoffId, limits.id) ||
          !isSnapshotText(batch.sourceTakeoffLabel, limits.label) || ids.has(batch.sourceTakeoffId)) return null;
      assertPanelCount(batch.panelCount as number);
      const lengthMm = panelMetersToMm(batch.panelLengthM as number, "panelLengthM", limits.panelLengthM);
      const billingMm = panelMetersToMm(batch.totalLinearMeters as number, "totalLinearMeters", limits.panelTotalLinearMeters);
      const productMm = (batch.panelCount as number) * lengthMm;
      if (!Number.isSafeInteger(productMm) || productMm !== billingMm) return null;
      ids.add(batch.sourceTakeoffId);
      count += batch.panelCount as number;
      metersMm += billingMm;
      if (!Number.isSafeInteger(count) || !Number.isSafeInteger(metersMm)) return null;
      batches.push(Object.freeze({ sourceTakeoffId: batch.sourceTakeoffId, sourceTakeoffLabel: batch.sourceTakeoffLabel,
        panelCount: batch.panelCount as number, panelLengthM: batch.panelLengthM as number, totalLinearMeters: batch.totalLinearMeters as number }));
    }
    if (count !== saved.totalPanelCount || metersMm !== totalMm) return null;
    return Object.freeze({ version: 1, kind: saved.kind, materialId: saved.materialId,
      selectedColor: saved.selectedColor as string | null, totalPanelCount: count,
      totalLinearMeters: saved.totalLinearMeters as number, batches: Object.freeze(batches) });
  } catch { return null; }
}

/** Merge calculated batches only after independently rounding each takeoff's count. */
export function panelRequirementSnapshot(results: readonly PanelTakeoffResult[]): PanelRequirementSnapshot {
  const first = results[0];
  if (!first || results.length > limits.panelTakeoffs || results.some((result) =>
    result.kind !== first.kind || result.materialId !== first.materialId ||
    normalizeRoofColor(result.selectedColor) !== normalizeRoofColor(first.selectedColor))) {
    throw new EstimatorValidationError({ code: "PANEL_BATCH_IDENTITY", field: "panelRequirementSnapshot",
      message: "Panel batches must share one kind, material and color and stay within the takeoff limit." });
  }
  // Sum integer billing millimeters; floating-point meter sums can invent sub-mm precision.
  const totalMm = results.reduce((sum, result) => sum +
    panelMetersToMm(result.totalLinearMeters, "totalLinearMeters", limits.panelTotalLinearMeters), 0);
  const candidate = { version: 1, kind: first.kind, materialId: first.materialId, selectedColor: first.selectedColor ?? null,
    totalPanelCount: results.reduce((sum, result) => sum + result.panelCount, 0), totalLinearMeters: totalMm / 1000,
    batches: results.map((result) => ({ sourceTakeoffId: result.id, sourceTakeoffLabel: result.label,
      panelCount: result.panelCount, panelLengthM: result.panelLengthM, totalLinearMeters: result.totalLinearMeters })) };
  const snapshot = parsePanelRequirementSnapshot(candidate, { ...candidate, quantity: candidate.totalLinearMeters, unitTypeSnapshot: "METER" });
  if (!snapshot) throw new EstimatorValidationError({ code: "INVALID_PANEL_REQUIREMENT", field: "panelRequirementSnapshot",
    message: "Panel batches must contain valid identities, whole counts and reconciling millimeter quantities." });
  return snapshot;
}

export function formatPanelRequirementBatch(batch: PanelRequirementBatch): string {
  return `${formatEstimatorDecimal(batch.panelCount)} × ${formatEstimatorDecimal(batch.panelLengthM)} m`;
}

export function formatPanelRequirement(snapshot: PanelRequirementSnapshot) {
  return {
    physicalQuantityText: `${formatEstimatorDecimal(snapshot.totalPanelCount)} ${snapshot.totalPanelCount === 1 ? "panel" : "panels"}`,
    lengthText: snapshot.batches.map(formatPanelRequirementBatch).join("; "),
    billingQuantityText: `${formatEstimatorDecimal(snapshot.totalLinearMeters)} ${formatBillingUnit("METER", snapshot.totalLinearMeters)} billed`,
  };
}
