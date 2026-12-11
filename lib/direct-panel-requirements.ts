import { supportsDirectPanelCuts } from "./catalog/constants";
import { snapshotObject } from "./estimator/commercial-source";
import { ESTIMATOR_LIMITS } from "./estimator/limits";
import { assertPanelCount, panelMetersToMm } from "./estimator/panel-precision";
import { EstimatorValidationError } from "./estimator/types";
import { parsePanelRequirementSnapshot, type PanelRequirementSnapshot } from "./panel-requirements";
import { MAX_ROOF_SHEET_BATCHES, type RoofingCut } from "./roof-sheet-requirements";

/** Raw direct input only. Kind, billing meters and price come from the selected material. */
export interface PanelCut {
  readonly panelCount: number;
  readonly panelLengthM: number;
}

export const DIRECT_PANEL_LIMITS = Object.freeze({
  groupsPerLine: ESTIMATOR_LIMITS.panelTakeoffs,
  panelsPerGroup: ESTIMATOR_LIMITS.panelCount,
  panelLengthM: ESTIMATOR_LIMITS.panelLengthM,
  totalPanels: ESTIMATOR_LIMITS.panelTotalCount,
  totalLinearMeters: ESTIMATOR_LIMITS.panelTotalLinearMeters,
  basketLines: MAX_ROOF_SHEET_BATCHES,
  totalLengthGroups: MAX_ROOF_SHEET_BATCHES,
});

function assertPanelTotals(totalPanelCount: number, totalMm: number): void {
  assertPanelCount(totalPanelCount, DIRECT_PANEL_LIMITS.totalPanels);
  if (!Number.isSafeInteger(totalMm) || totalMm <= 0 ||
      totalMm > DIRECT_PANEL_LIMITS.totalLinearMeters * 1000) {
    throw new EstimatorValidationError({ code: "PANEL_METERS_LIMIT", field: "panelCuts",
      message: `Panel billing quantity must not exceed ${DIRECT_PANEL_LIMITS.totalLinearMeters} m.` });
  }
}

function panelCutTotals(cuts: readonly PanelCut[]) {
  let totalPanelCount = 0;
  let totalMm = 0;
  for (const cut of cuts) {
    assertPanelCount(cut.panelCount, DIRECT_PANEL_LIMITS.panelsPerGroup);
    const lengthMm = panelMetersToMm(cut.panelLengthM, "panelLengthM", DIRECT_PANEL_LIMITS.panelLengthM);
    totalPanelCount += cut.panelCount;
    totalMm += cut.panelCount * lengthMm;
    assertPanelTotals(totalPanelCount, totalMm);
  }
  return { totalPanelCount, totalMm };
}

/** Closed input records, with copied immutable groups and no numeric coercion or rounding. */
export function parsePanelCuts(value: unknown): readonly PanelCut[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > DIRECT_PANEL_LIMITS.groupsPerLine) {
    throw new EstimatorValidationError({ code: "PANEL_GROUP_LIMIT", field: "panelCuts",
      message: `Enter between 1 and ${DIRECT_PANEL_LIMITS.groupsPerLine} panel length groups per product/color line.` });
  }
  // Array.from visits sparse entries too, so a missing group cannot pass this boundary.
  const cuts = Array.from(value, (entry, index): PanelCut => {
    const cut = snapshotObject(entry);
    if (!cut || Object.keys(cut).length !== 2 ||
        Object.keys(cut).some((key) => key !== "panelCount" && key !== "panelLengthM") ||
        typeof cut.panelCount !== "number" || typeof cut.panelLengthM !== "number") {
      throw new EstimatorValidationError({ code: "INVALID_PANEL_CUT", field: `panelCuts[${index}]`,
        message: "Each panel length group must contain only a numeric panelCount and panelLengthM." });
    }
    return Object.freeze({ panelCount: cut.panelCount, panelLengthM: cut.panelLengthM });
  });
  panelCutTotals(cuts);
  return Object.freeze(cuts);
}

/**
 * Build physical evidence from counts only, without a takeoff or commercial source.
 * Consumers supply the authoritative material and resolved catalog color; they still
 * enforce sale permission, archival state, allowed colors, stock and current pricing.
 * Price the final merged line once: roundMoney(snapshot.totalLinearMeters * rate).
 */
export function panelCutsSnapshot(material: {
  readonly id: string;
  readonly category?: string | null;
  readonly unitType?: string | null;
}, selectedColor: string | null, value: unknown): PanelRequirementSnapshot {
  if (!supportsDirectPanelCuts(material)) {
    throw new EstimatorValidationError({ code: "UNSUPPORTED_PANEL_CUTS", field: "panelCuts",
      message: "This product does not support direct panel cuts." });
  }
  const cuts = parsePanelCuts(value);
  const totals = panelCutTotals(cuts);
  const candidate = {
    version: 1,
    kind: material.category === "SPANDREL" ? "SPANDREL" : "DECKING",
    materialId: material.id,
    selectedColor,
    totalPanelCount: totals.totalPanelCount,
    totalLinearMeters: totals.totalMm / 1000,
    batches: cuts.map((cut, index) => ({
      sourceTakeoffId: `direct-panel-${index + 1}`,
      sourceTakeoffLabel: `Length group ${index + 1}`,
      panelCount: cut.panelCount,
      panelLengthM: cut.panelLengthM,
      totalLinearMeters: cut.panelCount * panelMetersToMm(cut.panelLengthM, "panelLengthM", DIRECT_PANEL_LIMITS.panelLengthM) / 1000,
    })),
  };
  const snapshot = parsePanelRequirementSnapshot(candidate, {
    materialId: material.id, selectedColor, quantity: candidate.totalLinearMeters, unitTypeSnapshot: "METER",
  });
  if (!snapshot) {
    throw new EstimatorValidationError({ code: "INVALID_PANEL_REQUIREMENT", field: "panelRequirementSnapshot",
      message: "Direct panel groups must contain valid material/color identities and reconciling millimeter quantities." });
  }
  return snapshot;
}

export interface DirectPanelBudgetLine {
  readonly panelCuts?: readonly PanelCut[];
  readonly roofingCuts?: readonly RoofingCut[];
}

/** Check final merged product/color lines, including ordinary lines and roofing groups. */
export function assertDirectPanelBasketLimits(lines: readonly DirectPanelBudgetLine[]): void {
  if (lines.length > DIRECT_PANEL_LIMITS.basketLines) {
    throw new EstimatorValidationError({ code: "DIRECT_BASKET_LIMIT", field: "items",
      message: `Enter at most ${DIRECT_PANEL_LIMITS.basketLines} basket lines.` });
  }
  let totalPanelCount = 0;
  let totalMm = 0;
  let totalLengthGroups = 0;
  for (const line of lines) {
    if (line.panelCuts !== undefined && line.roofingCuts !== undefined) {
      throw new EstimatorValidationError({ code: "MIXED_PANEL_CUTS", field: "items",
        message: "A line cannot contain both panel and roofing cuts." });
    }
    const cuts = line.panelCuts === undefined ? undefined : parsePanelCuts(line.panelCuts);
    totalLengthGroups += (cuts?.length ?? 0) + (line.roofingCuts?.length ?? 0);
    if (totalLengthGroups > DIRECT_PANEL_LIMITS.totalLengthGroups) {
      throw new EstimatorValidationError({ code: "DIRECT_LENGTH_GROUP_LIMIT", field: "items",
        message: `Enter at most ${DIRECT_PANEL_LIMITS.totalLengthGroups} combined panel/roofing length groups.` });
    }
    if (cuts) {
      const totals = panelCutTotals(cuts);
      totalPanelCount += totals.totalPanelCount;
      totalMm += totals.totalMm;
      assertPanelTotals(totalPanelCount, totalMm);
    }
  }
}
