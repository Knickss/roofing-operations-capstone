import { isPanelKind, panelRequirementSnapshot } from "../panel-requirements";
import { isSnapshotText, snapshotObject } from "./commercial-source";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { calculateMouldingDimensions, calculatePanelDimensions, panelMetersToMm } from "./panel-precision";
import { NEXT_ESTIMATOR_SNAPSHOT_VERSION } from "./snapshot-versions";
import type { DeckingResult, PanelKind, PanelTakeoffResult, SpandrelMouldingResult, SpandrelResult } from "./types";

function savedColor(value: unknown): value is string | null | undefined {
  return value == null || isSnapshotText(value, limits.selectedColor);
}

function readPanels(value: unknown, kind: PanelKind): readonly PanelTakeoffResult[] {
  if (!Array.isArray(value) || value.length > limits.panelTakeoffs) return [];
  const results: PanelTakeoffResult[] = [];
  const ids = new Set<string>();
  try {
    for (const entry of value) {
      const saved = snapshotObject(entry);
      if (!saved || !isPanelKind(saved.kind) || saved.kind !== kind ||
          saved.calculationMethod !== "PANEL_COVERAGE_CEILING" ||
          !isSnapshotText(saved.id, limits.id) || ids.has(saved.id) || !isSnapshotText(saved.label, limits.label) ||
          !isSnapshotText(saved.materialId, limits.id) || !savedColor(saved.selectedColor)) return [];
      // Validate frozen measurements, never current catalog coverage or price.
      const dimensions = calculatePanelDimensions(saved.widthM as number, saved.panelLengthM as number, saved.effectiveCoverageM as number);
      if (saved.panelCount !== dimensions.panelCount || saved.totalLinearMeters !== dimensions.totalLinearMeters) return [];
      const result: PanelTakeoffResult = Object.freeze({ kind, calculationMethod: "PANEL_COVERAGE_CEILING",
        id: saved.id, label: saved.label, materialId: saved.materialId,
        ...(typeof saved.selectedColor === "string" ? { selectedColor: saved.selectedColor } : {}), ...dimensions });
      panelRequirementSnapshot([result]);
      ids.add(saved.id);
      results.push(result);
    }
    return Object.freeze(results);
  } catch { return []; }
}

function readMouldings(value: unknown, panels: readonly SpandrelResult[]): readonly SpandrelMouldingResult[] {
  if (!Array.isArray(value) || value.length > limits.panelTakeoffs) return [];
  const results: SpandrelMouldingResult[] = [];
  const ids = new Set<string>();
  try {
    for (const entry of value) {
      const saved = snapshotObject(entry);
      if (!saved || saved.calculationMethod !== "PERIMETER_PIECE_CEILING" ||
          !isSnapshotText(saved.sourceTakeoffId, limits.id) || ids.has(saved.sourceTakeoffId) ||
          !isSnapshotText(saved.sourceTakeoffLabel, limits.label) || !isSnapshotText(saved.materialId, limits.id) ||
          !savedColor(saved.selectedColor)) return [];
      const panel = panels.find((result) => result.id === saved.sourceTakeoffId);
      if (!panel || panel.widthM !== saved.widthM || panel.panelLengthM !== saved.panelLengthM || panel.label !== saved.sourceTakeoffLabel) return [];
      // The saved divisor is quotation evidence, independent of today's catalog.
      const usableLengthMm = panelMetersToMm(saved.usableLengthM as number, "usableLengthM", limits.panelLengthM);
      const dimensions = calculateMouldingDimensions(saved.widthM as number, saved.panelLengthM as number, usableLengthMm);
      if (saved.perimeterM !== dimensions.perimeterM || saved.usableLengthM !== dimensions.usableLengthM ||
          saved.pieceCount !== dimensions.pieceCount) return [];
      ids.add(saved.sourceTakeoffId);
      results.push(Object.freeze({ calculationMethod: "PERIMETER_PIECE_CEILING", sourceTakeoffId: saved.sourceTakeoffId,
        sourceTakeoffLabel: saved.sourceTakeoffLabel, materialId: saved.materialId,
        ...(typeof saved.selectedColor === "string" ? { selectedColor: saved.selectedColor } : {}), ...dimensions }));
    }
    return Object.freeze(results);
  } catch { return []; }
}

/** New sections are empty on 1.4.0 and earlier, absent data, or unknown versions. */
export function savedPanelCalculationResults(value: unknown): {
  readonly spandrelResults: readonly SpandrelResult[];
  readonly deckingResults: readonly DeckingResult[];
  readonly mouldingResults: readonly SpandrelMouldingResult[];
} {
  const saved = snapshotObject(value);
  const supported = saved?.snapshotVersion === NEXT_ESTIMATOR_SNAPSHOT_VERSION;
  const spandrelResults = readPanels(supported ? saved.spandrelResults : undefined, "SPANDREL") as readonly SpandrelResult[];
  const deckingResults = readPanels(supported ? saved.deckingResults : undefined, "DECKING") as readonly DeckingResult[];
  return Object.freeze({ spandrelResults, deckingResults,
    mouldingResults: readMouldings(supported ? saved.mouldingResults : undefined, spandrelResults) });
}
