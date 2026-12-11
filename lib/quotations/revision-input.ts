import { createEstimatorDraft, type EstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { parseQuotationDraftPayload } from "./draft-payload";
import type { CalculationSnapshot } from "@/lib/estimator/types";
import { estimatorGroupKey } from "@/lib/estimator";
import { calculateEstimate } from "@/lib/estimator";
import { buildEstimatorRequest, deriveRunGroups } from "@/app/(app)/estimator/estimator-form";
import { estimatorDraftsEqual } from "./draft-payload";
import { calculateMouldingDimensions, panelMetersToMm } from "@/lib/estimator/panel-precision";
import { ESTIMATOR_LIMITS } from "@/lib/estimator/limits";

type RevisionSource = { clientName: string; clientPhone?: string | null; calculationSnapshot: unknown;
  items: readonly { id: string; materialId: string; quantity: number; subtotal: number; selectedColor: string | null;
    material: { category: string; unitType: string; profile?: string | null } }[] };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Recover only frozen, consistent evidence; never consult today's catalog. */
function compatibleMaterials(snapshot: CalculationSnapshot) {
  return snapshot.materials.map((material) => {
    if (material.mouldingUsableLengthMm != null) return material;
    const results = (snapshot.mouldingResults ?? []).filter((result) => result.materialId === material.id);
    if (!results.length) return material;
    const lengths = results.map((result) => {
      const mm = panelMetersToMm(result.usableLengthM, "usableLengthM", ESTIMATOR_LIMITS.panelLengthM);
      const dimensions = calculateMouldingDimensions(result.widthM, result.panelLengthM, mm);
      if (dimensions.pieceCount !== result.pieceCount || dimensions.perimeterM !== result.perimeterM) throw new Error("Inconsistent saved moulding evidence.");
      return mm;
    });
    if (lengths.some((length) => length !== lengths[0])) throw new Error("Conflicting saved moulding lengths.");
    return { ...material, mouldingUsableLengthMm: lengths[0] };
  });
}

/** Restore inputs, never reverse-engineer measurements from billed quantities. */
export function restoreRevisionInput(q: RevisionSource): { payload: EstimatorDraft; note: string | null } {
  const raw = q.calculationSnapshot;
  if (record(raw) && Array.isArray(raw.fixedRuns) && Array.isArray(raw.contingencies) &&
      (Array.isArray(raw.roofTakeoffs) || record(raw.roofInput)) && Array.isArray(raw.commercialLines) &&
      q.items.every((item) => (raw.commercialLines as unknown[]).some((line: unknown) => record(line) && line.materialId === item.materialId &&
        (line.selectedColor ?? null) === item.selectedColor && line.quantity === item.quantity))) {
    try {
      // Parsed below at the versioned editor boundary; malformed legacy data falls back to explicit recovery.
      const s = raw as unknown as CalculationSnapshot;
      const panels = (rows: NonNullable<CalculationSnapshot["spandrelTakeoffs"]> | NonNullable<CalculationSnapshot["deckingTakeoffs"]>) =>
        rows.map((row) => ({ ...row, selectedColor: row.selectedColor ?? "", widthM: String(row.widthM), panelLengthM: String(row.panelLengthM),
          ...("moulding" in row && row.moulding ? { moulding: { ...row.moulding, selectedColor: row.moulding.selectedColor ?? "" } } : {}) }));
      const payload = parseQuotationDraftPayload({ version: 2, clientName: q.clientName, clientPhone: q.clientPhone ?? "",
        roofTakeoffs: (s.roofTakeoffs ?? (s.roofInput ? [s.roofInput] : [])).map((r) => ({ ...r, selectedColor: r.selectedColor ?? "",
          widthM: String(r.widthM), lengthM: String(r.lengthM), pitchDegrees: String(r.pitchDegrees) })),
        spandrelTakeoffs: panels(s.spandrelTakeoffs ?? []), deckingTakeoffs: panels(s.deckingTakeoffs ?? []),
        runs: s.fixedRuns.map((r) => ({ ...r, selectedColor: r.selectedColor ?? "", lengthM: String(r.lengthMm / 1000), quantity: String(r.quantity) })),
        addOns: (s.manualAddOns ?? []).map((r) => ({ ...r, selectedColor: r.selectedColor ?? "", quantity: String(r.quantity) })),
        contingencies: Object.fromEntries(s.contingencies.map((c) => [estimatorGroupKey(c.materialId, c.selectedColor),
          { extraStockPieces: String(c.extraStockPieces), reason: c.reason ?? "" }])),
        nextRoofNumber: (s.roofTakeoffs?.length ?? 1) + 1 });
      // Missing manual/panel inputs must not silently drop any saved product.
      const ids = new Set([...payload.roofTakeoffs, ...payload.spandrelTakeoffs, ...payload.deckingTakeoffs, ...payload.runs, ...payload.addOns].map((r) => r.materialId));
      payload.spandrelTakeoffs.forEach((r) => { if (r.moulding) ids.add(r.moulding.materialId); });
      const materials = compatibleMaterials(s);
      const materialById = new Map(materials.map((material) => [material.id, material]));
      const rebuilt = buildEstimatorRequest({ ...payload, groups: deriveRunGroups(payload.runs, materialById), materialById, allowManualOnlyRevision: true });
      if (rebuilt.ok && q.items.every((item) => ids.has(item.materialId))) {
        const calculation = calculateEstimate({ ...rebuilt.payload, materials });
        const key = (line: { materialId: string; selectedColor?: string | null; quantity: number; subtotal: number }) =>
          JSON.stringify([line.materialId, line.selectedColor || null, line.quantity, line.subtotal]);
        const restoredLines = calculation.commercialLines.map(key).sort();
        if (JSON.stringify(restoredLines) === JSON.stringify(q.items.map(key).sort())) return { payload, note: null };
      }
    } catch { /* Preserve all original lines in a recovery draft below. */ }
  }
  return revisionRecoveryInput(q);
}

function revisionRecoveryInput(q: RevisionSource): { payload: EstimatorDraft; note: string } {
  const roofs = q.items.filter((i) => i.material.category === "ROOFING" && i.material.unitType === "METER");
  const spandrels = q.items.filter((i) => i.material.profile === "SPANDREL_PANEL");
  const decking = q.items.filter((i) => i.material.category === "STEEL_DECKING");
  const measured = new Set([...roofs, ...spandrels, ...decking].map((i) => i.id));
  const panel = (i: RevisionSource["items"][number]) => ({ id: i.id, label: "Complete original measurements", materialId: i.materialId,
    selectedColor: i.selectedColor ?? "", widthM: "", panelLengthM: "" });
  return { payload: createEstimatorDraft({ clientName: q.clientName, clientPhone: q.clientPhone ?? "",
    roofTakeoffs: roofs.map((i) => ({ id: i.id, label: "Complete original measurements", materialId: i.materialId, selectedColor: i.selectedColor ?? "",
      widthM: "", lengthM: "", pitchDegrees: "", lengthMode: "HORIZONTAL_RUN" })),
    spandrelTakeoffs: spandrels.map((i) => ({ ...panel(i), kind: "SPANDREL" as const })),
    deckingTakeoffs: decking.map((i) => ({ ...panel(i), kind: "DECKING" as const })),
    runs: [], contingencies: {}, nextRoofNumber: roofs.length + 1,
    addOns: q.items.filter((i) => !measured.has(i.id)).map((i) => ({ id: i.id, materialId: i.materialId, selectedColor: i.selectedColor ?? "", quantity: String(i.quantity) })),
  }), note: "Legacy inputs are incomplete: verify roof/panel dimensions and pitch/length mode, fixed runs, spare pieces, colors, mouldings and manual add-ons against every original product. Billed quantities are retained as reference only; no measurements were inferred. Editor defaults, including roof length mode, are unverified. Complete the estimate and explicitly confirm all original products and missing inputs were reviewed before saving." };
}

/** Existing recovery drafts can be repaired only before any saved staff edits. */
export function recoverUntouchedRevision(q: RevisionSource, payload: EstimatorDraft) {
  if (!estimatorDraftsEqual(payload, revisionRecoveryInput(q).payload)) return null;
  const restored = restoreRevisionInput(q);
  return restored.note === null ? restored.payload : null;
}
