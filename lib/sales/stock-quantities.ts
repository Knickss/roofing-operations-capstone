import { parsePanelRequirementSnapshot, type PanelRequirementLine } from "@/lib/panel-requirements";
import { ESTIMATOR_LIMITS } from "@/lib/estimator/limits";

type StockLine = PanelRequirementLine & {
  readonly panelRequirementSnapshot?: unknown;
};

// A large valid panel deduction can leave cancellation error in a tiny remainder.
// Bound that noise by the application's maximum panel meters (under two nanometers).
const PANEL_STOCK_TOLERANCE = 8 * Number.EPSILON * ESTIMATOR_LIMITS.panelTotalLinearMeters;

/** Recognize arithmetic residue at millimeter boundaries without rounding ordinary sub-mm stock. */
export function availableSaleStock(stockQuantity: number, panelPrecision: boolean): number {
  if (!panelPrecision || !Number.isFinite(stockQuantity) || stockQuantity < 0) return stockQuantity;
  const mm = Math.round(stockQuantity * 1000);
  const rounded = mm / 1000;
  const tolerance = Math.max(PANEL_STOCK_TOLERANCE, 8 * Number.EPSILON * Math.abs(stockQuantity));
  return Number.isSafeInteger(mm) && Math.abs(stockQuantity - rounded) <= tolerance ? rounded : stockQuantity;
}

/**
 * Derive the target remainder in integer millimeters to prevent accumulated drift.
 * Deduct its actual difference from locked stock so the installed exact audit
 * arithmetic still reconciles. Invoice quantities always remain requested meters.
 */
export function saleStockDeduction(stockQuantity: number, quantity: number, panelPrecision: boolean): number {
  if (!panelPrecision) return quantity;
  const available = availableSaleStock(stockQuantity, true);
  const availableMm = Math.round(available * 1000);
  const quantityMm = Math.round(quantity * 1000);
  if (!Number.isSafeInteger(availableMm) || availableMm / 1000 !== available ||
      !Number.isSafeInteger(quantityMm) || quantityMm / 1000 !== quantity || availableMm < quantityMm) return quantity;
  return stockQuantity - (availableMm - quantityMm) / 1000;
}

/** Preserve panel millimeters across colors; only wholly validated panel groups use that precision. */
export function aggregateSaleStockQuantities(items: readonly StockLine[]): ReadonlyArray<{
  materialId: string; quantity: number; panelPrecision: boolean;
}> {
  const totals = new Map<string, { quantity: number; panelMm: number; allPanels: boolean }>();
  for (const item of items) {
    const panel = parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined });
    const current = totals.get(item.materialId) ?? { quantity: 0, panelMm: 0, allPanels: true };
    current.quantity += item.quantity;
    current.allPanels &&= panel !== null;
    if (panel) current.panelMm += Math.round(panel.totalLinearMeters * 1000);
    totals.set(item.materialId, current);
  }
  return [...totals.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([materialId, total]) => ({ materialId,
      quantity: total.allPanels ? total.panelMm / 1000 : total.quantity, panelPrecision: total.allPanels }));
}

/** Legacy quantity-only consumers, including void restoration, retain their contract. */
export function aggregateSaleQuantities(items: readonly StockLine[]): ReadonlyArray<{ materialId: string; quantity: number }> {
  return aggregateSaleStockQuantities(items).map(({ materialId, quantity }) => ({ materialId, quantity }));
}
