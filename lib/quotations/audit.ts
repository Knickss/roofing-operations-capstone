import "server-only";
import { createHash } from "node:crypto";
import type { AuditActor } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import type { Prisma, QuotationDraft } from "@/lib/generated/prisma/client";
import { parseEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { formatQuotationNumber } from "./document";
import { quotationDetailInclude } from "./query";
import { parseRoofSheetSnapshot, roofSheetAuditPreview } from "@/lib/roof-sheet-requirements";
import { itemMetadataAuditPreview } from "@/lib/estimator/item-audit";
import { boundAuditPreview } from "@/lib/audit/bounded-preview";

type QuotationRecord = Prisma.QuotationGetPayload<{ include: typeof quotationDetailInclude }>;
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
export const quotationDigest = (value: unknown) => createHash("sha256").update(stableJson(value)).digest("hex");
// QuotationItem has no persisted ordinal. Database row order or a reordered
// request must not turn an unchanged collection into an edit.
export const quotationItemsDigest = (items: readonly unknown[]) => quotationDigest(items.map(stableJson).sort());
// Legacy free text can exceed today's contract. Only readable, bounded labels
// enter summaries; raw JSON, arbitrary fields and ORM relations are never copied.
function label(value: string | null | undefined, maximum: number): string | null {
  const clean = value?.replace(/[\u0000-\u001f\u007f]/gu, " ").trim();
  return clean ? Array.from(clean).slice(0, maximum).join("") : null;
}
function number(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
export function draftSnapshot(draft: QuotationDraft): AuditDetails<"QUOTATION_DRAFT_CREATED">["after"] {
  const payload = parseEstimatorDraft(draft.payload);
  const preview: AuditDetails<"QUOTATION_DRAFT_CREATED">["after"]["preview"] = [];
  for (const roof of payload?.roofTakeoffs ?? []) {
    if (preview.length === 3) break;
    const materialId = label(roof.materialId, 128);
    if (!materialId) continue;
    preview.push({ kind: "ROOF", label: label(roof.label, 100), materialId,
      selectedColor: label(roof.selectedColor, 100), widthM: number(roof.widthM), lengthM: number(roof.lengthM),
      pitchDegrees: number(roof.pitchDegrees), quantity: null });
  }
  for (const run of payload?.runs ?? []) {
    if (preview.length === 3) break;
    const materialId = label(run.materialId, 128);
    if (!materialId) continue;
    preview.push({ kind: "RUN", label: label(run.label, 100), materialId,
      selectedColor: label(run.selectedColor, 100), widthM: null, lengthM: number(run.lengthM),
      pitchDegrees: null, quantity: number(run.quantity) });
  }
  for (const panel of [...(payload?.spandrelTakeoffs ?? []), ...(payload?.deckingTakeoffs ?? [])]) {
    if (preview.length === 3) break;
    const materialId = label(panel.materialId, 128);
    if (!materialId) continue;
    const moulding = panel.kind === "SPANDREL" ? panel.moulding : undefined;
    const mouldingId = label(moulding?.materialId, 128);
    preview.push({ kind: panel.kind, label: label(panel.label, 100), materialId,
      selectedColor: label(panel.selectedColor, 100), widthM: number(panel.widthM), lengthM: number(panel.panelLengthM),
      pitchDegrees: null, quantity: null,
      ...(mouldingId ? { moulding: { materialId: mouldingId, selectedColor: label(moulding?.selectedColor, 100) } } : {}) });
  }
  for (const addOn of payload?.addOns ?? []) {
    if (preview.length === 3) break;
    const materialId = label(addOn.materialId, 128);
    if (!materialId) continue;
    preview.push({ kind: "ADD_ON", label: null, materialId,
      selectedColor: label(addOn.selectedColor, 100), widthM: null, lengthM: null,
      pitchDegrees: null, quantity: number(addOn.quantity) });
  }
  return boundAuditPreview({ id: draft.id, reference: `Draft ${draft.id}`, clientName: label(draft.clientName, 200) ?? "Untitled draft",
    clientPhone: label(payload?.clientPhone, 11),
    roofTakeoffCount: payload?.roofTakeoffs.length ?? 0, runCount: payload?.runs.length ?? 0,
    spandrelTakeoffCount: payload?.spandrelTakeoffs.length ?? 0, deckingTakeoffCount: payload?.deckingTakeoffs.length ?? 0,
    mouldingSelectionCount: payload?.spandrelTakeoffs.filter((panel) => panel.moulding !== undefined).length ?? 0,
    addOnCount: payload?.addOns.length ?? 0, contingencyCount: Object.keys(payload?.contingencies ?? {}).length,
    configurationDigest: quotationDigest(payload), preview }, "preview");
}
export function draftChanged(before: QuotationDraft, payload: unknown, clientName: string) {
  return before.clientName !== clientName || quotationDigest(parseEstimatorDraft(before.payload) ?? before.payload) !== quotationDigest(parseEstimatorDraft(payload) ?? payload);
}
function commercialItems(quotation: QuotationRecord) {
  return quotation.items.map((item) => ({ materialId: item.materialId, quantity: item.quantity, subtotal: item.subtotal,
    roofSheetSnapshot: parseRoofSheetSnapshot(item.roofSheetSnapshot, item),
    panelRequirementSnapshot: item.panelRequirementSnapshot,
    commercialSourceSnapshot: item.commercialSourceSnapshot,
    unitPrice: item.unitPriceSnapshot, unitType: item.unitTypeSnapshot, selectedColor: item.selectedColor }));
}
export function quotationSnapshot(quotation: QuotationRecord): AuditDetails<"QUOTATION_ISSUED">["after"] {
  return boundAuditPreview({ id: quotation.id, reference: formatQuotationNumber({ id: quotation.id, createdAt: quotation.createdAt.toISOString() }),
    clientName: label(quotation.clientName, 200) ?? "Not recorded", status: quotation.status, totalAmount: quotation.totalAmount,
    clientPhone: label(quotation.clientPhone, 11),
    itemCount: quotation.items.length, itemsDigest: quotationItemsDigest(commercialItems(quotation)),
    calculationDigest: quotation.calculationSnapshot === null ? null : quotationDigest(quotation.calculationSnapshot),
    roofLength: quotation.roofLength, roofWidth: quotation.roofWidth, pitchDegrees: quotation.pitchDegrees,
    gutterRun: quotation.gutterRun, roofLengthMode: quotation.roofLengthMode,
    archive: quotation.archivedAt ? { archivedAt: quotation.archivedAt.toISOString(), archivedByUserId: quotation.archivedByUserId,
      archivedByName: label(quotation.archivedBy?.displayName, 100), reason: label(quotation.archiveReason, 500) } : null,
    itemsPreview: quotation.items.slice(0, 3).map((item) => ({ materialId: item.materialId, materialName: label(item.material.name, 100),
      ...roofSheetAuditPreview(parseRoofSheetSnapshot(item.roofSheetSnapshot, item)),
      ...itemMetadataAuditPreview(item),
      sku: label(item.material.sku, 64), quantity: item.quantity, subtotal: item.subtotal, unitPrice: item.unitPriceSnapshot,
      unitType: label(item.unitTypeSnapshot, 64), selectedColor: label(item.selectedColor, 100) })) }, "itemsPreview");
}
export function quotationAuditContext(actor: AuditActor, state: { id: string; reference: string; clientName: string }, draft = false) {
  return { actor, subject: null, source: "APP" as const, outcome: "SUCCESS" as const,
    target: { type: draft ? "QUOTATION_DRAFT" as const : "QUOTATION" as const, id: state.id, reference: state.reference, name: state.clientName } };
}

export function validateQuotationClientName(clientName: string) {
  return clientName.trim().length > 0 && clientName.length <= 200 && !/[\u0000-\u001f\u007f]/u.test(clientName);
}
