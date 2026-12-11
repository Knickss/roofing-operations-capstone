import { describe, expect, it, vi } from "vitest";
import {
  MATERIAL_IN_USE_MESSAGE,
  MaterialDeleteError,
  deleteMaterialIfUnreferenced,
  isPrismaForeignKeyError,
  type MaterialDeleteStore,
} from "./delete-material";

function createStore(
  overrides: Partial<MaterialDeleteStore> = {},
): MaterialDeleteStore {
  return {
    findById: vi.fn(async () => ({ id: "mat-1" })),
    countQuotationItems: vi.fn(async () => 0),
    countSaleItems: vi.fn(async () => 0),
    deleteById: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("deleteMaterialIfUnreferenced", () => {
  it("deletes a product that is not referenced by quotations or sales", async () => {
    const store = createStore();

    await expect(
      deleteMaterialIfUnreferenced("mat-1", store),
    ).resolves.toEqual({ id: "mat-1" });
    expect(store.deleteById).toHaveBeenCalledWith("mat-1");
  });

  it("returns not found when the material is missing", async () => {
    const store = createStore({
      findById: vi.fn(async () => null),
    });

    await expect(
      deleteMaterialIfUnreferenced("missing", store),
    ).rejects.toMatchObject({
      name: "MaterialDeleteError",
      status: 404,
      code: "MATERIAL_NOT_FOUND",
      message: "Material not found.",
    } satisfies Partial<MaterialDeleteError>);
    expect(store.deleteById).not.toHaveBeenCalled();
  });

  it("blocks deletion when a quotation still references the product", async () => {
    const store = createStore({
      countQuotationItems: vi.fn(async () => 2),
    });

    await expect(
      deleteMaterialIfUnreferenced("mat-1", store),
    ).rejects.toMatchObject({
      status: 409,
      code: "MATERIAL_IN_USE",
      message: MATERIAL_IN_USE_MESSAGE,
    });
    expect(store.deleteById).not.toHaveBeenCalled();
  });

  it("blocks deletion when a sale still references the product", async () => {
    const store = createStore({
      countSaleItems: vi.fn(async () => 1),
    });

    await expect(
      deleteMaterialIfUnreferenced("mat-1", store),
    ).rejects.toMatchObject({
      status: 409,
      code: "MATERIAL_IN_USE",
      message: MATERIAL_IN_USE_MESSAGE,
    });
    expect(store.deleteById).not.toHaveBeenCalled();
  });

  it("maps concurrent foreign-key conflicts to the same in-use response", async () => {
    const store = createStore({
      deleteById: vi.fn(async () => {
        throw { code: "P2003" };
      }),
    });

    await expect(
      deleteMaterialIfUnreferenced("mat-1", store),
    ).rejects.toMatchObject({
      status: 409,
      code: "MATERIAL_IN_USE",
      message: MATERIAL_IN_USE_MESSAGE,
    });
  });

  it("maps a race-condition not-found delete to 404", async () => {
    const store = createStore({
      deleteById: vi.fn(async () => {
        throw { code: "P2025" };
      }),
    });

    await expect(
      deleteMaterialIfUnreferenced("mat-1", store),
    ).rejects.toMatchObject({
      status: 404,
      code: "MATERIAL_NOT_FOUND",
    });
  });
});

describe("isPrismaForeignKeyError", () => {
  it("recognizes Prisma foreign-key codes", () => {
    expect(isPrismaForeignKeyError({ code: "P2003" })).toBe(true);
    expect(isPrismaForeignKeyError({ code: "P2014" })).toBe(true);
    expect(isPrismaForeignKeyError({ code: "P2025" })).toBe(false);
    expect(isPrismaForeignKeyError(new Error("boom"))).toBe(false);
  });
});
