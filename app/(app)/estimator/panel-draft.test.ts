import { describe, expect, it } from "vitest";
import { EMPTY_ESTIMATOR_DRAFT, ESTIMATOR_DRAFT_STORAGE_KEY, LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY,
  createEstimatorDraft, parseEstimatorDraft, loadEstimatorDraft, saveEstimatorDraft, clearEstimatorDraft, isEmptyEstimatorDraft } from "./estimator-draft";
import { makeSpandrelDraft, makeDeckingDraft, makeRoofDraft, buildEstimatorRequest } from "./estimator-form";
import { collectDraftMaterialIds, estimatorDraftsEqual, estimatorDraftToCreateInput, parseQuotationDraftWrite } from "@/lib/quotations/draft-payload";
import { spandrelMaterial, mouldingMaterial, deckingMaterial } from "@/lib/estimator/test-fixtures";

const panels = [spandrelMaterial(), mouldingMaterial(), deckingMaterial()];

it("starts new sections empty and requires explicitly added blank rows to be completed or removed", () => {
  const complete = { ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6" };
  const base = createEstimatorDraft({ ...EMPTY_ESTIMATOR_DRAFT, clientName: "Panel customer", clientPhone: "09123456789", spandrelTakeoffs: [complete] });
  expect(estimatorDraftToCreateInput(base, panels).estimator.roofTakeoffs).toEqual([]);
  for (const patch of [
    { roofTakeoffs: [makeRoofDraft(1, "blank-roof")] },
    { spandrelTakeoffs: [complete, makeSpandrelDraft(2, "blank-spandrel")] },
    { deckingTakeoffs: [makeDeckingDraft(1, "blank-deck")] },
  ]) expect(() => estimatorDraftToCreateInput({ ...base, ...patch }, panels)).toThrow(/Select/);
});
const sample = createEstimatorDraft({ ...EMPTY_ESTIMATOR_DRAFT, clientName: "Panel customer", clientPhone: "09123456789",
  spandrelTakeoffs: [{ ...makeSpandrelDraft(7, "ceiling"), materialId: "spandrel", widthM: "72.000", panelLengthM: "0.600",
    moulding: { materialId: "moulding", selectedColor: "" } }],
  deckingTakeoffs: [{ ...makeDeckingDraft(4, "deck"), materialId: "decking", widthM: "10", panelLengthM: "6" }],
});

describe("panel draft contracts", () => {
  it("restores text, identities, selections and stable numbering without catalog access", () => {
    expect(parseEstimatorDraft(JSON.parse(JSON.stringify(sample)))).toEqual(sample);
    expect(sample.nextSpandrelNumber).toBe(8);
    expect(sample.nextDeckingNumber).toBe(5);
    expect(collectDraftMaterialIds(sample)).toEqual(["spandrel", "moulding", "decking"]);
    expect(isEmptyEstimatorDraft({ ...EMPTY_ESTIMATOR_DRAFT, spandrelTakeoffs: [makeSpandrelDraft(1, "new")] })).toBe(false);
    expect(parseEstimatorDraft({ ...sample, spandrelTakeoffs: [makeSpandrelDraft(1, "new")] })?.spandrelTakeoffs[0].widthM).toBe("");
  });

  it.each([
    { spandrelTakeoffs: undefined }, { deckingTakeoffs: null }, { nextSpandrelNumber: Infinity }, { nextDeckingNumber: -1 },
    { spandrelTakeoffs: Array(33).fill(sample.spandrelTakeoffs[0]) },
    { spandrelTakeoffs: [sample.spandrelTakeoffs[0], sample.spandrelTakeoffs[0]] },
    { spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], kind: "DECKING" }] },
    { spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], widthM: 72 }] },
    { spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], moulding: null }] },
    { spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], moulding: { materialId: "moulding", selectedColor: 1 } }] },
    { deckingTakeoffs: [{ ...sample.deckingTakeoffs[0], moulding: { materialId: "moulding", selectedColor: "" } }] },
  ])("rejects malformed persisted sections: %j", (override) => {
    expect(parseEstimatorDraft({ ...sample, ...override })).toBeNull();
    expect(() => parseQuotationDraftWrite({ ...sample, ...override })).toThrow();
  });

  it("upgrades a v1 browser/server payload without losing measurements or client data", () => {
    const legacy = { version: 1, clientName: "Legacy", clientPhone: "09123456789",
      roofTakeoffs: [{ ...makeRoofDraft(1, "old-roof"), widthM: "12.3456", lengthM: "6" }],
      runs: [], addOns: [], contingencies: {}, nextRoofNumber: 12 };
    const store = new Map([[LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY, JSON.stringify(legacy)]]);
    const storage = { getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    const restored = loadEstimatorDraft(storage)!;
    expect(restored).toMatchObject({ ...legacy, version: 2, spandrelTakeoffs: [], deckingTakeoffs: [], nextSpandrelNumber: 1, nextDeckingNumber: 1 });
    expect(parseQuotationDraftWrite(legacy)).toEqual(restored);
    expect(store.has(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY)).toBe(true);
    saveEstimatorDraft(restored, { ...storage, setItem: () => { throw new Error("quota"); } });
    expect(store.has(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY)).toBe(true);
    saveEstimatorDraft(restored, storage);
    expect(store.has(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY)).toBe(false);
    expect(store.has(ESTIMATOR_DRAFT_STORAGE_KEY)).toBe(true);
    expect(loadEstimatorDraft(storage)).toEqual(restored);
    store.set(LEGACY_ESTIMATOR_DRAFT_STORAGE_KEY, JSON.stringify(legacy));
    clearEstimatorDraft(storage);
    expect(loadEstimatorDraft(storage)).toBeNull();
  });

  it("includes all panel fields and numbering in draft comparisons", () => {
    expect(estimatorDraftsEqual(sample, { ...sample })).toBe(true);
    for (const changed of [
      { ...sample, nextDeckingNumber: 10 }, { ...sample, deckingTakeoffs: [] },
      { ...sample, spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], panelLengthM: "0.601" }] },
      { ...sample, spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], moulding: undefined }] },
      { ...sample, spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], moulding: { materialId: "other", selectedColor: "Blue" } }] },
    ]) expect(estimatorDraftsEqual(sample, changed)).toBe(false);
    expect(estimatorDraftsEqual(sample, Object.fromEntries(Object.entries(sample).reverse()) as typeof sample)).toBe(true);
  });

  it.each(["spandrel", "decking"])("converts %s-only forms to a server-recalculable request", (kind) => {
    const draft = { ...sample, ...(kind === "spandrel" ? { deckingTakeoffs: [] } : { spandrelTakeoffs: [] }) };
    const input = estimatorDraftToCreateInput(draft, panels);
    expect(input.estimator.roofTakeoffs).toEqual([]);
    expect(input.estimator.spandrelTakeoffs).toHaveLength(kind === "spandrel" ? 1 : 0);
    expect(input.estimator.deckingTakeoffs).toHaveLength(kind === "decking" ? 1 : 0);
  });

  it.each(["0", "NaN", "0.6001", "100.001"])("rejects invalid panel length %s without rounding", (panelLengthM) => {
    const input = { ...sample, spandrelTakeoffs: [{ ...sample.spandrelTakeoffs[0], panelLengthM }] };
    expect(() => estimatorDraftToCreateInput(input, panels)).toThrow();
  });

  it("validates nested product eligibility and catalog-listed colors", () => {
    const built = buildEstimatorRequest({ ...sample, groups: [], materialById: new Map(panels.map((material) => [material.id, material])) });
    expect(built.ok).toBe(true);
    expect(() => estimatorDraftToCreateInput(sample, panels.filter((material) => material.id !== "moulding"))).toThrow(/moulding/);
    const colored = panels.map((material) => ({ ...material, allowedColors: ["Red"] }));
    expect(() => estimatorDraftToCreateInput(sample, colored)).toThrow(/color/);
    expect(() => estimatorDraftToCreateInput(sample, panels.map((material) => ({ ...material, availability: "UNAVAILABLE" })))).toThrow(/available/);
  });
});
