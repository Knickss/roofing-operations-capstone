import { beforeEach, expect, it, vi } from "vitest";
import type { Material } from "@/lib/generated/prisma/client";
const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: { material: { findMany } } }));
import { adaptEstimatorMaterial, loadReferencedMaterials } from "./server-catalog";
import { collectEstimatorMaterialIds, parseEstimatorRequest } from "./request";
import { calculateEstimate } from "./calculate-estimate";
import { spandrelTakeoff } from "./test-fixtures";

beforeEach(() => vi.resetAllMocks());

it("loads panels and nested mouldings from the database with authoritative classification and prices", async () => {
  const base: Material = { id: "spandrel", name: "Catalog panel", sku: "SPAN-040", pricePerMeter: 120,
    unitType: "METER", category: "SPANDREL", availability: "AVAILABLE", profile: "SPANDREL_PANEL",
    effectiveCoverage: 0.14, wasteFactor: 10, stockQuantity: 0, reorderLevel: 0, canSellDirectly: false,
    fulfillmentMode: "MADE_TO_ORDER", allowedColors: ["White"], widthMm: 140, thicknessMm: 0.4,
    materialType: null, finish: null, stockLengthMm: null, overlapMm: null, minimumReusableOffcutMm: null,
    mouldingUsableLengthMm: null, minimumSaleQuantity: null, maximumSaleQuantity: null, ffdEligible: false, createdAt: new Date(), updatedAt: new Date() };
  const rows = [base, { ...base, id: "moulding", name: "Catalog moulding", sku: "MOULDING", unitType: "PIECE",
    profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2250, pricePerMeter: 135, effectiveCoverage: null, allowedColors: ["Blue"] }];
  findMany.mockResolvedValue(rows);
  const input = parseEstimatorRequest({ spandrelTakeoffs: [spandrelTakeoff({ selectedColor: "white",
    moulding: { materialId: "moulding", selectedColor: "blue" } })] });
  const loaded = await loadReferencedMaterials(collectEstimatorMaterialIds(input));
  expect(findMany).toHaveBeenCalledWith({ where: { id: { in: ["spandrel", "moulding"] } } });
  const catalog = loaded.map(adaptEstimatorMaterial);
  expect(catalog[0]).not.toHaveProperty("wasteFactor");
  const result = calculateEstimate({ ...input, materials: catalog });
  expect(result.totals.totalAmount).toBe(45855);
  expect(result.commercialLines.map((line) => [line.materialName, line.unitPrice, line.selectedColor])).toEqual([
    ["Catalog panel", 120, "White"], ["Catalog moulding", 135, "Blue"],
  ]);
});

it("deduplicates catalog lookups and avoids an empty database read", async () => {
  findMany.mockResolvedValue([]);
  expect(await loadReferencedMaterials([])).toEqual([]);
  expect(findMany).not.toHaveBeenCalled();
  await loadReferencedMaterials(["panel", "moulding", "panel"]);
  expect(findMany).toHaveBeenCalledWith({ where: { id: { in: ["panel", "moulding"] } } });
});
