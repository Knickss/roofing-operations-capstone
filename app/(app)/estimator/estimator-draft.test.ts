import { describe, expect, it } from "vitest";
import {
  EMPTY_ESTIMATOR_DRAFT,
  ESTIMATOR_DRAFT_STORAGE_KEY,
  ESTIMATOR_DRAFT_VERSION,
  clearEstimatorDraft,
  createEstimatorDraft,
  isEmptyEstimatorDraft,
  loadEstimatorDraft,
  parseEstimatorDraft,
  saveEstimatorDraft,
  subscribeEstimatorDraft,
  type EstimatorDraftStorage,
} from "./estimator-draft";
import {
  makeAddOnDraft,
  makeRoofDraft,
  makeRunDraft,
} from "./estimator-form";

function memoryStorage(
  initial: Record<string, string> = {},
): EstimatorDraftStorage {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return store.get(key) ?? null;
    },
    setItem(key, value) {
      store.set(key, value);
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

const sampleDraft = createEstimatorDraft({
  clientName: "  Acme Roofing  ",
  clientPhone: "09123456789",
  roofTakeoffs: [
    {
      ...makeRoofDraft(1, "roof-1"),
      materialId: "roof-mat",
      widthM: "10",
      lengthM: "6",
    },
  ],
  runs: [
    {
      ...makeRunDraft("run-1"),
      materialId: "gutter-1",
      lengthM: "8.2",
    },
  ],
  addOns: [
    {
      ...makeAddOnDraft("addon-1"),
      materialId: "hw-1",
      quantity: "3",
    },
  ],
  contingencies: {
    "gutter-1::": { extraStockPieces: "2", reason: "handling" },
  },
  nextRoofNumber: 2,
});

describe("parseEstimatorDraft", () => {
  it("restores old drafts without losing their measurements", () => {
    const legacy = Object.fromEntries(Object.entries(sampleDraft).filter(([key]) => key !== "clientPhone"));
    expect(parseEstimatorDraft(legacy)).toEqual({ ...sampleDraft, clientPhone: "" });
    expect(parseEstimatorDraft({ ...sampleDraft, clientPhone: 9123456789 })).toBeNull();
  });
  it("restores a versioned draft including incomplete inputs", () => {
    expect(parseEstimatorDraft(sampleDraft)).toEqual(sampleDraft);
  });

  it("rejects unknown versions and malformed rows", () => {
    expect(parseEstimatorDraft({ ...sampleDraft, version: 3 })).toBeNull();
    expect(
      parseEstimatorDraft({
        ...sampleDraft,
        roofTakeoffs: [{ id: "roof-1" }],
      }),
    ).toBeNull();
    expect(parseEstimatorDraft(null)).toBeNull();
  });
});

describe("isEmptyEstimatorDraft", () => {
  it("preserves a draft containing only a phone number", () => {
    expect(isEmptyEstimatorDraft({ ...EMPTY_ESTIMATOR_DRAFT, clientPhone: "09" })).toBe(false);
  });
  it("treats a blank form as empty", () => {
    expect(isEmptyEstimatorDraft(EMPTY_ESTIMATOR_DRAFT)).toBe(true);
    expect(isEmptyEstimatorDraft(sampleDraft)).toBe(false);
  });
});

describe("estimator draft storage", () => {
  it("round-trips a saved draft", () => {
    const storage = memoryStorage();
    saveEstimatorDraft(sampleDraft, storage);

    expect(loadEstimatorDraft(storage)).toEqual(sampleDraft);
  });

  it("clears storage for an empty draft and on reset", () => {
    const storage = memoryStorage({
      [ESTIMATOR_DRAFT_STORAGE_KEY]: JSON.stringify(sampleDraft),
    });

    saveEstimatorDraft(
      createEstimatorDraft({
        clientName: "",
        roofTakeoffs: [],
        runs: [],
        addOns: [],
        contingencies: {},
        nextRoofNumber: 1,
      }),
      storage,
    );
    expect(storage.getItem(ESTIMATOR_DRAFT_STORAGE_KEY)).toBeNull();

    saveEstimatorDraft(sampleDraft, storage);
    clearEstimatorDraft(storage);
    expect(loadEstimatorDraft(storage)).toBeNull();
  });

  it("ignores corrupt stored JSON", () => {
    const storage = memoryStorage({
      [ESTIMATOR_DRAFT_STORAGE_KEY]: "{not-json",
    });
    expect(loadEstimatorDraft(storage)).toBeNull();
  });

  it("notifies subscribers when the draft changes", () => {
    const storage = memoryStorage();
    let notifications = 0;
    const unsubscribe = subscribeEstimatorDraft(() => {
      notifications += 1;
    });

    saveEstimatorDraft(sampleDraft, storage);
    clearEstimatorDraft(storage);
    unsubscribe();

    expect(notifications).toBe(2);
  });

  it("keeps the current draft schema version", () => {
    expect(sampleDraft.version).toBe(ESTIMATOR_DRAFT_VERSION);
  });
});
