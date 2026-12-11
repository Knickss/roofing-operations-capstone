export const STOCK_REASONS = {
  STOCK_RECEIVED: { label: "Stock received", direction: "INCREASE" },
  CUSTOMER_RETURN: { label: "Customer return/restock", direction: "INCREASE" },
  DAMAGED: { label: "Damaged stock", direction: "DECREASE" },
  THEFT: { label: "Theft", direction: "DECREASE" },
  MISSING: { label: "Missing/lost stock", direction: "DECREASE" },
  WASTE: { label: "Waste/offcuts", direction: "DECREASE" },
  INTERNAL_USE: { label: "Internal use", direction: "DECREASE" },
  SUPPLIER_RETURN: { label: "Returned to supplier", direction: "DECREASE" },
  SAMPLES: { label: "Samples/testing", direction: "DECREASE" },
  RECOUNT: { label: "Recount correction", direction: "EITHER" },
  OTHER: { label: "Other", direction: "EITHER" },
} as const;

export type StockReasonCode = keyof typeof STOCK_REASONS;
export const STOCK_REASON_CODES = Object.keys(STOCK_REASONS) as StockReasonCode[];
export type StockReason = { reasonCode: StockReasonCode; otherReason?: string };
export type StockAdjustmentInput = StockReason & { quantityDelta: number };

export function stockReasonOptions(delta: number) {
  return STOCK_REASON_CODES.filter((code) => {
    const direction = STOCK_REASONS[code].direction;
    return direction === "EITHER" || (delta > 0 ? direction === "INCREASE" : delta < 0 && direction === "DECREASE");
  });
}

export function parseStockReason(
  input: { reasonCode?: unknown; otherReason?: unknown }, quantityDelta: number,
): { ok: true; data: StockReason } | { ok: false; error: string } {
  const { reasonCode, otherReason } = input;
  if (typeof reasonCode !== "string" || !Object.hasOwn(STOCK_REASONS, reasonCode)) {
    return { ok: false, error: "Select a stock adjustment reason." };
  }
  const code = reasonCode as StockReasonCode;
  if (!Number.isFinite(quantityDelta) || quantityDelta === 0 || !stockReasonOptions(quantityDelta).includes(code)) {
    return { ok: false, error: "Select a reason that matches the stock increase or decrease." };
  }
  if (code !== "OTHER") {
    return otherReason === undefined
      ? { ok: true, data: { reasonCode: code } }
      : { ok: false, error: "A comment is accepted only for Other." };
  }
  const comment = typeof otherReason === "string" ? otherReason.trim() : "";
  if (!comment || Array.from(comment).length > 500 || /[\u0000-\u001f\u007f]/u.test(comment)) {
    return { ok: false, error: "Other requires a comment of 1–500 characters without control characters." };
  }
  return { ok: true, data: { reasonCode: code, otherReason: comment } };
}

export type StockAdjustmentParseResult =
  | { ok: true; data: StockAdjustmentInput }
  | { ok: false; error: string };

export function parseStockAdjustmentInput(
  input: unknown,
): StockAdjustmentParseResult {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  ) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const keys = Object.keys(input);
  if (keys.some((key) => !["quantityDelta", "reasonCode", "otherReason"].includes(key))) {
    return {
      ok: false,
      error: "Only quantityDelta, reasonCode, and conditional otherReason fields are accepted.",
    };
  }

  const body = input as Record<string, unknown>;
  const { quantityDelta } = body;
  if (
    typeof quantityDelta !== "number" ||
    !Number.isFinite(quantityDelta) ||
    quantityDelta === 0
  ) {
    return {
      ok: false,
      error: "Quantity adjustment must be a finite non-zero number.",
    };
  }

  const reason = parseStockReason(body, quantityDelta);
  return reason.ok ? { ok: true, data: { quantityDelta, ...reason.data } } : reason;
}
