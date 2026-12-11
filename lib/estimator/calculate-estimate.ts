import { minimumQuantityIssues } from "@/lib/catalog/sale-minimum";
import {
  isFixedRunEligibleMaterial,
  isManualAddOnCategory,
  isManualAddOnUnitType,
  isSpandrelPanelEligibleMaterial,
  isDeckingPanelEligibleMaterial,
  isSpandrelMouldingEligibleMaterial,
} from "../catalog/constants";
import { firstFitDecreasing } from "./ffd";
import { preprocessRuns } from "./preprocess-runs";
import { calculateRoofTakeoff } from "./roof-takeoff";
import { normalizeRoofColor, parseRoofSheetSnapshot } from "../roof-sheet-requirements";
import { roundMoney } from "../sales/money";
import { assertEstimatorWorkload } from "./workload";
import { calculateMouldingDimensions, calculatePanelDimensions } from "./panel-precision";
import { panelRequirementSnapshot, parsePanelRequirementSnapshot } from "../panel-requirements";
import { commercialLineIdentity, commercialLineTotals, createCommercialSourceSnapshot, isSnapshotText } from "./commercial-source";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import {
  ESTIMATOR_ALGORITHM,
  ESTIMATOR_ALGORITHM_VERSION,
  ESTIMATOR_SNAPSHOT_VERSION,
  EstimatorValidationError,
  type NextCalculationSnapshot,
  type CommercialLine,
  type ContingencyInput,
  type EstimateInput,
  type EstimatorCalculationResult,
  type EstimatorMaterial,
  type EstimatorValidationIssue,
  type EstimatorWarning,
  type FixedRunInput,
  type GroupPlan,
  type ManualAddOnInput,
  type RoofInput,
  type RoofResult,
  type SpandrelInput,
  type SpandrelResult,
  type SpandrelMouldingResult,
  type DeckingInput,
  type DeckingResult,
  type PanelTakeoffResult,
} from "./types";

interface RunGroup {
  key: string;
  material: EstimatorMaterial;
  selectedColor?: string;
  runs: FixedRunInput[];
}

function normalizeColorValue(color?: string): string {
  return normalizeRoofColor(color);
}

export function estimatorGroupKey(
  materialId: string,
  selectedColor?: string,
): string {
  return `${materialId}::${encodeURIComponent(normalizeColorValue(selectedColor))}`;
}

export function manualAddOnLineKey(
  materialId: string,
  selectedColor?: string,
): string {
  return `addon::${estimatorGroupKey(materialId, selectedColor)}`;
}

function resolveSelectedColor(
  material: EstimatorMaterial,
  selectedColor: string | undefined,
  field: string,
  runId?: string,
  allowUnlistedColor = true,
): string | undefined {
  const normalized = normalizeColorValue(selectedColor);
  const allowed = material.allowedColors
    .map((color) => ({
      display: color.trim().replace(/\s+/g, " "),
      normalized: normalizeColorValue(color),
    }))
    .filter((color) => color.normalized.length > 0);

  if (allowed.length > 0 || (!allowUnlistedColor && normalized.length > 0)) {
    const match = allowed.find((color) => color.normalized === normalized);
    if (!match) {
      throw new EstimatorValidationError({
        code: "COLOR_NOT_ALLOWED",
        field,
        runId,
        materialId: material.id,
        message: `Select an allowed color for ${material.name}.`,
      });
    }
    return match.display;
  }

  return normalized.length > 0
    ? selectedColor?.trim().replace(/\s+/g, " ")
    : undefined;
}

function copyMaterial(material: EstimatorMaterial): EstimatorMaterial {
  return Object.freeze({
    id: material.id,
    name: material.name,
    sku: material.sku,
    ...(material.minimumSaleQuantity == null ? {} : { minimumSaleQuantity: material.minimumSaleQuantity }),
    ...(material.maximumSaleQuantity == null ? {} : { maximumSaleQuantity: material.maximumSaleQuantity }),
    unitPrice: material.unitPrice,
    unitType: material.unitType,
    category: material.category,
    availability: material.availability,
    effectiveCoverage: material.effectiveCoverage,
    allowedColors: Object.freeze([...material.allowedColors]),
    profile: material.profile,
    widthMm: material.widthMm,
    thicknessMm: material.thicknessMm,
    materialType: material.materialType,
    finish: material.finish,
    stockLengthMm: material.stockLengthMm,
    overlapMm: material.overlapMm,
    minimumReusableOffcutMm: material.minimumReusableOffcutMm,
    ...(material.mouldingUsableLengthMm == null ? {} : { mouldingUsableLengthMm: material.mouldingUsableLengthMm }),
    ffdEligible: material.ffdEligible,
  });
}

function copyRun(
  run: FixedRunInput,
  selectedColor?: string,
): FixedRunInput {
  return Object.freeze({
    id: run.id,
    label: run.label,
    materialId: run.materialId,
    lengthMm: run.lengthMm,
    quantity: run.quantity,
    selectedColor,
  });
}

function copyContingency(
  contingency: ContingencyInput,
  selectedColor?: string,
): ContingencyInput {
  return Object.freeze({
    materialId: contingency.materialId,
    selectedColor,
    extraStockPieces: contingency.extraStockPieces,
    reason: contingency.reason?.trim() || undefined,
  });
}

function copyManualAddOn(
  addOn: ManualAddOnInput,
  selectedColor?: string,
): ManualAddOnInput {
  return Object.freeze({
    id: addOn.id,
    materialId: addOn.materialId,
    quantity: addOn.quantity,
    selectedColor,
  });
}

function validateReferencedMaterial(
  material: EstimatorMaterial,
  expectedUnitType: "METER" | "PIECE",
): void {
  const issues: EstimatorValidationIssue[] = [];

  if (material.availability !== "AVAILABLE") {
    issues.push({
      code: "MATERIAL_UNAVAILABLE",
      materialId: material.id,
      message: `${material.name} is unavailable and cannot be estimated.`,
    });
  }
  if (!Number.isFinite(material.unitPrice) || material.unitPrice <= 0) {
    issues.push({
      code: "INVALID_UNIT_PRICE",
      field: "material.unitPrice",
      materialId: material.id,
      message: `${material.name} requires a positive finite catalog unit price.`,
    });
  }
  if (material.unitType !== expectedUnitType) {
    issues.push({
      code: "INVALID_UNIT_TYPE",
      field: "material.unitType",
      materialId: material.id,
      message: `${material.name} must use the ${expectedUnitType} unit type for this calculation.`,
    });
  }

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

function requireMaterial(
  materialById: ReadonlyMap<string, EstimatorMaterial>,
  materialId: string,
  field: string,
  runId?: string,
): EstimatorMaterial {
  const material = materialById.get(materialId);
  if (!material) {
    throw new EstimatorValidationError({
      code: "STALE_MATERIAL",
      field,
      runId,
      materialId,
      message: `Material "${materialId}" no longer exists in the catalog.`,
    });
  }
  return material;
}

function addCommercialLine(
  linesByKey: Map<string, CommercialLine>,
  line: CommercialLine,
): void {
  const existing = linesByKey.get(line.key);
  if (!existing) {
    linesByKey.set(line.key, Object.freeze(line));
    return;
  }

  if (
    existing.materialId !== line.materialId ||
    existing.source !== line.source ||
    normalizeColorValue(existing.selectedColor) !==
      normalizeColorValue(line.selectedColor) ||
    existing.unitType !== line.unitType ||
    existing.unitPrice !== line.unitPrice
  ) {
    throw new EstimatorValidationError({
      code: "INCOMPATIBLE_COMMERCIAL_LINE_MERGE",
      materialId: line.materialId,
      message: `Commercial line key "${line.key}" refers to incompatible material data.`,
    });
  }

  const panelSnapshot = existing.panelRequirementSnapshot && line.panelRequirementSnapshot ? {
    ...existing.panelRequirementSnapshot,
    totalPanelCount: existing.panelRequirementSnapshot.totalPanelCount + line.panelRequirementSnapshot.totalPanelCount,
    totalLinearMeters: (Math.round(existing.quantity * 1000) + Math.round(line.quantity * 1000)) / 1000,
    batches: [...existing.panelRequirementSnapshot.batches, ...line.panelRequirementSnapshot.batches],
  } : undefined;
  const sourceIds = [...(existing.commercialSourceSnapshot?.sourceTakeoffIds ?? []),
    ...(line.commercialSourceSnapshot?.sourceTakeoffIds ?? [])];

  linesByKey.set(
    line.key,
    Object.freeze({
      ...existing,
      quantity: panelSnapshot?.totalLinearMeters ?? existing.quantity + line.quantity,
      subtotal: roundMoney(existing.subtotal + line.subtotal),
      roofSheetSnapshot: existing.roofSheetSnapshot && line.roofSheetSnapshot ? {
        ...existing.roofSheetSnapshot,
        totalSheetCount: existing.roofSheetSnapshot.totalSheetCount + line.roofSheetSnapshot.totalSheetCount,
        totalLinearMeters: existing.quantity + line.quantity,
        batches: [...existing.roofSheetSnapshot.batches, ...line.roofSheetSnapshot.batches],
      } : undefined,
      ...(panelSnapshot ? { panelRequirementSnapshot: panelSnapshot } : {}),
      commercialSourceSnapshot: createCommercialSourceSnapshot(line.source, line.materialId, line.selectedColor ?? null, sourceIds),
      // New panel/moulding lines carry no gutter optimization quantities.
      ...(panelSnapshot || line.source === "SPANDREL_MOULDING" ? {} : {
        algorithmicQuantity: (existing.algorithmicQuantity ?? 0) + (line.algorithmicQuantity ?? 0),
        contingencyQuantity: (existing.contingencyQuantity ?? 0) + (line.contingencyQuantity ?? 0),
      }),
    }),
  );
}

function validateManualAddOnMaterial(material: EstimatorMaterial): void {
  const issues: EstimatorValidationIssue[] = [];

  if (material.availability !== "AVAILABLE") {
    issues.push({
      code: "MATERIAL_UNAVAILABLE",
      materialId: material.id,
      message: `${material.name} is unavailable and cannot be estimated.`,
    });
  }
  if (!Number.isFinite(material.unitPrice) || material.unitPrice <= 0) {
    issues.push({
      code: "INVALID_UNIT_PRICE",
      field: "material.unitPrice",
      materialId: material.id,
      message: `${material.name} requires a positive finite catalog unit price.`,
    });
  }
  if (!isManualAddOnCategory(material.category)) {
    issues.push({
      code: "INVALID_ADD_ON_CATEGORY",
      field: "material.category",
      materialId: material.id,
      message: `${material.name} is not a hardware, insulation, structural, or spandrel add-on.`,
    });
  }
  if (!isManualAddOnUnitType(material.unitType)) {
    issues.push({
      code: "INVALID_UNIT_TYPE",
      field: "material.unitType",
      materialId: material.id,
      message: `${material.name} must be sold by piece or box to be added manually.`,
    });
  }

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

function validateManualAddOnIdentity(
  addOns: readonly ManualAddOnInput[],
): void {
  const issues: EstimatorValidationIssue[] = [];
  const seenIds = new Set<string>();

  addOns.forEach((addOn, index) => {
    const field = `manualAddOns[${index}].id`;
    if (!addOn.id.trim()) {
      issues.push({
        code: "MISSING_ADD_ON_ID",
        field,
        message: "Every manual add-on requires an ID.",
      });
    } else if (seenIds.has(addOn.id)) {
      issues.push({
        code: "DUPLICATE_ADD_ON_ID",
        field,
        message: `Manual add-on ID "${addOn.id}" must be unique.`,
      });
    }
    seenIds.add(addOn.id);
  });

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

function validateRunIdentity(runs: readonly FixedRunInput[]): void {
  const issues: EstimatorValidationIssue[] = [];
  const seenIds = new Set<string>();

  runs.forEach((run) => {
    if (!run.id.trim()) {
      issues.push({
        code: "MISSING_RUN_ID",
        field: "id",
        message: "Every required run requires an ID.",
      });
    } else if (seenIds.has(run.id)) {
      issues.push({
        code: "DUPLICATE_RUN_ID",
        field: "id",
        runId: run.id,
        message: `Required run ID "${run.id}" must be unique.`,
      });
    }
    seenIds.add(run.id);

    if (!run.label.trim()) {
      issues.push({
        code: "MISSING_RUN_LABEL",
        field: "label",
        runId: run.id,
        message: `Required run "${run.id}" requires a label.`,
      });
    }
  });

  if (issues.length > 0) {
    throw new EstimatorValidationError(issues);
  }
}

export function calculateEstimate(
  input: EstimateInput,
): EstimatorCalculationResult {
  assertEstimatorWorkload(input, input.materials);
  const materialById = new Map<string, EstimatorMaterial>();
  const duplicateMaterialIssues: EstimatorValidationIssue[] = [];

  input.materials.forEach((sourceMaterial) => {
    if (materialById.has(sourceMaterial.id)) {
      duplicateMaterialIssues.push({
        code: "DUPLICATE_MATERIAL_ID",
        field: "materials",
        materialId: sourceMaterial.id,
        message: `Material ID "${sourceMaterial.id}" appears more than once.`,
      });
    }
    materialById.set(sourceMaterial.id, copyMaterial(sourceMaterial));
  });
  if (duplicateMaterialIssues.length > 0) {
    throw new EstimatorValidationError(duplicateMaterialIssues);
  }

  const fixedRuns = input.fixedRuns ?? [];
  validateRunIdentity(fixedRuns);

  const referencedMaterials = new Map<string, EstimatorMaterial>();
  const normalizedRuns: FixedRunInput[] = [];
  const warnings: EstimatorWarning[] = [];
  const linesByKey = new Map<string, CommercialLine>();
  const roofResults: RoofResult[] = [];
  const frozenRoofTakeoffs: RoofInput[] = [];
  const roofTakeoffIds = new Set<string>();
  const frozenSpandrelTakeoffs: SpandrelInput[] = [];
  const frozenDeckingTakeoffs: DeckingInput[] = [];
  const spandrelResults: SpandrelResult[] = [];
  const deckingResults: DeckingResult[] = [];
  const mouldingResults: SpandrelMouldingResult[] = [];

  (input.roofTakeoffs ?? []).forEach((sourceRoof, index) => {
    const field = `roofTakeoffs[${index}]`;
    if (!sourceRoof.id.trim()) {
      throw new EstimatorValidationError({
        code: "MISSING_ROOF_ID",
        field: `${field}.id`,
        message: "Every roof takeoff requires an ID.",
      });
    }
    if (roofTakeoffIds.has(sourceRoof.id)) {
      throw new EstimatorValidationError({
        code: "DUPLICATE_ROOF_ID",
        field: `${field}.id`,
        message: `Roof takeoff ID "${sourceRoof.id}" must be unique.`,
      });
    }
    roofTakeoffIds.add(sourceRoof.id);
    const material = requireMaterial(
      materialById,
      sourceRoof.materialId,
      `${field}.materialId`,
    );
    validateReferencedMaterial(material, "METER");
    if (material.category !== "ROOFING") {
      throw new EstimatorValidationError({
        code: "INVALID_ROOF_MATERIAL",
        field: `${field}.materialId`,
        materialId: material.id,
        message: `${material.name} is not a roofing material.`,
      });
    }
    const selectedColor = resolveSelectedColor(
      material,
      sourceRoof.selectedColor,
      `${field}.selectedColor`,
    );
    const frozenRoofTakeoff = Object.freeze({
      id: sourceRoof.id,
      label: sourceRoof.label.trim() || `Roof takeoff ${index + 1}`,
      materialId: sourceRoof.materialId,
      widthM: sourceRoof.widthM,
      lengthM: sourceRoof.lengthM,
      pitchDegrees: sourceRoof.pitchDegrees,
      lengthMode: sourceRoof.lengthMode,
      selectedColor,
    });
    const roofResult = Object.freeze({
      ...calculateRoofTakeoff(frozenRoofTakeoff, material),
      id: frozenRoofTakeoff.id,
      label: frozenRoofTakeoff.label,
    });
    frozenRoofTakeoffs.push(frozenRoofTakeoff);
    roofResults.push(roofResult);
    referencedMaterials.set(material.id, material);
    const subtotal = roundMoney(
      roofResult.totalLinearMeters * material.unitPrice,
    );
    addCommercialLine(linesByKey, {
      key: estimatorGroupKey(material.id, selectedColor),
      materialId: material.id,
      materialName: material.name,
      sku: material.sku,
      selectedColor,
      source: "ROOF_TAKEOFF",
      commercialSourceSnapshot: createCommercialSourceSnapshot("ROOF_TAKEOFF", material.id, selectedColor ?? null, [roofResult.id]),
      unitType: material.unitType,
      quantity: roofResult.totalLinearMeters,
      roofSheetSnapshot: {
        version: 1, materialId: material.id, selectedColor: selectedColor ?? null,
        totalSheetCount: roofResult.rows, totalLinearMeters: roofResult.totalLinearMeters,
        batches: [{ sourceRoofId: roofResult.id, sourceRoofLabel: roofResult.label,
          sheetCount: roofResult.rows, sheetLengthM: roofResult.sheetLengthM,
          totalLinearMeters: roofResult.totalLinearMeters }],
      },
      unitPrice: material.unitPrice,
      subtotal,
    });
  });

  function addPanelTakeoffs(takeoffs: readonly (SpandrelInput | DeckingInput)[], kind: "SPANDREL" | "DECKING") {
    const section = kind === "SPANDREL" ? "spandrelTakeoffs" : "deckingTakeoffs";
    const ids = new Set<string>();
    takeoffs.forEach((takeoff, index) => {
      const field = `${section}[${index}]`;
      if (takeoff.kind !== kind || !isSnapshotText(takeoff.id, limits.id) || ids.has(takeoff.id) ||
          !isSnapshotText(takeoff.label, limits.label)) {
        throw new EstimatorValidationError({ code: "INVALID_PANEL_IDENTITY", field,
          message: "Panel takeoffs require the matching kind, a unique nonblank ID, and a readable label." });
      }
      ids.add(takeoff.id);
      const material = requireMaterial(materialById, takeoff.materialId, `${field}.materialId`);
      validateReferencedMaterial(material, "METER");
      const eligible = kind === "SPANDREL" ? isSpandrelPanelEligibleMaterial(material) : isDeckingPanelEligibleMaterial(material);
      if (!eligible) throw new EstimatorValidationError({ code: "INVALID_PANEL_MATERIAL", field: `${field}.materialId`,
        materialId: material.id, message: `${material.name} is not eligible for ${kind.toLowerCase()} panel estimation.` });
      const selectedColor = resolveSelectedColor(material, takeoff.selectedColor, `${field}.selectedColor`, undefined, false);
      const dimensions = calculatePanelDimensions(takeoff.widthM, takeoff.panelLengthM, material.effectiveCoverage as number);
      const baseInput = { id: takeoff.id, label: takeoff.label.trim(), materialId: material.id,
        selectedColor, widthM: dimensions.widthM, panelLengthM: dimensions.panelLengthM };
      const result: PanelTakeoffResult = Object.freeze({ kind, ...baseInput, ...dimensions, calculationMethod: "PANEL_COVERAGE_CEILING" });
      const source = kind === "SPANDREL" ? "SPANDREL_TAKEOFF" : "DECKING_TAKEOFF";
      addCommercialLine(linesByKey, {
        key: commercialLineIdentity(source, material.id, selectedColor),
        materialId: material.id, materialName: material.name, sku: material.sku, selectedColor,
        source, unitType: material.unitType, quantity: result.totalLinearMeters, unitPrice: material.unitPrice,
        subtotal: roundMoney(result.totalLinearMeters * material.unitPrice),
        panelRequirementSnapshot: panelRequirementSnapshot([result]),
        commercialSourceSnapshot: createCommercialSourceSnapshot(source, material.id, selectedColor ?? null, [result.id]),
      });
      referencedMaterials.set(material.id, material);
      if (result.kind === "DECKING") {
        if ("moulding" in takeoff) throw new EstimatorValidationError({ code: "INVALID_MOULDING_SELECTION", field,
          message: "Mouldings must belong to a spandrel takeoff." });
        deckingResults.push(result);
        frozenDeckingTakeoffs.push(Object.freeze({ kind: "DECKING", ...baseInput }));
        return;
      }
      spandrelResults.push(result);
      const selection = takeoff.kind === "SPANDREL" ? takeoff.moulding : undefined;
      let moulding: SpandrelInput["moulding"];
      if (selection) {
        const mouldingMaterial = requireMaterial(materialById, selection.materialId, `${field}.moulding.materialId`);
        validateReferencedMaterial(mouldingMaterial, "PIECE");
        if (!isSpandrelMouldingEligibleMaterial(mouldingMaterial)) {
          throw new EstimatorValidationError({ code: "INVALID_MOULDING_MATERIAL", field: `${field}.moulding.materialId`,
            materialId: mouldingMaterial.id, message: `${mouldingMaterial.name} is not an eligible spandrel moulding.` });
        }
        const mouldingColor = resolveSelectedColor(mouldingMaterial, selection.selectedColor, `${field}.moulding.selectedColor`, undefined, false);
        moulding = Object.freeze({ materialId: mouldingMaterial.id, selectedColor: mouldingColor });
        const mouldingResult: SpandrelMouldingResult = Object.freeze({
          calculationMethod: "PERIMETER_PIECE_CEILING", sourceTakeoffId: result.id, sourceTakeoffLabel: result.label,
          materialId: mouldingMaterial.id, selectedColor: mouldingColor,
          ...calculateMouldingDimensions(result.widthM, result.panelLengthM, mouldingMaterial.mouldingUsableLengthMm as number),
        });
        mouldingResults.push(mouldingResult);
        referencedMaterials.set(mouldingMaterial.id, mouldingMaterial);
        addCommercialLine(linesByKey, {
          key: commercialLineIdentity("SPANDREL_MOULDING", mouldingMaterial.id, mouldingColor),
          materialId: mouldingMaterial.id, materialName: mouldingMaterial.name, sku: mouldingMaterial.sku,
          selectedColor: mouldingColor, source: "SPANDREL_MOULDING", unitType: "PIECE",
          quantity: mouldingResult.pieceCount, unitPrice: mouldingMaterial.unitPrice,
          subtotal: roundMoney(mouldingResult.pieceCount * mouldingMaterial.unitPrice),
          commercialSourceSnapshot: createCommercialSourceSnapshot("SPANDREL_MOULDING", mouldingMaterial.id, mouldingColor ?? null, [result.id]),
        });
      }
      frozenSpandrelTakeoffs.push(Object.freeze({ kind: "SPANDREL", ...baseInput, ...(moulding ? { moulding } : {}) }));
    });
  }
  addPanelTakeoffs(input.spandrelTakeoffs ?? [], "SPANDREL");
  addPanelTakeoffs(input.deckingTakeoffs ?? [], "DECKING");

  const groupsByKey = new Map<string, RunGroup>();
  fixedRuns.forEach((sourceRun) => {
    const material = requireMaterial(
      materialById,
      sourceRun.materialId,
      "fixedRuns.materialId",
      sourceRun.id,
    );
    validateReferencedMaterial(material, "PIECE");

    if (!isFixedRunEligibleMaterial(material)) {
      throw new EstimatorValidationError({
        code: "MATERIAL_NOT_FFD_ELIGIBLE",
        field: "fixedRuns.materialId",
        runId: sourceRun.id,
        materialId: material.id,
        message: `${material.name} is not eligible for gutter / flashing cutting.`,
      });
    }
    const stockLengthMm = material.stockLengthMm;
    const overlapMm = material.overlapMm;
    const minimumReusableOffcutMm = material.minimumReusableOffcutMm;
    if (
      stockLengthMm === null ||
      !Number.isSafeInteger(stockLengthMm) ||
      stockLengthMm <= 0 ||
      overlapMm === null ||
      !Number.isSafeInteger(overlapMm) ||
      overlapMm < 0 ||
      overlapMm >= stockLengthMm ||
      minimumReusableOffcutMm === null ||
      !Number.isSafeInteger(minimumReusableOffcutMm) ||
      minimumReusableOffcutMm < 0
    ) {
      throw new EstimatorValidationError({
        code: "INVALID_FFD_CATALOG_RULES",
        field: "material",
        runId: sourceRun.id,
        materialId: material.id,
        message: `${material.name} has invalid stock, overlap, or reusable-offcut rules.`,
      });
    }

    const selectedColor = resolveSelectedColor(
      material,
      sourceRun.selectedColor,
      "fixedRuns.selectedColor",
      sourceRun.id,
    );
    const key = estimatorGroupKey(material.id, selectedColor);
    const run = copyRun(sourceRun, selectedColor);
    normalizedRuns.push(run);
    const existing = groupsByKey.get(key);
    if (existing) {
      existing.runs.push(run);
    } else {
      groupsByKey.set(key, {
        key,
        material,
        selectedColor,
        runs: [run],
      });
    }
    referencedMaterials.set(material.id, material);
  });

  const contingenciesByKey = new Map<string, ContingencyInput>();
  (input.contingencies ?? []).forEach((sourceContingency) => {
    const material = requireMaterial(
      materialById,
      sourceContingency.materialId,
      "contingencies.materialId",
    );
    const selectedColor = resolveSelectedColor(
      material,
      sourceContingency.selectedColor,
      "contingencies.selectedColor",
    );
    const contingency = copyContingency(sourceContingency, selectedColor);
    const key = estimatorGroupKey(material.id, selectedColor);

    if (
      !Number.isSafeInteger(contingency.extraStockPieces) ||
      contingency.extraStockPieces < 0
    ) {
      throw new EstimatorValidationError({
        code: "INVALID_CONTINGENCY_QUANTITY",
        field: "contingencies.extraStockPieces",
        materialId: material.id,
        message: "Extra stock pieces must be a nonnegative integer.",
      });
    }
    if (!groupsByKey.has(key)) {
      throw new EstimatorValidationError({
        code: "CONTINGENCY_WITHOUT_GROUP",
        field: "contingencies",
        materialId: material.id,
        message: "Contingency must match an exact material and color run group.",
      });
    }
    if (contingenciesByKey.has(key)) {
      throw new EstimatorValidationError({
        code: "DUPLICATE_CONTINGENCY",
        field: "contingencies",
        materialId: material.id,
        message: "Only one contingency entry is allowed per material and color group.",
      });
    }
    contingenciesByKey.set(key, contingency);
  });

  const groupPlans: (GroupPlan & { readonly calculationMethod: typeof ESTIMATOR_ALGORITHM })[] = [];
  groupsByKey.forEach((group) => {
    const stockLengthMm = group.material.stockLengthMm as number;
    const overlapMm = group.material.overlapMm as number;
    const minimumReusableOffcutMm =
      group.material.minimumReusableOffcutMm as number;
    const { cuts, processedRuns } = preprocessRuns(
      group.runs,
      stockLengthMm,
      overlapMm,
    );
    const stockPieces = firstFitDecreasing(
      cuts,
      stockLengthMm,
      minimumReusableOffcutMm,
    );
    const contingency = contingenciesByKey.get(group.key);
    const extraStockPieces = contingency?.extraStockPieces ?? 0;
    const finalPieceCount = stockPieces.length + extraStockPieces;
    const reusableOffcutMm = stockPieces
      .filter((piece) => piece.remainingClassification === "REUSABLE")
      .reduce((total, piece) => total + piece.remainingLengthMm, 0);
    const scrapMm = stockPieces
      .filter((piece) => piece.remainingClassification === "SCRAP")
      .reduce((total, piece) => total + piece.remainingLengthMm, 0);
    const assignedLengthMm = cuts.reduce(
      (total, cut) => total + cut.lengthMm,
      0,
    );
    const utilization =
      stockPieces.length === 0
        ? 0
        : Math.round(
            (assignedLengthMm / (stockPieces.length * stockLengthMm)) *
              10000,
          ) / 10000;

    warnings.push({
      code: "VERIFY_OVERLAP",
      groupKey: group.key,
      materialId: group.material.id,
      message: `Verify the configured ${overlapMm} mm overlap for ${group.material.name} against the manufacturer specification.`,
    });
    cuts
      .filter((cut) => cut.lengthMm < minimumReusableOffcutMm)
      .forEach((cut) => {
        warnings.push({
          code: "SHORT_SEGMENT",
          groupKey: group.key,
          materialId: group.material.id,
          runId: cut.sourceRunId,
          message: `Run "${cut.sourceRunLabel}" contains a short ${cut.lengthMm} mm segment.`,
        });
      });
    if (extraStockPieces > 0) {
      warnings.push({
        code: "MANUAL_CONTINGENCY",
        groupKey: group.key,
        materialId: group.material.id,
        message: `${extraStockPieces} extra piece(s) were added outside the calculated minimum.`,
      });
    }

    const plan = Object.freeze({
      calculationMethod: ESTIMATOR_ALGORITHM,
      key: group.key,
      materialId: group.material.id,
      selectedColor: group.selectedColor,
      material: group.material,
      inputRuns: Object.freeze([...group.runs]),
      processedRuns,
      cuts,
      stockPieces,
      stockLengthMm,
      overlapMm,
      minimumReusableOffcutMm,
      algorithmicPieceCount: stockPieces.length,
      extraStockPieces,
      contingencyReason: contingency?.reason,
      finalPieceCount,
      reusableOffcutMm,
      scrapMm,
      utilization,
    });
    groupPlans.push(plan);

    const subtotal = roundMoney(finalPieceCount * group.material.unitPrice);
    addCommercialLine(linesByKey, {
      key: group.key,
      materialId: group.material.id,
      materialName: group.material.name,
      sku: group.material.sku,
      selectedColor: group.selectedColor,
      source: "FFD",
      commercialSourceSnapshot: createCommercialSourceSnapshot("FFD", group.material.id, group.selectedColor ?? null, group.runs.map((run) => run.id)),
      unitType: group.material.unitType,
      quantity: finalPieceCount,
      unitPrice: group.material.unitPrice,
      subtotal,
      algorithmicQuantity: stockPieces.length,
      contingencyQuantity: extraStockPieces,
    });
  });

  const manualAddOns = input.manualAddOns ?? [];
  validateManualAddOnIdentity(manualAddOns);
  const frozenManualAddOns: ManualAddOnInput[] = [];
  manualAddOns.forEach((sourceAddOn, index) => {
    const field = `manualAddOns[${index}]`;
    const material = requireMaterial(
      materialById,
      sourceAddOn.materialId,
      `${field}.materialId`,
    );
    validateManualAddOnMaterial(material);
    if (
      !Number.isSafeInteger(sourceAddOn.quantity) ||
      sourceAddOn.quantity <= 0
    ) {
      throw new EstimatorValidationError({
        code: "INVALID_ADD_ON_QUANTITY",
        field: `${field}.quantity`,
        materialId: material.id,
        message: `${material.name} quantity must be a positive whole number.`,
      });
    }
    const selectedColor = resolveSelectedColor(
      material,
      sourceAddOn.selectedColor,
      `${field}.selectedColor`,
    );
    const addOn = copyManualAddOn(sourceAddOn, selectedColor);
    frozenManualAddOns.push(addOn);
    referencedMaterials.set(material.id, material);
    const subtotal = roundMoney(addOn.quantity * material.unitPrice);
    addCommercialLine(linesByKey, {
      key: manualAddOnLineKey(material.id, selectedColor),
      materialId: material.id,
      materialName: material.name,
      sku: material.sku,
      selectedColor,
      source: "MANUAL_ADD_ON",
      commercialSourceSnapshot: createCommercialSourceSnapshot("MANUAL_ADD_ON", material.id, selectedColor ?? null, []),
      unitType: material.unitType,
      quantity: addOn.quantity,
      unitPrice: material.unitPrice,
      subtotal,
    });
  });

  const commercialLines = Object.freeze([...linesByKey.values()].map((line) => {
    if (!line.panelRequirementSnapshot) return line;
    const requirement = parsePanelRequirementSnapshot(line.panelRequirementSnapshot, { ...line, unitTypeSnapshot: line.unitType });
    if (!requirement) throw new EstimatorValidationError({ code: "INVALID_PANEL_REQUIREMENT", materialId: line.materialId,
      message: "Panel requirements must reconcile with billing meters and stay within supported bounds." });
    return Object.freeze({ ...line, panelRequirementSnapshot: requirement });
  }));
  for (const line of commercialLines) {
    if (line.source === "ROOF_TAKEOFF" && !parseRoofSheetSnapshot(line.roofSheetSnapshot, {
      ...line, unitTypeSnapshot: line.unitType,
    })) {
      throw new EstimatorValidationError({ code: "INVALID_ROOF_SHEET_REQUIREMENT", materialId: line.materialId,
        message: "Roof sheet requirements exceed the supported bounds or do not reconcile with billing meters." });
    }
  }
  const minimumIssues = minimumQuantityIssues(commercialLines, input.materials);
  if (minimumIssues.length) throw new EstimatorValidationError(minimumIssues.map((issue) => ({
    code: issue.code, materialId: issue.materialId, message: issue.message,
  })));
  const frozenRoofResults = Object.freeze(roofResults);
  const frozenRoofInputs = Object.freeze(frozenRoofTakeoffs);
  const frozenGroupPlans = Object.freeze(groupPlans);
  const frozenWarnings = Object.freeze(
    warnings.map((warning) => Object.freeze(warning)),
  );
  const frozenRuns = Object.freeze(normalizedRuns);
  const frozenContingencies = Object.freeze([
    ...contingenciesByKey.values(),
  ]);
  const frozenAddOns = Object.freeze(frozenManualAddOns);
  const frozenSpandrelInputs = Object.freeze(frozenSpandrelTakeoffs);
  const frozenDeckingInputs = Object.freeze(frozenDeckingTakeoffs);
  const frozenSpandrelResults = Object.freeze(spandrelResults);
  const frozenDeckingResults = Object.freeze(deckingResults);
  const frozenMouldingResults = Object.freeze(mouldingResults);
  const totals = commercialLineTotals(commercialLines);
  const snapshot: NextCalculationSnapshot = Object.freeze({
    snapshotVersion: ESTIMATOR_SNAPSHOT_VERSION,
    algorithm: Object.freeze({
      name: ESTIMATOR_ALGORITHM,
      version: ESTIMATOR_ALGORITHM_VERSION,
      scope: "GUTTER_GROUPS",
    }),
    materials: Object.freeze([...referencedMaterials.values()]),
    roofTakeoffs: frozenRoofInputs,
    fixedRuns: frozenRuns,
    contingencies: frozenContingencies,
    manualAddOns: frozenAddOns,
    roofResults: frozenRoofResults,
    spandrelTakeoffs: frozenSpandrelInputs,
    deckingTakeoffs: frozenDeckingInputs,
    spandrelResults: frozenSpandrelResults,
    mouldingResults: frozenMouldingResults,
    deckingResults: frozenDeckingResults,
    groupPlans: frozenGroupPlans,
    commercialLines,
    warnings: frozenWarnings,
    totals,
  });

  return Object.freeze({
    roofTakeoffs: frozenRoofResults,
    spandrelResults: frozenSpandrelResults,
    mouldingResults: frozenMouldingResults,
    deckingResults: frozenDeckingResults,
    groupPlans: frozenGroupPlans,
    commercialLines,
    warnings: frozenWarnings,
    totals,
    snapshot,
  });
}
