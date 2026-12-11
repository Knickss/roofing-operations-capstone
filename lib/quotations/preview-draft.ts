import "server-only";

import { prisma } from "@/lib/prisma";
import { calculateEstimate } from "@/lib/estimator";
import { adaptEstimatorMaterial, loadReferencedMaterials } from "@/lib/estimator/server-catalog";
import { collectDraftMaterialIds, estimatorDraftToCreateInput, parseQuotationDraftPayload } from "./draft-payload";
import type { QuotationDraftPreview } from "./draft-preview";

/** Read-only: never saves a quotation, accepts a decision, or records a payment. */
export async function previewQuotationDraft(id: string, database: Pick<typeof prisma, "quotationDraft" | "material"> = prisma): Promise<QuotationDraftPreview | null> {
  const draft = await database.quotationDraft.findUnique({ where: { id } });
  if (!draft) return null;
  const payload = parseQuotationDraftPayload(draft.payload);
  const materials = (await loadReferencedMaterials(collectDraftMaterialIds(payload), database)).map(adaptEstimatorMaterial);
  const input = estimatorDraftToCreateInput(payload, materials, Boolean(draft.revisionOfId));
  const calculation = calculateEstimate({ ...input.estimator, materials });
  return {
    draftId: draft.id,
    updatedAt: draft.updatedAt.toISOString(),
    clientName: input.clientName,
    clientPhone: input.clientPhone,
    totalAmount: calculation.totals.totalAmount,
    calculationSnapshot: calculation.snapshot,
    gutterRun: input.estimator.fixedRuns?.reduce((sum, run) => sum + run.lengthMm * run.quantity / 1000, 0) ?? 0,
    items: calculation.commercialLines.map((line) => ({
      id: line.key, materialId: line.materialId, quantity: line.quantity, subtotal: line.subtotal,
      unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType, selectedColor: line.selectedColor,
      roofSheetSnapshot: line.roofSheetSnapshot, panelRequirementSnapshot: line.panelRequirementSnapshot,
      commercialSourceSnapshot: line.commercialSourceSnapshot,
      material: { id: line.materialId, name: line.materialName, sku: line.sku, pricePerMeter: line.unitPrice, unitType: line.unitType },
    })),
  };
}
