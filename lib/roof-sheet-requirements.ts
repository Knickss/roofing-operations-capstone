import { formatEstimatorDecimal } from "./formatters";
import { formatStockUnitLabel } from "./catalog/constants";
import { isSupportedEstimatorSnapshotVersion } from "./estimator/snapshot-versions";

export function formatBillingUnit(unit?: string | null, quantity = 1): string {
  return unit === "METER" ? (quantity === 1 ? "linear meter" : "linear meters") : formatStockUnitLabel(unit, quantity);
}

/** Three input decimals in feet can produce seven decimal places in metres. */
export function formatRoofingMeters(value: number): string {
  return value.toLocaleString("en-PH", { maximumFractionDigits: 7 });
}

export interface RoofSheetBatch {
  readonly requestedLength?: number;
  readonly requestedLengthUnit?: RoofingLengthUnit;
  readonly sourceRoofId: string;
  readonly sourceRoofLabel: string;
  readonly sheetCount: number;
  readonly sheetLengthM: number;
  /** Saved billing meters, not count multiplied by the rounded display length. */
  readonly totalLinearMeters: number;
}

export interface RoofSheetSnapshot {
  readonly version: 1;
  readonly materialId: string;
  readonly selectedColor: string | null;
  readonly totalSheetCount: number;
  readonly totalLinearMeters: number;
  readonly batches: readonly RoofSheetBatch[];
}

export type RoofSheetEvidence = "ITEM_SNAPSHOT" | "SAVED_CALCULATION" | "SAVED_QUOTATION" | "MISSING";
export interface RoofSheetRequirement {
  readonly snapshot: RoofSheetSnapshot | null;
  readonly evidence: RoofSheetEvidence;
}

export interface RoofSheetLine {
  readonly materialId: string;
  readonly selectedColor?: string | null;
  readonly quantity: number;
  readonly unitTypeSnapshot?: string | null;
  readonly roofSheetSnapshot?: unknown;
  readonly material?: { readonly category?: string | null; readonly unitType?: string | null };
}

export const MAX_ROOF_SHEET_BATCHES = 1000;
export const ROOFING_LENGTH_UNITS = ["METER", "FOOT"] as const;
export type RoofingLengthUnit = (typeof ROOFING_LENGTH_UNITS)[number];
export type RoofingCut = { readonly sheetCount: number; readonly length: number; readonly lengthUnit: RoofingLengthUnit };

export function parseRoofingCuts(value: unknown): RoofingCut[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROOF_SHEET_BATCHES) {
    throw new Error(`Enter between 1 and ${MAX_ROOF_SHEET_BATCHES} sheet length groups.`);
  }
  return value.map((entry) => {
    const cut = object(entry);
    if (!cut || !count(cut.sheetCount) || !positive(cut.length) ||
        Math.round(cut.length * 1000) / 1000 !== cut.length ||
        cut.length > Number.MAX_SAFE_INTEGER / 1000 ||
        (cut.lengthUnit !== "METER" && cut.lengthUnit !== "FOOT")) {
      throw new Error("Sheet counts must be positive safe integers; lengths must be positive with at most three decimals, in metres or feet.");
    }
    return { sheetCount: cut.sheetCount, length: cut.length, lengthUnit: cut.lengthUnit };
  });
}

export function roofingCutsSnapshot(materialId: string, selectedColor: string | null, value: unknown): RoofSheetSnapshot {
  const cuts = parseRoofingCuts(value);
  const batches = cuts.map((cut, index) => {
    const sheetLengthM = cut.length * (cut.lengthUnit === "FOOT" ? 0.3048 : 1);
    return { sourceRoofId: `direct-cut-${index + 1}`, sourceRoofLabel: `Length group ${index + 1}`,
      sheetCount: cut.sheetCount, requestedLength: cut.length, requestedLengthUnit: cut.lengthUnit,
      sheetLengthM, totalLinearMeters: sheetLengthM * cut.sheetCount };
  });
  const totalSheetCount = batches.reduce((sum, batch) => sum + batch.sheetCount, 0);
  const totalLinearMeters = batches.reduce((sum, batch) => sum + batch.totalLinearMeters, 0);
  if (!Number.isSafeInteger(totalSheetCount) || !Number.isFinite(totalLinearMeters) ||
      totalLinearMeters <= 0 || totalLinearMeters > Number.MAX_SAFE_INTEGER) throw new Error("Sheet totals are too large.");
  return { version: 1, materialId, selectedColor, totalSheetCount, totalLinearMeters, batches };
}
const meterTolerance = 0.000001;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const count = (value: unknown): value is number => positive(value) && Number.isSafeInteger(value);
const label = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
export const normalizeRoofColor = (value?: string | null) => value?.trim().replace(/\s+/g, " ").toLocaleLowerCase() ?? "";
export const roofMetersAgree = (left: number, right: number) =>
  Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= meterTolerance;
const lineUnit = (line: RoofSheetLine) => line.unitTypeSnapshot ?? line.material?.unitType;

/** Closed, copied JSON boundary. Only meter-priced lines can carry roof sheets. */
export function parseRoofSheetSnapshot(value: unknown, line: RoofSheetLine): RoofSheetSnapshot | null {
  const saved = object(value);
  if (!saved || saved.version !== 1 || lineUnit(line) !== "METER" ||
      !label(saved.materialId, 128) || saved.materialId !== line.materialId ||
      !(saved.selectedColor === null || label(saved.selectedColor, 100)) ||
      normalizeRoofColor(saved.selectedColor as string | null) !== normalizeRoofColor(line.selectedColor) ||
      !count(saved.totalSheetCount) || !positive(saved.totalLinearMeters) ||
      !roofMetersAgree(saved.totalLinearMeters, line.quantity) || !Array.isArray(saved.batches) ||
      !saved.batches.length || saved.batches.length > MAX_ROOF_SHEET_BATCHES) return null;
  const batches: RoofSheetBatch[] = [];
  const sources = new Set<string>();
  for (const entry of saved.batches) {
    const batch = object(entry);
    if (!batch || !label(batch.sourceRoofId, 128) || !label(batch.sourceRoofLabel, 200) ||
        sources.has(batch.sourceRoofId) || !count(batch.sheetCount) || !positive(batch.sheetLengthM) ||
        !positive(batch.totalLinearMeters)) return null;
    // Both length and TLM were independently rounded to 3 decimals by the estimator.
    // This permits the documented 14 × 6.928 / 96.995 case, without accepting conflicts.
    if (Math.abs(batch.sheetCount * batch.sheetLengthM - batch.totalLinearMeters) >
        (batch.sheetCount + 1) * 0.0005 + meterTolerance) return null;
    sources.add(batch.sourceRoofId);
    const requested = batch.requestedLength !== undefined || batch.requestedLengthUnit !== undefined;
    if (requested) {
      try {
        const [cut] = parseRoofingCuts([{ sheetCount: batch.sheetCount, length: batch.requestedLength, lengthUnit: batch.requestedLengthUnit }]);
        const meters = cut.length * (cut.lengthUnit === "FOOT" ? 0.3048 : 1);
        if (!roofMetersAgree(meters, batch.sheetLengthM) || !roofMetersAgree(meters * cut.sheetCount, batch.totalLinearMeters)) return null;
      } catch { return null; }
    }
    batches.push({ sourceRoofId: batch.sourceRoofId, sourceRoofLabel: batch.sourceRoofLabel,
      sheetCount: batch.sheetCount, sheetLengthM: batch.sheetLengthM, totalLinearMeters: batch.totalLinearMeters,
      ...(requested ? { requestedLength: batch.requestedLength as number, requestedLengthUnit: batch.requestedLengthUnit as RoofingLengthUnit } : {}) });
  }
  const totalCount = batches.reduce((sum, batch) => sum + batch.sheetCount, 0);
  if (!Number.isSafeInteger(totalCount) || totalCount !== saved.totalSheetCount ||
      !roofMetersAgree(batches.reduce((sum, batch) => sum + batch.totalLinearMeters, 0), saved.totalLinearMeters)) return null;
  return { version: 1, materialId: saved.materialId, selectedColor: saved.selectedColor as string | null,
    totalSheetCount: saved.totalSheetCount, totalLinearMeters: saved.totalLinearMeters, batches };
}

/** Supports known plural snapshots and the original singular roofResult. */
export function savedRoofResults(value: unknown): readonly Record<string, unknown>[] {
  const saved = object(value);
  if (!saved || !isSupportedEstimatorSnapshotVersion(saved.snapshotVersion)) return [];
  const results = Array.isArray(saved.roofResults) && saved.roofResults.length
    ? saved.roofResults : saved.roofResult ? [saved.roofResult] : [];
  if (results.length > MAX_ROOF_SHEET_BATCHES || results.some((entry) => !object(entry))) return [];
  return results as Record<string, unknown>[];
}

export function resolveQuotationRoofSheets(line: RoofSheetLine, calculation?: unknown, siblings?: readonly RoofSheetLine[]): RoofSheetRequirement | null {
  const snapshot = parseRoofSheetSnapshot(line.roofSheetSnapshot, line);
  if (snapshot) return { snapshot, evidence: "ITEM_SNAPSHOT" };
  if (lineUnit(line) !== "METER") return null;
  // One saved takeoff group cannot be allocated between several legacy lines.
  if (siblings && siblings.filter((item) => item.materialId === line.materialId &&
      normalizeRoofColor(item.selectedColor) === normalizeRoofColor(line.selectedColor) && lineUnit(item) === "METER").length > 1) {
    const knownRoof = resolveQuotationRoofSheets(line, calculation);
    return knownRoof ? { snapshot: null, evidence: "MISSING" } : null;
  }
  const roofs = savedRoofResults(calculation).filter((roof) => roof.materialId === line.materialId &&
    (roof.selectedColor == null || typeof roof.selectedColor === "string") &&
    normalizeRoofColor(roof.selectedColor as string | null) === normalizeRoofColor(line.selectedColor));
  if (roofs.length) {
    const candidate = parseRoofSheetSnapshot({ version: 1, materialId: line.materialId,
      selectedColor: line.selectedColor ?? null, totalSheetCount: roofs.reduce((sum, roof) => sum + Number(roof.rows), 0),
      totalLinearMeters: roofs.reduce((sum, roof) => sum + Number(roof.totalLinearMeters), 0),
      batches: roofs.map((roof, index) => ({ sourceRoofId: roof.id || `legacy-roof-${index + 1}`,
        sourceRoofLabel: roof.label || `Roof takeoff ${index + 1}`, sheetCount: roof.rows,
        sheetLengthM: roof.sheetLengthM, totalLinearMeters: roof.totalLinearMeters })) }, line);
    if (candidate) return { snapshot: candidate, evidence: "SAVED_CALCULATION" };
  }
  const saved = object(calculation);
  const savedMaterials = saved && isSupportedEstimatorSnapshotVersion(saved.snapshotVersion) && Array.isArray(saved.materials)
    && saved.materials.length <= MAX_ROOF_SHEET_BATCHES ? saved.materials : [];
  const savedRoof = savedMaterials.some((entry) => {
    const material = object(entry);
    return material?.id === line.materialId && material.category === "ROOFING" && material.unitType === "METER";
  });
  return roofs.length || savedRoof || line.material?.category === "ROOFING" || line.roofSheetSnapshot != null
    ? { snapshot: null, evidence: "MISSING" } : null;
}

export function resolveSaleRoofSheets(line: RoofSheetLine, quotation?: {
  readonly calculationSnapshot?: unknown;
  readonly items?: readonly RoofSheetLine[];
} | null): RoofSheetRequirement | null {
  const snapshot = parseRoofSheetSnapshot(line.roofSheetSnapshot, line);
  if (snapshot) return { snapshot, evidence: "ITEM_SNAPSHOT" };
  if (lineUnit(line) !== "METER") return null;
  const sameIdentity = quotation?.items?.filter((item) => item.materialId === line.materialId &&
    normalizeRoofColor(item.selectedColor) === normalizeRoofColor(line.selectedColor)) ?? [];
  const candidates = sameIdentity.filter((item) =>
    lineUnit(item) === lineUnit(line) && roofMetersAgree(item.quantity, line.quantity));
  if (candidates.length === 1) {
    const requirement = resolveQuotationRoofSheets(candidates[0], quotation?.calculationSnapshot, quotation?.items);
    if (requirement?.snapshot) return { snapshot: requirement.snapshot, evidence: "SAVED_QUOTATION" };
    if (requirement) return requirement;
  }
  const isRoof = resolveQuotationRoofSheets(line, quotation?.calculationSnapshot);
  return isRoof || sameIdentity.some((item) => item.material?.category === "ROOFING")
    ? { snapshot: null, evidence: "MISSING" } : null;
}

export function formatRoofSheetBatch(batch: RoofSheetBatch): string {
  if (batch.requestedLength !== undefined) return `${formatEstimatorDecimal(batch.sheetCount)} × ${formatEstimatorDecimal(batch.requestedLength)} ${batch.requestedLengthUnit === "FOOT" ? "ft" : "m"}`;
  return `${formatEstimatorDecimal(batch.sheetCount)} × ${formatEstimatorDecimal(batch.sheetLengthM)} m`;
}

export function formatRoofSheetRequirement(requirement: RoofSheetRequirement, billingQuantity: number) {
  const snapshot = requirement.snapshot;
  const meters = snapshot?.totalLinearMeters ?? billingQuantity;
  return {
    physicalQuantityText: snapshot ? `${formatEstimatorDecimal(snapshot.totalSheetCount)} ${snapshot.totalSheetCount === 1 ? "sheet" : "sheets"}` : null,
    batches: snapshot?.batches ?? [],
    lengthText: snapshot?.batches.map(formatRoofSheetBatch).join("; ") ?? null,
    billingQuantityText: `${formatRoofingMeters(meters)} ${formatBillingUnit("METER", meters)} billed`,
    evidenceText: requirement.evidence === "MISSING" ? "Sheet details not recorded" :
      requirement.evidence === "SAVED_QUOTATION" ? "Sheet details sourced from the saved quotation" : null,
    roundingText: snapshot?.batches.some((batch) => !roofMetersAgree(batch.sheetCount * batch.sheetLengthM, batch.totalLinearMeters))
      ? "Lengths are displayed to three decimals; billing uses the saved total linear meters." : null,
  };
}

/** Audit previews are bounded; full snapshots belong in collection digests. */
export function roofSheetAuditPreview(snapshot: RoofSheetSnapshot | null | undefined) {
  if (!snapshot) return {};
  return { roofSheets: { totalSheetCount: snapshot.totalSheetCount, totalLinearMeters: snapshot.totalLinearMeters,
    batchCount: snapshot.batches.length, batchesPreview: snapshot.batches.slice(0, 3).map((batch) => ({ ...batch,
      sourceRoofId: Array.from(batch.sourceRoofId).slice(0, 64).join(""),
      sourceRoofLabel: Array.from(batch.sourceRoofLabel).slice(0, 40).join(""),
    })) } };
}
