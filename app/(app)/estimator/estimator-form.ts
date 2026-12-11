import { calculateMouldingDimensions } from "@/lib/estimator/panel-precision";
import { minimumQuantityIssues } from "@/lib/catalog/sale-minimum";
import type {
  ContingencyInput,
  EstimatorMaterial,
  EstimatorValidationIssue,
  FixedRunInput,
  ManualAddOnInput,
  RoofInput,
  RoofLengthMode,
  SpandrelInput,
  DeckingInput,
} from "@/lib/estimator/types";
import { DEFAULT_USER_PREFERENCES, type UserPreferences } from "@/lib/user-preferences";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { estimatorNumericIssues } from "@/lib/estimator/numeric-bounds";
import {
  isFixedRunEligibleMaterial,
  isManualAddOnMaterial,
  isSpandrelPanelEligibleMaterial,
  isSpandrelMouldingEligibleMaterial,
  isDeckingPanelEligibleMaterial,
} from "@/lib/catalog/constants";

export interface RoofDraft {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly selectedColor: string;
  readonly widthM: string;
  readonly lengthM: string;
  readonly pitchDegrees: string;
  readonly lengthMode: RoofLengthMode;
}

export interface FixedRunDraft {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly selectedColor: string;
  readonly lengthM: string;
  readonly quantity: string;
}

interface PanelDraft {
  readonly id: string;
  readonly label: string;
  readonly materialId: string;
  readonly selectedColor: string;
  readonly widthM: string;
  readonly panelLengthM: string;
}

export interface SpandrelDraft extends PanelDraft {
  readonly kind: "SPANDREL";
  readonly moulding?: { readonly materialId: string; readonly selectedColor: string };
}

export interface DeckingDraft extends PanelDraft {
  readonly kind: "DECKING";
}

/** Use the same dimensional calculation for aggregate piece minimums in the editor. */
export function draftMouldingQuantities(takeoffs: readonly SpandrelDraft[], materials: ReadonlyMap<string, EstimatorMaterial>) {
  return takeoffs.flatMap((takeoff) => {
    const material = takeoff.moulding && materials.get(takeoff.moulding.materialId);
    if (!material) return [];
    try {
      return [{ materialId: material.id, quantity: calculateMouldingDimensions(Number(takeoff.widthM), Number(takeoff.panelLengthM), material.mouldingUsableLengthMm ?? NaN).pieceCount }];
    } catch { return []; } // Incomplete dimensions remain subject to the existing field validation.
  });
}

export function makeSpandrelDraft(index: number, id: string): SpandrelDraft {
  return { kind: "SPANDREL", id, label: `Spandrel takeoff ${index}`, materialId: "", selectedColor: "", widthM: "", panelLengthM: "" };
}

export function makeDeckingDraft(index: number, id: string): DeckingDraft {
  return { kind: "DECKING", id, label: `Decking takeoff ${index}`, materialId: "", selectedColor: "", widthM: "", panelLengthM: "" };
}

export interface ContingencyDraft {
  readonly extraStockPieces: string;
  /** Retained only while reading drafts saved before spare reasons were removed. */
  readonly reason?: string;
}

export interface ManualAddOnDraft {
  readonly id: string;
  readonly materialId: string;
  readonly selectedColor: string;
  readonly quantity: string;
}

export interface EstimatorRequestPayload {
  readonly roofTakeoffs: readonly RoofInput[];
  readonly spandrelTakeoffs: readonly SpandrelInput[];
  readonly deckingTakeoffs: readonly DeckingInput[];
  readonly fixedRuns: readonly FixedRunInput[];
  readonly contingencies: readonly ContingencyInput[];
  readonly manualAddOns: readonly ManualAddOnInput[];
}

export interface RunGroupDraft {
  readonly key: string;
  readonly material: EstimatorMaterial;
  readonly selectedColor?: string;
  readonly runCount: number;
}

export function makeRoofDraft(index: number, id: string, defaults: Pick<UserPreferences, "estimatorPitchDegrees" | "estimatorLengthMode"> = DEFAULT_USER_PREFERENCES): RoofDraft {
  return {
    id,
    label: `Roof takeoff ${index}`,
    materialId: "",
    selectedColor: "",
    widthM: "",
    lengthM: "",
    pitchDegrees: String(defaults.estimatorPitchDegrees),
    lengthMode: defaults.estimatorLengthMode,
  };
}

function normalizeColor(value?: string): string {
  return value?.trim().replace(/\s+/g, " ").toLocaleLowerCase() ?? "";
}

export function estimatorGroupKey(
  materialId: string,
  selectedColor?: string,
): string {
  return `${materialId}::${encodeURIComponent(normalizeColor(selectedColor))}`;
}

export function materialLabel(material: EstimatorMaterial): string {
  return material.sku
    ? `${material.name} — ${material.sku}`
    : material.name;
}

export function defaultFixedRunLabel(index: number): string {
  return `Run ${index + 1}`;
}

export function makeRunDraft(id: string): FixedRunDraft {
  return {
    id,
    label: "",
    materialId: "",
    selectedColor: "",
    lengthM: "",
    quantity: "1",
  };
}

export function makeAddOnDraft(id: string): ManualAddOnDraft {
  return {
    id,
    materialId: "",
    selectedColor: "",
    quantity: "1",
  };
}

export function deriveRunGroups(
  runs: readonly FixedRunDraft[],
  materialById: ReadonlyMap<string, EstimatorMaterial>,
): readonly RunGroupDraft[] {
  const groups = new Map<string, RunGroupDraft>();

  runs.forEach((run) => {
    const material = materialById.get(run.materialId);
    if (!material) return;

    const selectedColor = run.selectedColor.trim() || undefined;
    const key = estimatorGroupKey(material.id, selectedColor);
    const existing = groups.get(key);
    groups.set(key, {
      key,
      material,
      selectedColor,
      runCount: (existing?.runCount ?? 0) + 1,
    });
  });

  return [...groups.values()];
}

export function buildEstimatorRequest({
  roofTakeoffs,
  spandrelTakeoffs = [],
  deckingTakeoffs = [],
  runs,
  groups,
  contingencies,
  addOns,
  materialById,
  allowManualOnlyRevision = false,
}: {
  readonly roofTakeoffs: readonly RoofDraft[];
  readonly spandrelTakeoffs?: readonly SpandrelDraft[];
  readonly deckingTakeoffs?: readonly DeckingDraft[];
  readonly runs: readonly FixedRunDraft[];
  readonly groups: readonly RunGroupDraft[];
  readonly contingencies: Readonly<Record<string, ContingencyDraft>>;
  readonly addOns: readonly ManualAddOnDraft[];
  readonly materialById: ReadonlyMap<string, EstimatorMaterial>;
  readonly allowManualOnlyRevision?: boolean;
}):
  | { readonly ok: true; readonly payload: EstimatorRequestPayload }
  | { readonly ok: false; readonly issues: readonly EstimatorValidationIssue[] } {
  const issues: EstimatorValidationIssue[] = [];
  function checkPanelSelection(materialId: string, selectedColor: string, field: string, moulding = false, decking = false) {
    const material = materialById.get(materialId);
    const eligible = material && (moulding ? isSpandrelMouldingEligibleMaterial(material)
      : decking ? isDeckingPanelEligibleMaterial(material) : isSpandrelPanelEligibleMaterial(material));
    if (!eligible || material.availability === "UNAVAILABLE") {
      issues.push({ code: "INVALID_PANEL_MATERIAL", field: `${field}.materialId`, message: `Select an available, eligible ${moulding ? "moulding" : "panel"} product.` });
    }
    if (material && (material.allowedColors.length > 0
      ? !material.allowedColors.some((color) => normalizeColor(color) === normalizeColor(selectedColor))
      : Boolean(selectedColor.trim()))) {
      issues.push({ code: "INVALID_PANEL_COLOR", field: `${field}.selectedColor`, materialId, message: `Select a catalog-listed color for ${material.name}.` });
    }
  }
  const spandrelInputs: SpandrelInput[] = spandrelTakeoffs.map((panel, index) => {
    const field = `spandrelTakeoffs[${index}]`;
    checkPanelSelection(panel.materialId, panel.selectedColor, field);
    if (panel.moulding) checkPanelSelection(panel.moulding.materialId, panel.moulding.selectedColor, `${field}.moulding`, true);
    return { kind: "SPANDREL", id: panel.id, label: panel.label.trim() || `Spandrel takeoff ${index + 1}`,
      materialId: panel.materialId, selectedColor: panel.selectedColor.trim() || undefined,
      widthM: Number(panel.widthM), panelLengthM: Number(panel.panelLengthM),
      ...(panel.moulding ? { moulding: { materialId: panel.moulding.materialId, selectedColor: panel.moulding.selectedColor.trim() || undefined } } : {}) };
  });
  const deckingInputs: DeckingInput[] = deckingTakeoffs.map((panel, index) => {
    checkPanelSelection(panel.materialId, panel.selectedColor, `deckingTakeoffs[${index}]`, false, true);
    return { kind: "DECKING", id: panel.id, label: panel.label.trim() || `Decking takeoff ${index + 1}`,
      materialId: panel.materialId, selectedColor: panel.selectedColor.trim() || undefined,
      widthM: Number(panel.widthM), panelLengthM: Number(panel.panelLengthM) };
  });
  const roofInputs: RoofInput[] = roofTakeoffs.flatMap((roof, index) => {
    const field = `roofTakeoffs[${index}]`;
    const material = materialById.get(roof.materialId);
    const widthM = Number(roof.widthM);
    const lengthM = Number(roof.lengthM);
    const pitchDegrees =
      roof.lengthMode === "HORIZONTAL_RUN" ? Number(roof.pitchDegrees) : 0;

    if (!material || material.category !== "ROOFING") {
      issues.push({
        code: "MISSING_ROOF_MATERIAL",
        field: `${field}.materialId`,
        message: `Select an eligible roofing product for ${roof.label || `roof takeoff ${index + 1}`}.`,
      });
    }
    if (material?.allowedColors.length && !roof.selectedColor.trim()) {
      issues.push({
        code: "MISSING_ROOF_COLOR",
        field: `${field}.selectedColor`,
        materialId: material.id,
        message: `Select a color for ${material.name}.`,
      });
    }
    if (!Number.isFinite(widthM) || widthM <= 0) {
      issues.push({
        code: "INVALID_ROOF_WIDTH",
        field: `${field}.widthM`,
        message: "Roof width must be greater than zero.",
      });
    }
    if (!Number.isFinite(lengthM) || lengthM <= 0) {
      issues.push({
        code: "INVALID_ROOF_LENGTH",
        field: `${field}.lengthM`,
        message: "Roof length must be greater than zero.",
      });
    }
    if (
      roof.lengthMode === "HORIZONTAL_RUN" &&
      (!Number.isFinite(pitchDegrees) ||
        pitchDegrees < 0 ||
        pitchDegrees >= 89)
    ) {
      issues.push({
        code: "INVALID_ROOF_PITCH",
        field: `${field}.pitchDegrees`,
        message: "Roof pitch must be at least 0° and less than 89°.",
      });
    }

    if (material && Number.isFinite(widthM) && Number.isFinite(lengthM)) {
      return [{
        id: roof.id,
        label: roof.label.trim() || `Roof takeoff ${index + 1}`,
        materialId: material.id,
        widthM,
        lengthM,
        pitchDegrees,
        lengthMode: roof.lengthMode,
        selectedColor: roof.selectedColor.trim() || undefined,
      }];
    }
    return [];
  });

  const fixedRuns: FixedRunInput[] = runs.map((run, index) => {
    const material = materialById.get(run.materialId);
    const lengthM = Number(run.lengthM);
    const lengthMm = Math.round(lengthM * 1000);
    const quantity = Number(run.quantity);
    const field = `fixedRuns[${index}]`;

    if (!material || !isFixedRunEligibleMaterial(material)) {
      issues.push({
        code: "MISSING_RUN_MATERIAL",
        field: `${field}.materialId`,
        runId: run.id,
        message: `Select an eligible material for ${defaultFixedRunLabel(index)}.`,
      });
    }
    if (material?.allowedColors.length && !run.selectedColor.trim()) {
      issues.push({
        code: "MISSING_RUN_COLOR",
        field: `${field}.selectedColor`,
        runId: run.id,
        materialId: material.id,
        message: `Select a color for ${material.name}.`,
      });
    }
    if (!Number.isFinite(lengthM) || !Number.isSafeInteger(lengthMm) || lengthMm <= 0) {
      issues.push({
        code: "INVALID_RUN_LENGTH",
        field: `${field}.lengthM`,
        runId: run.id,
        message: `${defaultFixedRunLabel(index)} length must be greater than zero.`,
      });
    }
    if (Number.isFinite(lengthM) && lengthM > limits.runLengthMm / 1000) {
      issues.push({ code: "RUN_LENGTH_LIMIT", field: `${field}.lengthM`, runId: run.id,
        message: `Gutter / flashing length must not exceed ${limits.runLengthMm / 1000} m per run.` });
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      issues.push({
        code: "INVALID_RUN_QUANTITY",
        field: `${field}.quantity`,
        runId: run.id,
        message: `${defaultFixedRunLabel(index)} quantity must be a positive whole number.`,
      });
    }

    return {
      id: run.id,
      label: defaultFixedRunLabel(index),
      materialId: run.materialId,
      lengthMm,
      quantity,
      selectedColor: run.selectedColor.trim() || undefined,
    };
  });

  if (roofInputs.length === 0 && fixedRuns.length === 0 && spandrelInputs.length === 0 && deckingInputs.length === 0 && !(allowManualOnlyRevision && addOns.length > 0)) {
    issues.push({
      code: "EMPTY_ESTIMATE",
      field: "body",
        message: "Add a roof, spandrel or decking takeoff, or at least one gutter / flashing run.",
    });
  }

  // Check all stored entries, including spares for groups removed from a draft.
  for (const [key, draft] of Object.entries(contingencies)) {
    const extraStockPieces = Number(draft.extraStockPieces || 0);
    if (Number.isFinite(extraStockPieces) && extraStockPieces > limits.extraStockPieces) {
      issues.push({ code: "CONTINGENCY_QUANTITY_LIMIT", field: `contingencies.${key}.extraStockPieces`,
        message: `Spare pieces must not exceed ${limits.extraStockPieces} per material/color group.` });
    }
  }

  const contingencyInputs: ContingencyInput[] = groups.flatMap((group) => {
    const draft = contingencies[group.key];
    const extraStockPieces = Number(draft?.extraStockPieces || 0);

    if (!Number.isSafeInteger(extraStockPieces) || extraStockPieces < 0) {
      issues.push({
        code: "INVALID_CONTINGENCY",
        field: `contingencies.${group.key}.extraStockPieces`,
        materialId: group.material.id,
        message: `Spare pieces for ${group.material.name} must be a nonnegative whole number.`,
      });
    }

    if (extraStockPieces === 0) return [];
    return [
      {
        materialId: group.material.id,
        selectedColor: group.selectedColor,
        extraStockPieces,
        ...(draft?.reason?.trim() ? { reason: draft.reason.trim() } : {}),
      },
    ];
  });

  const manualAddOns: ManualAddOnInput[] = addOns.map((addOn, index) => {
    const material = materialById.get(addOn.materialId);
    const quantity = Number(addOn.quantity);
    const field = `manualAddOns[${index}]`;

    if (!material || !isManualAddOnMaterial(material)) {
      issues.push({
        code: "MISSING_ADD_ON_MATERIAL",
        field: `${field}.materialId`,
        message: `Select an eligible add-on product for add-on ${index + 1}.`,
      });
    }
    if (material?.allowedColors.length && !addOn.selectedColor.trim()) {
      issues.push({
        code: "MISSING_ADD_ON_COLOR",
        field: `${field}.selectedColor`,
        materialId: material.id,
        message: `Select a color for ${material.name}.`,
      });
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      issues.push({
        code: "INVALID_ADD_ON_QUANTITY",
        field: `${field}.quantity`,
        materialId: material?.id,
        message: `Add-on ${index + 1} quantity must be a positive whole number.`,
      });
    }

    return {
      id: addOn.id,
      materialId: addOn.materialId,
      quantity,
      selectedColor: addOn.selectedColor.trim() || undefined,
    };
  });

  issues.push(...minimumQuantityIssues([...manualAddOns, ...draftMouldingQuantities(spandrelTakeoffs, materialById)], [...materialById.values()]).map((issue) => ({ code: issue.code, materialId: issue.materialId, message: issue.message })));
  if (issues.length === 0) {
    issues.push(...estimatorNumericIssues({ roofTakeoffs: roofInputs, spandrelTakeoffs: spandrelInputs, deckingTakeoffs: deckingInputs, fixedRuns, contingencies: contingencyInputs, manualAddOns }));
  }

  return issues.length > 0
    ? { ok: false, issues }
    : {
        ok: true,
        payload: {
          roofTakeoffs: roofInputs,
          spandrelTakeoffs: spandrelInputs,
          deckingTakeoffs: deckingInputs,
          fixedRuns,
          contingencies: contingencyInputs,
          manualAddOns,
        },
      };
}
