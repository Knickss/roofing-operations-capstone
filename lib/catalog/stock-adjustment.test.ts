import { describe, expect, it } from "vitest";
import { parseStockAdjustmentInput, STOCK_REASONS, stockReasonOptions } from "./stock-adjustment";

describe("parseStockAdjustmentInput", () => {
  it("accepts positive and negative finite quantity deltas", () => {
    expect(parseStockAdjustmentInput({ quantityDelta: 2, reasonCode: "STOCK_RECEIVED" })).toEqual({
      ok: true,
      data: { quantityDelta: 2, reasonCode: "STOCK_RECEIVED" },
    });
    expect(parseStockAdjustmentInput({ quantityDelta: -0.5, reasonCode: "DAMAGED" })).toEqual({
      ok: true,
      data: { quantityDelta: -0.5, reasonCode: "DAMAGED" },
    });
  });

  it.each([
    null,
    [],
    { quantityDelta: 0 },
    { quantityDelta: Number.NaN },
    { quantityDelta: Number.POSITIVE_INFINITY },
    { quantityDelta: "2" },
    { quantityDelta: 2, pricePerMeter: 10 },
  ])("rejects invalid or expanded payloads: %j", (input) => {
    expect(parseStockAdjustmentInput(input).ok).toBe(false);
  });

  it.each(Object.entries(STOCK_REASONS))("enforces the direction of %s", (reasonCode, { direction }) => {
    for (const quantityDelta of [-1, 1]) {
      const input = { quantityDelta, reasonCode, ...(reasonCode === "OTHER" ? { otherReason: "Counted during inspection" } : {}) };
      expect(parseStockAdjustmentInput(input).ok).toBe(direction === "EITHER" || (quantityDelta > 0 ? direction === "INCREASE" : direction === "DECREASE"));
    }
  });

  it.each([undefined, null, "", "  ", 42, "x".repeat(501), "bad\ncomment"])("rejects an invalid Other comment: %j", (otherReason) => {
    expect(parseStockAdjustmentInput({ quantityDelta: 1, reasonCode: "OTHER", otherReason }).ok).toBe(false);
  });

  it("trims Other and accepts the 500-character boundary, excluding comments on standard reasons", () => {
    expect(parseStockAdjustmentInput({ quantityDelta: -1, reasonCode: "OTHER", otherReason: "  Recounted shelf  " })).toEqual({
      ok: true, data: { quantityDelta: -1, reasonCode: "OTHER", otherReason: "Recounted shelf" },
    });
    expect(parseStockAdjustmentInput({ quantityDelta: 1, reasonCode: "OTHER", otherReason: "😀".repeat(500) }).ok).toBe(true);
    expect(parseStockAdjustmentInput({ quantityDelta: 1, reasonCode: "STOCK_RECEIVED", otherReason: "" }).ok).toBe(false);
  });

  it("filters dropdown choices by direction and excludes automatic causes", () => {
    expect(stockReasonOptions(1)).toEqual(["STOCK_RECEIVED", "CUSTOMER_RETURN", "RECOUNT", "OTHER"]);
    expect(stockReasonOptions(-1)).toEqual(["DAMAGED", "THEFT", "MISSING", "WASTE", "INTERNAL_USE", "SUPPLIER_RETURN", "SAMPLES", "RECOUNT", "OTHER"]);
    expect(parseStockAdjustmentInput({ quantityDelta: -1, reasonCode: "FULFILLMENT_CHANGED" }).ok).toBe(false);
  });
});
