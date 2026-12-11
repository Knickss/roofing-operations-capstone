import { parsePanelRequirementSnapshot, type PanelRequirementLine } from "../panel-requirements";
import { parseCommercialSourceSnapshot } from "./commercial-source";

const bounded = (value: string, maximum: number) => Array.from(value).slice(0, maximum).join("");

/** Summaries are bounded; writers fingerprint the complete stored metadata separately. */
export function itemMetadataAuditPreview(item: PanelRequirementLine & {
  readonly panelRequirementSnapshot?: unknown;
  readonly commercialSourceSnapshot?: unknown;
}) {
  // An issued unit is frozen evidence. Never use the current material unit.
  const panels = parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined });
  const source = parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item);
  return {
    ...(panels ? { panels: { kind: panels.kind, totalPanelCount: panels.totalPanelCount,
      totalLinearMeters: panels.totalLinearMeters, batchCount: panels.batches.length,
      batchesPreview: panels.batches.slice(0, 3).map((batch) => ({
        sourceTakeoffId: bounded(batch.sourceTakeoffId, 64), sourceTakeoffLabel: bounded(batch.sourceTakeoffLabel, 40),
        panelCount: batch.panelCount, panelLengthM: batch.panelLengthM, totalLinearMeters: batch.totalLinearMeters,
      })) } } : {}),
    ...(source ? { commercialSource: { source: source.source, takeoffCount: source.sourceTakeoffIds.length,
      takeoffIdsPreview: source.sourceTakeoffIds.slice(0, 3).map((id) => bounded(id, 64)) } } : {}),
  };
}
