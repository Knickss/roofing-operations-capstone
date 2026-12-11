import {
  formatCompactNumber,
  formatEstimatorDecimal,
  formatCurrency,
} from "@/lib/formatters";
import type {
  CalculationSnapshot,
  CommercialLineSource,
  EstimatorMaterial,
  FixedRunInput,
  RoofInput,
  RoofLengthMode,
  RoofResult,
  PanelTakeoffResult,
  SpandrelMouldingResult,
} from "@/lib/estimator/types";
import { formatBillingUnit, normalizeRoofColor, parseRoofSheetSnapshot, resolveQuotationRoofSheets, savedRoofResults } from "@/lib/roof-sheet-requirements";
import { parsePanelRequirementSnapshot } from "@/lib/panel-requirements";
import { parseCommercialSourceSnapshot } from "@/lib/estimator/commercial-source";
import { savedPanelCalculationResults } from "@/lib/estimator/panel-snapshot";
import { quotationItemCommercialLine, resolveQuotationItemSource, type QuotationItem } from "@/lib/quotation-types";

export function commercialSourceLabel(source: CommercialLineSource | null): string {
  const labels: Record<CommercialLineSource, string> = {
    ROOF_TAKEOFF: "Roof takeoff", FFD: "Gutter / flashing", MANUAL_ADD_ON: "Manual add-on",
    SPANDREL_TAKEOFF: "Spandrel takeoff", SPANDREL_MOULDING: "Spandrel moulding", DECKING_TAKEOFF: "Decking takeoff",
  };
  return source ? labels[source] : "Source not recorded";
}

/** Display only frozen ordering evidence; current catalog fields are legacy text fallbacks. */
export function buildQuotationItemPreview(item: QuotationItem, snapshot?: CalculationSnapshot | null, siblings?: readonly QuotationItem[]) {
  const source = resolveQuotationItemSource(item, snapshot);
  const savedLine = quotationItemCommercialLine(item, snapshot);
  const material = snapshot?.materials?.find((entry) => entry.id === item.materialId);
  const unit = item.unitTypeSnapshot ?? savedLine?.unitType ?? material?.unitType ?? item.material.unitType ?? "METER";
  const sourceMetadata = parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item);
  const panel = parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined,
    unitTypeSnapshot: item.unitTypeSnapshot ?? savedLine?.unitType });
  const expectedSource = panel?.kind === "SPANDREL" ? "SPANDREL_TAKEOFF" : "DECKING_TAKEOFF";
  const panelRequirement = panel && (!source || source === expectedSource) &&
    (!sourceMetadata || (sourceMetadata.sourceTakeoffIds.length === panel.batches.length &&
      panel.batches.every((batch) => sourceMetadata.sourceTakeoffIds.includes(batch.sourceTakeoffId)))) ? panel : null;
  const panelDetailsMissing = !panelRequirement && (item.panelRequirementSnapshot != null ||
    source === "SPANDREL_TAKEOFF" || source === "DECKING_TAKEOFF");
  const mouldings = savedPanelCalculationResults(snapshot).mouldingResults;
  const mouldingLabels = sourceMetadata?.source === "SPANDREL_MOULDING" ? sourceMetadata.sourceTakeoffIds.flatMap((id) => {
    const moulding = mouldings.find((entry) => entry.sourceTakeoffId === id && entry.materialId === item.materialId &&
      normalizeRoofColor(entry.selectedColor) === normalizeRoofColor(item.selectedColor));
    return moulding ? [moulding.sourceTakeoffLabel] : [];
  }) : [];
  return {
    source, sourceLabel: commercialSourceLabel(source),
    materialName: savedLine?.materialName ?? material?.name ?? item.material.name,
    sku: savedLine ? savedLine.sku : material?.sku ?? item.material.sku,
    unit, unitPrice: item.unitPriceSnapshot ?? savedLine?.unitPrice ?? (item.quantity > 0 ? item.subtotal / item.quantity : 0),
    panelRequirement, panelDetailsMissing, mouldingLabels,
    roofRequirement: !panelRequirement && !panelDetailsMissing && (source === null || source === "ROOF_TAKEOFF")
      ? resolveQuotationRoofSheets({ ...item, unitTypeSnapshot: unit }, snapshot, siblings) : null,
  };
}

export type QuotationPreviewPanelMeasurement = PanelTakeoffResult & {
  readonly materialName: string;
  readonly moulding?: SpandrelMouldingResult & { readonly materialName: string };
};

export interface QuotationPreviewRoofMeasurement {
  readonly id: string;
  readonly label: string;
  readonly materialName: string;
  readonly selectedColor?: string;
  readonly widthM: number;
  readonly lengthM: number;
  readonly lengthInputLabel: string;
  readonly lengthModeLabel: string;
  readonly pitchLabel: string;
  readonly pitchValue: string;
}

export interface QuotationPreviewGutterRun {
  readonly id: string;
  readonly label: string;
  readonly materialName: string;
  readonly sku: string | null;
  readonly selectedColor?: string;
  readonly lengthM: number;
  readonly quantity: number;
  readonly installedTotalM: number;
}

export interface QuotationPreviewMeasurements {
  readonly roofTakeoffs: readonly QuotationPreviewRoofMeasurement[];
  readonly spandrelTakeoffs: readonly QuotationPreviewPanelMeasurement[];
  readonly deckingTakeoffs: readonly QuotationPreviewPanelMeasurement[];
  readonly gutterRuns: readonly QuotationPreviewGutterRun[];
  readonly totalInstalledRunM: number | null;
  readonly usesLegacyGutterAggregate: boolean;
}

export interface QuotationPreviewRoofAudit {
  readonly id: string;
  readonly label: string;
  readonly materialName: string;
  readonly selectedColor?: string;
  readonly metrics: readonly { readonly label: string; readonly value: string }[];
  readonly roundingNote: string | null;
}

export function formatRoofLengthModeLabel(
  mode?: RoofLengthMode | null,
): string {
  if (mode === "HORIZONTAL_RUN") return "Horizontal run";
  if (mode === "SLOPE_LENGTH") return "Measured slope length";
  return "Legacy";
}

export function formatRoofLengthInputLabel(
  mode?: RoofLengthMode | null,
): string {
  if (mode === "HORIZONTAL_RUN") return "Horizontal run";
  if (mode === "SLOPE_LENGTH") return "Measured slope length";
  return "Roof length (legacy)";
}

export function formatRoofPitchDisplay(
  mode?: RoofLengthMode | null,
  pitchDegrees?: number,
): { readonly label: string; readonly value: string } {
  if (mode === "SLOPE_LENGTH") {
    return { label: "Pitch adjustment", value: "Not applied" };
  }
  return {
    label: "Roof pitch",
    value: `${formatCompactNumber(pitchDegrees ?? 0)}°`,
  };
}

export function installedRunMeters(lengthMm: number, quantity: number): number {
  return (lengthMm * quantity) / 1000;
}

export function snapshotRoofTakeoffs(
  snapshot?: CalculationSnapshot | null,
): readonly RoofInput[] {
  if (snapshot?.roofTakeoffs?.length) {
    return snapshot.roofTakeoffs;
  }
  if (snapshot?.roofInput) {
    return [
      {
        ...snapshot.roofInput,
        id: snapshot.roofInput.id || "legacy-roof-1",
        label: snapshot.roofInput.label || "Roof takeoff 1",
      },
    ];
  }
  return [];
}

export function snapshotRoofResults(
  snapshot?: CalculationSnapshot | null,
): readonly RoofResult[] {
  return savedRoofResults(snapshot).flatMap((roof, index) => {
    if (typeof roof.materialId !== "string" ||
        !(roof.selectedColor == null || typeof roof.selectedColor === "string") ||
        ![roof.widthM, roof.inputLengthM, roof.effectiveCoverageM].every((value) => typeof value === "number" && Number.isFinite(value) && value > 0) ||
        typeof roof.pitchDegrees !== "number" || !Number.isFinite(roof.pitchDegrees) || roof.pitchDegrees < 0 || roof.pitchDegrees >= 89 ||
        (roof.lengthMode !== "HORIZONTAL_RUN" && roof.lengthMode !== "SLOPE_LENGTH") || typeof roof.totalLinearMeters !== "number") return [];
    const parsed = parseRoofSheetSnapshot({ version: 1, materialId: roof.materialId, selectedColor: roof.selectedColor ?? null,
      totalSheetCount: roof.rows, totalLinearMeters: roof.totalLinearMeters,
      batches: [{ sourceRoofId: roof.id || `legacy-roof-${index + 1}`, sourceRoofLabel: roof.label || `Roof takeoff ${index + 1}`,
        sheetCount: roof.rows, sheetLengthM: roof.sheetLengthM, totalLinearMeters: roof.totalLinearMeters }] },
      { materialId: roof.materialId, selectedColor: roof.selectedColor as string | null, quantity: roof.totalLinearMeters, unitTypeSnapshot: "METER" });
    if (!parsed) return [];
    return [{ id: parsed.batches[0].sourceRoofId, label: parsed.batches[0].sourceRoofLabel,
      materialId: roof.materialId, selectedColor: typeof roof.selectedColor === "string" ? roof.selectedColor : undefined,
      widthM: roof.widthM as number, inputLengthM: roof.inputLengthM as number, effectiveCoverageM: roof.effectiveCoverageM as number,
      pitchDegrees: roof.pitchDegrees, lengthMode: roof.lengthMode, rows: parsed.totalSheetCount,
      sheetLengthM: parsed.batches[0].sheetLengthM, totalLinearMeters: parsed.totalLinearMeters }];
  });
}

export function buildQuotationPreviewMeasurements(quotation: {
  readonly gutterRun: number;
  readonly calculationSnapshot?: CalculationSnapshot | null;
}): QuotationPreviewMeasurements {
  const snapshot = quotation.calculationSnapshot;
  const materials = snapshot?.materials ?? [];
  const panels = savedPanelCalculationResults(snapshot);
  const mapPanel = (panel: PanelTakeoffResult): QuotationPreviewPanelMeasurement => {
    const moulding = panel.kind === "SPANDREL" ? panels.mouldingResults.find((entry) => entry.sourceTakeoffId === panel.id) : undefined;
    return { ...panel, materialName: resolveMaterialName(materials, panel.materialId),
      ...(moulding ? { moulding: { ...moulding, materialName: resolveMaterialName(materials, moulding.materialId) } } : {}) };
  };
  const panelMeasurements = {
    spandrelTakeoffs: panels.spandrelResults.map(mapPanel),
    deckingTakeoffs: panels.deckingResults.map(mapPanel),
  };
  const roofTakeoffs = snapshotRoofTakeoffs(snapshot).map((roof, index) => {
    const pitch = formatRoofPitchDisplay(roof.lengthMode, roof.pitchDegrees);
    return {
      id: roof.id,
      label: roof.label || `Roof takeoff ${index + 1}`,
      materialName: resolveMaterialName(materials, roof.materialId),
      selectedColor: roof.selectedColor,
      widthM: roof.widthM,
      lengthM: roof.lengthM,
      lengthInputLabel: formatRoofLengthInputLabel(roof.lengthMode),
      lengthModeLabel: formatRoofLengthModeLabel(roof.lengthMode),
      pitchLabel: pitch.label,
      pitchValue: pitch.value,
    };
  });

  const savedRuns = snapshot?.fixedRuns ?? [];
  if (savedRuns.length > 0) {
    const gutterRuns = savedRuns.map((run, index) =>
      mapGutterRun(run, materials, index),
    );
    return {
      roofTakeoffs,
      ...panelMeasurements,
      gutterRuns,
      totalInstalledRunM: gutterRuns.reduce(
        (total, run) => total + run.installedTotalM,
        0,
      ),
      usesLegacyGutterAggregate: false,
    };
  }

  const hasLegacyTotal = quotation.gutterRun > 0;
  return {
    roofTakeoffs,
    ...panelMeasurements,
    gutterRuns: [],
    totalInstalledRunM: hasLegacyTotal ? quotation.gutterRun : null,
    usesLegacyGutterAggregate: hasLegacyTotal,
  };
}

export function buildPreviewRoofAudits(
  snapshot: CalculationSnapshot,
): readonly QuotationPreviewRoofAudit[] {
  const materials = snapshot.materials ?? [];
  return snapshotRoofResults(snapshot).map((roof, index) => {
    const pitch = formatRoofPitchDisplay(roof.lengthMode, roof.pitchDegrees);
    return {
      id: roof.id,
      label: roof.label || `Roof takeoff ${index + 1}`,
      materialName: resolveMaterialName(materials, roof.materialId),
      selectedColor: roof.selectedColor,
      metrics: [
        {
          label: "Length mode",
          value: formatRoofLengthModeLabel(roof.lengthMode),
        },
        {
          label: formatRoofLengthInputLabel(roof.lengthMode),
          value: formatMeters(roof.inputLengthM),
        },
        { label: pitch.label, value: pitch.value },
        { label: "Roof width", value: formatMeters(roof.widthM) },
        {
          label: "Effective coverage",
          value: formatMeters(roof.effectiveCoverageM),
        },
        { label: "Required roof sheets (saved estimate)", value: `${roof.rows} sheets × ${formatEstimatorDecimal(roof.sheetLengthM)} m each` },
        {
          label: "Sheet length",
          value: formatRoofResultMeters(roof.sheetLengthM),
        },
        {
          label: "Billing quantity",
          value: `${formatEstimatorDecimal(roof.totalLinearMeters)} linear meters`,
        },
      ],
      roundingNote: Math.abs(roof.rows * roof.sheetLengthM - roof.totalLinearMeters) > 0.000001
        ? "Lengths are displayed to three decimals; billing uses the saved total linear meters."
        : null,
    };
  });
}

export function buildPreviewPanelAudits(snapshot: CalculationSnapshot): readonly QuotationPreviewRoofAudit[] {
  const measurements = buildQuotationPreviewMeasurements({ gutterRun: 0, calculationSnapshot: snapshot });
  return [...measurements.spandrelTakeoffs, ...measurements.deckingTakeoffs].flatMap((panel) => {
    const material = snapshot.materials.find((entry) => entry.id === panel.materialId);
    const audit: QuotationPreviewRoofAudit = {
      id: `${panel.kind}-${panel.id}`, label: panel.label, materialName: panel.materialName, selectedColor: panel.selectedColor,
      metrics: [
        { label: panel.kind === "SPANDREL" ? "Combined width" : "Total deck width", value: `${formatEstimatorDecimal(panel.widthM)} m` },
        { label: "Panel length", value: `${formatEstimatorDecimal(panel.panelLengthM)} m` },
        { label: "Effective coverage", value: `${formatEstimatorDecimal(panel.effectiveCoverageM)} m` },
        { label: "Required panels", value: `${panel.panelCount} panels` },
        { label: "Billing quantity", value: `${formatEstimatorDecimal(panel.totalLinearMeters)} linear meters` },
        { label: "Unit", value: formatBillingUnit("METER") },
        { label: "Saved unit price", value: material ? `${formatCurrency(material.unitPrice)} / linear meter` : "Not recorded" },
        { label: "Calculation method", value: "Panel count from effective coverage" },
      ], roundingNote: "Panel quantities are rounded up to whole panels.",
    };
    const moulding = panel.moulding;
    if (!moulding) return [audit];
    const mouldingMaterial = snapshot.materials.find((entry) => entry.id === moulding.materialId);
    return [audit, {
      id: `moulding-${panel.id}`, label: `Moulding for ${panel.label}`, materialName: moulding.materialName, selectedColor: moulding.selectedColor,
      metrics: [
        { label: "Combined width", value: `${formatEstimatorDecimal(moulding.widthM)} m` },
        { label: "Panel length", value: `${formatEstimatorDecimal(moulding.panelLengthM)} m` },
        { label: "Calculated perimeter", value: `${formatEstimatorDecimal(moulding.perimeterM)} m` },
        { label: "Usable length per piece", value: `${formatEstimatorDecimal(moulding.usableLengthM)} m` },
        { label: "Pieces to purchase", value: `${moulding.pieceCount} pieces` },
        { label: "Unit", value: formatBillingUnit("PIECE") },
        { label: "Saved unit price", value: mouldingMaterial ? `${formatCurrency(mouldingMaterial.unitPrice)} / piece` : "Not recorded" },
        { label: "Calculation method", value: "Moulding pieces from perimeter" },
      ], roundingNote: `Moulding quantities are rounded up to whole pieces. The ${formatEstimatorDecimal(moulding.usableLengthM)} m usable length includes the lapping allowance.`,
    }];
  });
}

function mapGutterRun(
  run: FixedRunInput,
  materials: readonly EstimatorMaterial[],
  index: number,
): QuotationPreviewGutterRun {
  const material = materials.find((item) => item.id === run.materialId);
  return {
    id: run.id,
    label: run.label || `Run ${index + 1}`,
    materialName: material?.name ?? "Unknown material",
    sku: material?.sku ?? null,
    selectedColor: run.selectedColor,
    lengthM: run.lengthMm / 1000,
    quantity: run.quantity,
    installedTotalM: installedRunMeters(run.lengthMm, run.quantity),
  };
}

function resolveMaterialName(
  materials: readonly EstimatorMaterial[],
  materialId: string,
): string {
  return (
    materials.find((item) => item.id === materialId)?.name ?? "Unknown material"
  );
}

function formatMeters(value: number): string {
  return `${formatCompactNumber(value)} m`;
}

function formatRoofResultMeters(value: number): string {
  return `${formatEstimatorDecimal(value)} m`;
}
