import { describe, expect, it, vi } from "vitest";
import {
  assertSaleVoidable,
  parseVoidSaleRequest,
  SaleVoidError,
  stockQuantitiesToRestore,
  voidSaleIfEligible,
  type VoidSaleStore,
  type VoidableSale,
} from "./void-sale";

const completedSale: VoidableSale = {
  id: "sale-1",
  invoiceNumber: "INV-20260911-1234",
  status: "COMPLETED",
  items: [
    { materialId: "hw-1", quantity: 2, fulfillmentMode: "STOCKED" },
    { materialId: "hw-1", quantity: 1, fulfillmentMode: "STOCKED" },
    { materialId: "roof-1", quantity: 12, fulfillmentMode: "MADE_TO_ORDER" },
  ],
};

function createStore(overrides: Partial<VoidSaleStore> = {}): VoidSaleStore {
  return {
    findById: vi.fn(async () => completedSale),
    markVoided: vi.fn(async () => true),
    restoreStock: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("parseVoidSaleRequest", () => {
  it("requires a non-blank reason and trims it", () => {
    expect(parseVoidSaleRequest({ reason: "  Wrong SKU  " })).toEqual({
      reason: "Wrong SKU",
    });
    expect(() => parseVoidSaleRequest({})).toThrow(SaleVoidError);
    expect(() => parseVoidSaleRequest({ reason: "   " })).toThrow(
      /Enter a reason/,
    );
  });
});

describe("assertSaleVoidable", () => {
  it("allows completed sales and rejects missing or already voided sales", () => {
    expect(assertSaleVoidable(completedSale).id).toBe("sale-1");
    expect(() => assertSaleVoidable(null)).toThrow(/not found/);
    expect(() =>
      assertSaleVoidable({ ...completedSale, status: "VOIDED" }),
    ).toThrow(/already been voided/);
  });
});

describe("stockQuantitiesToRestore", () => {
  it("aggregates stocked quantities and skips made-to-order lines", () => {
    expect(stockQuantitiesToRestore(completedSale.items)).toEqual([
      { materialId: "hw-1", quantity: 3 },
    ]);
  });
});

describe("voidSaleIfEligible", () => {
  it("marks the sale voided and restores stocked inventory once", async () => {
    const store = createStore();

    await expect(
      voidSaleIfEligible("sale-1", "user-1", "Rang up the wrong item", store),
    ).resolves.toEqual({
      id: "sale-1",
      invoiceNumber: "INV-20260911-1234",
    });

    expect(store.markVoided).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "sale-1",
        voidedByUserId: "user-1",
        voidReason: "Rang up the wrong item",
      }),
    );
    expect(store.restoreStock).toHaveBeenCalledTimes(1);
    expect(store.restoreStock).toHaveBeenCalledWith("hw-1", 3);
  });

  it("is idempotent when a concurrent void already succeeded", async () => {
    const store = createStore({
      markVoided: vi.fn(async () => false),
    });

    await expect(
      voidSaleIfEligible("sale-1", "user-1", "Duplicate void", store),
    ).rejects.toMatchObject({
      status: 409,
      code: "SALE_ALREADY_VOIDED",
    });
    expect(store.restoreStock).not.toHaveBeenCalled();
  });

  it("does not restore stock for an already voided sale", async () => {
    const store = createStore({
      findById: vi.fn(async () => ({
        ...completedSale,
        status: "VOIDED" as const,
      })),
    });

    await expect(
      voidSaleIfEligible("sale-1", "user-1", "Try again", store),
    ).rejects.toMatchObject({
      code: "SALE_ALREADY_VOIDED",
    });
    expect(store.markVoided).not.toHaveBeenCalled();
    expect(store.restoreStock).not.toHaveBeenCalled();
  });
});
