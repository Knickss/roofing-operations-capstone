import { normalizeRoofColor } from "../roof-sheet-requirements";
import { roundMoney } from "../sales/money";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { assertEstimatorAmountBounds } from "./numeric-bounds";
import { EstimatorValidationError, type CommercialLine, type CommercialLineSource, type EstimateTotals } from "./types";

export const COMMERCIAL_LINE_SOURCES = ["ROOF_TAKEOFF", "FFD", "MANUAL_ADD_ON",
  "SPANDREL_TAKEOFF", "SPANDREL_MOULDING", "DECKING_TAKEOFF"] as const satisfies readonly CommercialLineSource[];

export interface CommercialSourceSnapshot {
  readonly version: 1;
  readonly source: CommercialLineSource;
  readonly materialId: string;
  readonly selectedColor: string | null;
  /** Takeoff IDs for panels/mouldings/roofs, run IDs for FFD; empty for manual lines. */
  readonly sourceTakeoffIds: readonly string[];
}

export function isSnapshotText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

export function snapshotObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function isCommercialLineSource(value: unknown): value is CommercialLineSource {
  return COMMERCIAL_LINE_SOURCES.some((source) => source === value);
}

/** Source is part of merge identity; each entry is calculated before merging. */
export function commercialLineIdentity(source: CommercialLineSource, materialId: string, selectedColor?: string | null): string {
  return JSON.stringify([source, materialId, normalizeRoofColor(selectedColor)]);
}

/** Closed, immutable copy; never infer the source from current catalog names/categories. */
export function parseCommercialSourceSnapshot(value: unknown, line: {
  readonly materialId: string;
  readonly selectedColor?: string | null;
  readonly source?: CommercialLineSource;
}): CommercialSourceSnapshot | null {
  const saved = snapshotObject(value);
  if (!saved || saved.version !== 1 || !isCommercialLineSource(saved.source) ||
      (line.source !== undefined && line.source !== saved.source) ||
      !isSnapshotText(saved.materialId, limits.id) || saved.materialId !== line.materialId ||
      !(saved.selectedColor === null || isSnapshotText(saved.selectedColor, limits.selectedColor)) ||
      normalizeRoofColor(saved.selectedColor as string | null) !== normalizeRoofColor(line.selectedColor) ||
      !Array.isArray(saved.sourceTakeoffIds)) return null;
  const ids: unknown[] = saved.sourceTakeoffIds;
  const maximum = saved.source === "FFD" ? limits.fixedRuns : saved.source === "ROOF_TAKEOFF" ? limits.roofTakeoffs : limits.panelTakeoffs;
  if (ids.length > maximum || (saved.source === "MANUAL_ADD_ON" ? ids.length !== 0 : ids.length === 0) ||
      ids.some((id) => !isSnapshotText(id, limits.id)) || new Set(ids).size !== ids.length) return null;
  return Object.freeze({ version: 1, source: saved.source, materialId: saved.materialId,
    selectedColor: saved.selectedColor as string | null, sourceTakeoffIds: Object.freeze([...ids] as string[]) });
}

export function createCommercialSourceSnapshot(source: CommercialLineSource, materialId: string,
  selectedColor: string | null, sourceTakeoffIds: readonly string[]): CommercialSourceSnapshot {
  const snapshot = parseCommercialSourceSnapshot({ version: 1, source, materialId, selectedColor, sourceTakeoffIds },
    { source, materialId, selectedColor });
  if (!snapshot) throw new EstimatorValidationError({ code: "INVALID_COMMERCIAL_SOURCE", field: "commercialSourceSnapshot",
    message: "Commercial source identity and associated takeoff IDs must be valid." });
  return snapshot;
}

/** Every line enters exactly one subtotal; supporting totals do not add charges. */
export function commercialLineTotals(lines: readonly CommercialLine[]): Required<EstimateTotals> {
  const totals = { roofSubtotal: 0, fixedRunSubtotal: 0, manualAddOnSubtotal: 0,
    spandrelSubtotal: 0, mouldingSubtotal: 0, deckingSubtotal: 0, totalAmount: 0 };
  const subtotalField = {
    ROOF_TAKEOFF: "roofSubtotal", FFD: "fixedRunSubtotal", MANUAL_ADD_ON: "manualAddOnSubtotal",
    SPANDREL_TAKEOFF: "spandrelSubtotal", SPANDREL_MOULDING: "mouldingSubtotal", DECKING_TAKEOFF: "deckingSubtotal",
  } as const;
  for (const line of lines) {
    if (!isCommercialLineSource(line.source)) throw new EstimatorValidationError({ code: "INVALID_COMMERCIAL_SOURCE",
      message: "Every commercial line must have a supported source." });
    totals[subtotalField[line.source]] += line.subtotal;
    totals.totalAmount += line.subtotal;
  }
  for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] = roundMoney(totals[key]);
  assertEstimatorAmountBounds(totals, lines);
  return Object.freeze(totals);
}
