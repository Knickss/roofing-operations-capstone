import { parseCommercialSourceSnapshot, type CommercialSourceSnapshot } from "@/lib/estimator/commercial-source";
import { parsePanelRequirementSnapshot, type PanelRequirementLine, type PanelRequirementSnapshot } from "@/lib/panel-requirements";

export interface SaleItemOrder {
  readonly panelRequirementSnapshot?: PanelRequirementSnapshot | null;
  readonly commercialSourceSnapshot?: CommercialSourceSnapshot | null;
  readonly panelDetailsMissing?: boolean;
}

/** Read frozen item evidence only; never reconstruct panels from today's catalog. */
export function readSaleItemOrder(item: PanelRequirementLine & {
  readonly panelRequirementSnapshot?: unknown;
  readonly commercialSourceSnapshot?: unknown;
  readonly panelDetailsMissing?: boolean;
}) {
  const source = parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item);
  const panel = parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined });
  const expectedSource = panel?.kind === "SPANDREL" ? "SPANDREL_TAKEOFF" : "DECKING_TAKEOFF";
  const panels = panel && (!source || (source.source === expectedSource &&
    source.sourceTakeoffIds.length === panel.batches.length &&
    panel.batches.every((batch) => source.sourceTakeoffIds.includes(batch.sourceTakeoffId)))) ? panel : null;
  return {
    panelRequirementSnapshot: panels,
    commercialSourceSnapshot: source,
    panelDetailsMissing: !panels && (item.panelDetailsMissing === true || item.panelRequirementSnapshot != null ||
      source?.source === "SPANDREL_TAKEOFF" || source?.source === "DECKING_TAKEOFF"),
  };
}
