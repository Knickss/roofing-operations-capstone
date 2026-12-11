import {
  parseEstimatorDraft,
  type EstimatorDraft,
} from "@/app/(app)/estimator/estimator-draft";
import {
  buildEstimatorRequest,
  deriveRunGroups,
} from "@/app/(app)/estimator/estimator-form";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import {
  parseQuotationCreate,
  assertBoundedArray,
  assertBoundedText,
  RequestValidationError,
  type QuotationCreateInput,
} from "@/lib/estimator/request";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { assertEstimatorWorkload } from "@/lib/estimator/workload";

function assertDraftBounds(value: unknown): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const draft = value as Record<string, unknown>;
  const lists = [["roofTakeoffs", limits.roofTakeoffs], ["spandrelTakeoffs", limits.panelTakeoffs], ["deckingTakeoffs", limits.panelTakeoffs], ["runs", limits.fixedRuns], ["addOns", limits.manualAddOns]] as const;
  for (const [key, maximum] of lists) assertBoundedArray(draft[key], `payload.${key}`, maximum);
  const contingencies = draft.contingencies;
  if (typeof contingencies === "object" && contingencies !== null && !Array.isArray(contingencies)) {
    let count = 0;
    for (const key in contingencies) {
      if (!Object.hasOwn(contingencies, key)) continue;
      count += 1;
      if (count > limits.contingencies) throw new RequestValidationError(`Use at most ${limits.contingencies} draft contingency entries.`, {
        field: "payload.contingencies", message: `Use at most ${limits.contingencies} entries.`,
      });
      assertBoundedText(key, "payload.contingencies.key", limits.contingencyKey);
      const row = (contingencies as Record<string, unknown>)[key];
      if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
      const fields = row as Record<string, unknown>;
      assertBoundedText(fields.extraStockPieces, "payload.contingencies.extraStockPieces", limits.numericText);
      assertBoundedText(fields.reason, "payload.contingencies.reason", limits.reason);
    }
  }
  for (const [key] of lists) {
    const rows = draft[key];
    if (!Array.isArray(rows)) continue;
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (typeof row !== "object" || row === null || Array.isArray(row)) continue;
      const fields = row as Record<string, unknown>;
      const field = `payload.${key}[${index}]`;
      assertBoundedText(fields.id, `${field}.id`, limits.id);
      assertBoundedText(fields.materialId, `${field}.materialId`, limits.id);
      assertBoundedText(fields.label, `${field}.label`, limits.label);
      assertBoundedText(fields.selectedColor, `${field}.selectedColor`, limits.selectedColor);
      for (const numeric of ["widthM", "lengthM", "panelLengthM", "pitchDegrees", "quantity"]) {
        assertBoundedText(fields[numeric], `${field}.${numeric}`, limits.numericText);
      }
      if (typeof fields.moulding === "object" && fields.moulding !== null && !Array.isArray(fields.moulding)) {
        const moulding = fields.moulding as Record<string, unknown>;
        assertBoundedText(moulding.materialId, `${field}.moulding.materialId`, limits.id);
        assertBoundedText(moulding.selectedColor, `${field}.moulding.selectedColor`, limits.selectedColor);
      }
    }
  }
}

export function parseQuotationDraftPayload(value: unknown): EstimatorDraft {
  assertDraftBounds(value);
  const parsed = parseEstimatorDraft(value);
  if (!parsed) {
    throw new RequestValidationError(
      "Draft payload must be a versioned estimator draft.",
      {
        field: "payload",
        message: "Expected a version 1 or 2 estimator draft object.",
      },
    );
  }
  return parsed;
}

export function parseQuotationDraftWrite(value: unknown): EstimatorDraft {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RequestValidationError("Request body must be a JSON object.", {
      field: "body",
      message: "Expected an object.",
    });
  }

  const body = value as Record<string, unknown>;
  const payload = Object.prototype.hasOwnProperty.call(body, "payload")
    ? body.payload
    : value;
  return parseQuotationDraftPayload(payload);
}

export function collectDraftMaterialIds(
  draft: EstimatorDraft,
): readonly string[] {
  const ids = new Set<string>();
  for (const roof of draft.roofTakeoffs) {
    if (roof.materialId.trim()) ids.add(roof.materialId);
  }
  for (const panel of [...draft.spandrelTakeoffs, ...draft.deckingTakeoffs]) {
    if (panel.materialId.trim()) ids.add(panel.materialId);
    if (panel.kind === "SPANDREL" && panel.moulding?.materialId.trim()) ids.add(panel.moulding.materialId);
  }
  for (const run of draft.runs) {
    if (run.materialId.trim()) ids.add(run.materialId);
  }
  for (const addOn of draft.addOns) {
    if (addOn.materialId.trim()) ids.add(addOn.materialId);
  }
  return [...ids];
}

export function estimatorDraftToCreateInput(
  draft: EstimatorDraft,
  materials: readonly EstimatorMaterial[],
  allowManualOnlyRevision = false,
): QuotationCreateInput {
  assertDraftBounds(draft);
  const clientName = draft.clientName.trim();
  if (!clientName) {
    throw new RequestValidationError("Enter the client name.", {
        field: "clientName",
        message: "Client name is required before saving a draft.",
    });
  }

  const materialById = new Map(
    materials.map((material) => [material.id, material] as const),
  );
  const built = buildEstimatorRequest({
    roofTakeoffs: draft.roofTakeoffs,
    spandrelTakeoffs: draft.spandrelTakeoffs,
    deckingTakeoffs: draft.deckingTakeoffs,
    runs: draft.runs,
    groups: deriveRunGroups(draft.runs, materialById),
    contingencies: draft.contingencies,
    addOns: draft.addOns,
    materialById,
    allowManualOnlyRevision,
  });

  if (!built.ok) {
    throw new RequestValidationError(
      built.issues[0]?.message ?? "Complete the estimate before saving a draft.",
      built.issues.map((issue) => ({
        field: issue.field,
        message: issue.message,
      })),
    );
  }

  const input = parseQuotationCreate({
    clientName,
    clientPhone: draft.clientPhone,
    status: "Pending",
    ...built.payload,
  }, allowManualOnlyRevision);
  assertEstimatorWorkload(input.estimator, materials);
  return input;
}

export function estimatorDraftsEqual(
  left: EstimatorDraft,
  right: EstimatorDraft,
): boolean {
  const parsedLeft = parseEstimatorDraft(left);
  const parsedRight = parseEstimatorDraft(right);
  return parsedLeft !== null && parsedRight !== null && JSON.stringify(parsedLeft) === JSON.stringify(parsedRight);
}
