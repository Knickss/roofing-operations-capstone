import type { Material } from "../generated/prisma/client";
import type { AuditActor } from "../audit/contract";
import type { AuditDetails } from "../audit/registry";
import { AUDIT_ACTIONS } from "../audit/registry";
import { validateAuditValue } from "../audit/schema";
import type { CatalogUnitType } from "./constants";
import { STOCK_REASONS, type StockReason } from "./stock-adjustment";

// This explicit allowlist is shared with the CLI. No ORM relations, timestamps,
// request bodies or arbitrary fields are copied into audit details.
export function materialSnapshot(material: Material): AuditDetails<"MATERIAL_CREATED">["after"] {
  return {
    minimumSaleQuantity: material.minimumSaleQuantity ?? null,
    maximumSaleQuantity: material.maximumSaleQuantity ?? null,
    name: material.name, sku: material.sku, stockQuantity: material.stockQuantity,
    canSellDirectly: material.canSellDirectly,
    pricePerMeter: material.pricePerMeter, unitType: material.unitType as CatalogUnitType,
    fulfillmentMode: material.fulfillmentMode, availability: material.availability,
    category: material.category, effectiveCoverage: material.effectiveCoverage,
    wasteFactor: material.wasteFactor, reorderLevel: material.reorderLevel,
    allowedColors: [...material.allowedColors], profile: material.profile,
    widthMm: material.widthMm, thicknessMm: material.thicknessMm,
    materialType: material.materialType, finish: material.finish,
    stockLengthMm: material.stockLengthMm, overlapMm: material.overlapMm,
    minimumReusableOffcutMm: material.minimumReusableOffcutMm, ffdEligible: material.ffdEligible,
    mouldingUsableLengthMm: material.mouldingUsableLengthMm,
  };
}

export function validMaterialSnapshot(material: Material): boolean {
  try {
    validateAuditValue(materialSnapshot(material), AUDIT_ACTIONS.MATERIAL_CREATED.details.properties.after);
    return true;
  } catch { return false; }
}

export function materialChanged(before: Material, after: Material) {
  return JSON.stringify(materialSnapshot(before)) !== JSON.stringify(materialSnapshot(after));
}

export function materialAuditContext(actor: AuditActor, material: Material, source: "APP" | "CLI" = "APP", correlationId?: string) {
  return {
    actor, subject: null,
    target: { type: "MATERIAL" as const, id: material.id, reference: material.sku, name: material.name },
    source, outcome: "SUCCESS" as const, ...(correlationId ? { correlationId } : {}),
  };
}

export function stockChangeSnapshot(
  before: Material, after: Material, reason: StockReason | "FULFILLMENT_CHANGED",
): AuditDetails<"STOCK_ADJUSTED"> {
  return {
    oldQuantity: before.stockQuantity, newQuantity: after.stockQuantity,
    quantityDelta: after.stockQuantity - before.stockQuantity,
    unitType: before.unitType as CatalogUnitType,
    ...(reason === "FULFILLMENT_CHANGED"
      ? { reasonCode: reason, reasonLabel: "Stock cleared for supplier-order fulfillment" }
      : { ...reason, reasonLabel: STOCK_REASONS[reason.reasonCode].label }),
  };
}
