import { describe, expect, it } from "vitest";
import { panelPreviewFixture } from "@/lib/quotation-preview.test-fixtures";
import { recoverUntouchedRevision, restoreRevisionInput } from "./revision-input";
import { estimatorGroupKey } from "@/lib/estimator";

describe("quotation revision input compatibility", () => {
  it("restores old moulding snapshots from saved calculation evidence without changing the source", () => {
    const { quotation } = panelPreviewFixture(true);
    const originalSnapshot = structuredClone(quotation.calculationSnapshot!);
    const snapshot = { ...originalSnapshot, materials: originalSnapshot.materials.map((material) => ({ ...material, mouldingUsableLengthMm: undefined })) };
    const source = { ...quotation, calculationSnapshot: snapshot, items: quotation.items.map((item) => ({ ...item, selectedColor: item.selectedColor ?? null,
      material: { category: item.material.category!, unitType: item.material.unitType!, profile: null } })) };
    const before = JSON.stringify(source);
    const result = restoreRevisionInput(source);
    expect(result.note).toBeNull();
    expect(result.payload.spandrelTakeoffs[0].widthM).toBe(String(snapshot.spandrelTakeoffs![0].widthM));
    expect(result.payload.runs).toHaveLength(snapshot.fixedRuns.length);
    expect(result.payload.addOns).toHaveLength(snapshot.manualAddOns!.length);
    expect(JSON.stringify(source)).toBe(before);
    // Simulate the fallback created by the old incompatible calculator.
    const fallback = restoreRevisionInput({ ...source, calculationSnapshot: null }).payload;
    expect(recoverUntouchedRevision(source, fallback)).toEqual(result.payload);
    expect(recoverUntouchedRevision(source, { ...fallback, clientName: "Staff-edited draft" })).toBeNull();
  });

  it("requires recovery when frozen moulding evidence conflicts or fails its own calculation", () => {
    const { quotation } = panelPreviewFixture(true);
    const originalSnapshot = structuredClone(quotation.calculationSnapshot!);
    const snapshot = { ...originalSnapshot,
      materials: originalSnapshot.materials.map((material) => ({ ...material, mouldingUsableLengthMm: undefined })),
      mouldingResults: originalSnapshot.mouldingResults!.map((result) => ({ ...result, pieceCount: result.pieceCount + 1 })),
    };
    const source = { ...quotation, calculationSnapshot: snapshot, items: quotation.items.map((item) => ({ ...item, selectedColor: item.selectedColor ?? null,
      material: { category: item.material.category!, unitType: item.material.unitType! } })) };
    expect(restoreRevisionInput(source).note).not.toBeNull();
  });
  it("restores roof, spandrel, decking, mouldings, fixed runs, contingencies, colors and manual add-ons without guessing", () => {
    const { quotation, result } = panelPreviewFixture(true);
    const source = { ...quotation, calculationSnapshot: result.snapshot, items: quotation.items.map((i) => ({ ...i, selectedColor: i.selectedColor ?? null,
      material: { category: i.material.category!, unitType: i.material.unitType!, profile: null } })) };
    const restored = restoreRevisionInput(source);
    expect(restored.note).toBeNull();
    expect(restored.payload.roofTakeoffs).toHaveLength(result.snapshot.roofTakeoffs.length);
    expect(restored.payload.spandrelTakeoffs).toHaveLength(result.snapshot.spandrelTakeoffs.length);
    expect(restored.payload.deckingTakeoffs).toHaveLength(result.snapshot.deckingTakeoffs.length);
    expect(restored.payload.runs).toHaveLength(result.snapshot.fixedRuns.length);
    expect(restored.payload.addOns).toHaveLength(result.snapshot.manualAddOns!.length);
    result.snapshot.contingencies.forEach((c) => expect(restored.payload.contingencies[estimatorGroupKey(c.materialId, c.selectedColor)]?.extraStockPieces).toBe(String(c.extraStockPieces)));
    expect(restored.payload.spandrelTakeoffs[0].moulding?.selectedColor).toBe("Brown");
    expect(restored.payload.deckingTakeoffs[0].selectedColor).toBe("Blue");
  });
  it("flags incomplete source inputs even when the omitted manual line shares a generated product", () => {
    const { quotation } = panelPreviewFixture(true);
    const source = { ...quotation, calculationSnapshot: { ...quotation.calculationSnapshot, manualAddOns: [] },
      items: quotation.items.map((i) => ({ ...i, selectedColor: i.selectedColor ?? null, material: { category: i.material.category!, unitType: i.material.unitType! } })) };
    expect(restoreRevisionInput(source).note).toMatch(/incomplete/);
  });
});
