import type { Quotation } from "@/lib/quotation-types";
import { buildQuotationItemPreview } from "@/lib/quotation-preview";

/** A calculated saved draft, with no quotation number, issue date or payment state. */
export type QuotationDraftPreview = Pick<Quotation,
  "clientName" | "clientPhone" | "totalAmount" | "items" | "calculationSnapshot" | "gutterRun"
> & {
  draftId: string;
  updatedAt: string;
};

export function quotationDraftPreviewHref(draftId: string): string {
  return `/quotations?view=drafts&draftId=${encodeURIComponent(draftId)}`;
}

export interface DraftCreationReview {
  quotationId: string;
  previousTotal: number;
  savedTotal: number;
  changes: string[];
}

/** Compare saved evidence, including changes that cancel out in the grand total. */
export function compareDraftPreview(preview: QuotationDraftPreview, quotation: Quotation): DraftCreationReview | null {
  function lines(document: QuotationDraftPreview | Quotation) {
    return document.items.map((item) => {
      const line = buildQuotationItemPreview(item, document.calculationSnapshot, document.items);
      return { key: JSON.stringify([item.materialId, item.selectedColor ?? "", line.source,
        item.commercialSourceSnapshot?.sourceTakeoffIds ?? []]), name: `${line.materialName}${item.selectedColor ? ` (${item.selectedColor})` : ""}`,
        unitPrice: line.unitPrice, quantity: item.quantity, subtotal: item.subtotal, unit: line.unit };
    });
  }
  const before = lines(preview);
  const after = lines(quotation);
  const changes: string[] = [];
  for (const line of before) {
    const index = after.findIndex((saved) => saved.key === line.key);
    const saved = index >= 0 ? after.splice(index, 1)[0] : null;
    if (!saved) changes.push(`${line.name}: removed from the saved quotation.`);
    else if (line.unitPrice !== saved.unitPrice || line.quantity !== saved.quantity || line.subtotal !== saved.subtotal || line.unit !== saved.unit) {
      changes.push(`${line.name}: unit price PHP ${line.unitPrice.toFixed(2)} → ${saved.unitPrice.toFixed(2)}; quantity ${line.quantity} ${line.unit.toLowerCase()} → ${saved.quantity} ${saved.unit.toLowerCase()}; subtotal PHP ${line.subtotal.toFixed(2)} → ${saved.subtotal.toFixed(2)}.`);
    }
  }
  for (const line of after) changes.push(`${line.name}: added to the saved quotation (PHP ${line.subtotal.toFixed(2)}).`);
  return changes.length || preview.totalAmount !== quotation.totalAmount
    ? { quotationId: quotation.id, previousTotal: preview.totalAmount, savedTotal: quotation.totalAmount, changes }
    : null;
}
