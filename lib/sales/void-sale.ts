import { canVoidCompletedSale, type SaleStatus } from "./types";
import { aggregateSaleQuantities } from "./stock-quantities";

export class SaleVoidError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "SaleVoidError";
    this.status = status;
    this.code = code;
  }
}

export const VOID_REASON_MAX_LENGTH = 500;

export type VoidableSaleItem = {
  materialId: string;
  quantity: number;
  fulfillmentMode: string;
  panelRequirementSnapshot?: unknown;
  unitTypeSnapshot?: string | null;
  selectedColor?: string | null;
};

export type VoidableSale = {
  id: string;
  invoiceNumber: string;
  status: SaleStatus;
  items: VoidableSaleItem[];
};

export type VoidSaleStore = {
  findById(id: string): Promise<VoidableSale | null>;
  markVoided(input: {
    id: string;
    voidedByUserId: string;
    voidReason: string;
    voidedAt: Date;
  }): Promise<boolean>;
  restoreStock(materialId: string, quantity: number): Promise<void>;
};

export function parseVoidSaleRequest(value: unknown): { reason: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new SaleVoidError(
      "Request body must be a JSON object.",
      400,
      "INVALID_VOID",
    );
  }

  const reason = "reason" in value ? value.reason : undefined;
  if (typeof reason !== "string" || reason.trim().length === 0) {
    throw new SaleVoidError(
      "Enter a reason before voiding this sale.",
      400,
      "VOID_REASON_REQUIRED",
    );
  }

  const trimmed = reason.trim().replace(/\s+/g, " ");
  if (trimmed.length > VOID_REASON_MAX_LENGTH) {
    throw new SaleVoidError(
      `Void reason cannot exceed ${VOID_REASON_MAX_LENGTH} characters.`,
      400,
      "VOID_REASON_TOO_LONG",
    );
  }
  if (/[\u0000-\u001f\u007f]/u.test(trimmed)) {
    throw new SaleVoidError("Void reason contains unsupported characters.", 400, "INVALID_VOID");
  }

  return { reason: trimmed };
}

export function assertSaleVoidable(sale: VoidableSale | null): VoidableSale {
  if (!sale) {
    throw new SaleVoidError("Sale not found.", 404, "SALE_NOT_FOUND");
  }
  if (!canVoidCompletedSale(sale.status)) {
    throw new SaleVoidError(
      "This sale has already been voided.",
      409,
      "SALE_ALREADY_VOIDED",
    );
  }
  return sale;
}

export function stockQuantitiesToRestore(
  items: readonly VoidableSaleItem[],
): ReadonlyArray<{ materialId: string; quantity: number }> {
  return aggregateSaleQuantities(items.filter((item) => item.fulfillmentMode !== "MADE_TO_ORDER" &&
    Number.isFinite(item.quantity) && item.quantity > 0));
}

export async function voidSaleIfEligible(
  id: string,
  actorUserId: string,
  reason: string,
  store: VoidSaleStore,
  now = new Date(),
): Promise<{ id: string; invoiceNumber: string }> {
  const sale = assertSaleVoidable(await store.findById(id));
  const marked = await store.markVoided({
    id: sale.id,
    voidedByUserId: actorUserId,
    voidReason: reason,
    voidedAt: now,
  });

  if (!marked) {
    throw new SaleVoidError(
      "This sale has already been voided.",
      409,
      "SALE_ALREADY_VOIDED",
    );
  }

  for (const item of stockQuantitiesToRestore(sale.items)) {
    await store.restoreStock(item.materialId, item.quantity);
  }

  return { id: sale.id, invoiceNumber: sale.invoiceNumber };
}

export function saleVoidErrorResponse(error: unknown) {
  if (error instanceof SaleVoidError) {
    return {
      status: error.status,
      body: { error: error.message, code: error.code },
    };
  }
  return null;
}
