import { beforeEach, expect, it, vi } from "vitest";
import { createEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { makeRoofDraft, makeSpandrelDraft, makeDeckingDraft } from "@/app/(app)/estimator/estimator-form";
import { estimatorMaterial, spandrelMaterial, mouldingMaterial, deckingMaterial } from "@/lib/estimator/test-fixtures";
import { parseQuotationClientPhone } from "@/lib/estimator/request";
import { estimatorDraftToCreateInput } from "./draft-payload";

const catalog = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/estimator/server-catalog", () => ({
  loadLockedReferencedMaterials: catalog.load,
  adaptEstimatorMaterial: (value: unknown) => value,
}));
import { prisma } from "@/lib/prisma";
import { parseCompleteQuotationDraftWrite as validateDraft } from "./validate-draft";
const parseCompleteQuotationDraftWrite = (value: unknown) => validateDraft(value, prisma);

const material = estimatorMaterial({ id: "roof", category: "ROOFING", unitType: "METER", effectiveCoverage: 1, ffdEligible: false, allowedColors: [] });
const draft = createEstimatorDraft({ clientName: "Bob", clientPhone: "09123456789",
  roofTakeoffs: [{ ...makeRoofDraft(1, "roof-1"), materialId: "roof", widthM: "1", lengthM: "1" }],
  runs: [], addOns: [], contingencies: {}, nextRoofNumber: 2,
});

beforeEach(() => {
  vi.resetAllMocks();
  catalog.load.mockResolvedValue([material]);
});

it("accepts the example number throughout a serialized draft save and issue", async () => {
  const body = JSON.parse(JSON.stringify({ payload: draft }));
  const saved = await parseCompleteQuotationDraftWrite(body);
  expect(saved.clientPhone).toBe("09123456789");
  expect(estimatorDraftToCreateInput(saved, [material]).clientPhone).toBe("09123456789");
});

it("accepts valid numbers with surrounding whitespace", async () => {
  expect((await parseCompleteQuotationDraftWrite({ payload: { ...draft, clientPhone: " 09123456789 " } })).clientPhone).toBe("09123456789");
});

it("reports a missing phone number at the server boundary", async () => {
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, clientPhone: "" } }))
    .rejects.toMatchObject({ issues: [{ field: "clientPhone" }] });
  expect(catalog.load).not.toHaveBeenCalled();
});

it("rejects a letter O in place of zero without restricting the numeric example", () => {
  expect(() => parseQuotationClientPhone("O9123456789")).toThrow();
  expect(parseQuotationClientPhone("09123456789")).toBe("09123456789");
});

it.each([["roofTakeoffs", 32], ["spandrelTakeoffs", 32], ["deckingTakeoffs", 32], ["runs", 200], ["addOns", 100]] as const)("rejects excessive draft %s before catalog access", async (key, maximum) => {
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, [key]: Array(maximum + 1).fill(null) } }))
    .rejects.toThrow(`at most ${maximum} entries`);
  expect(catalog.load).not.toHaveBeenCalled();
});

it.each([["id", 256], ["materialId", 256], ["label", 512], ["selectedColor", 256], ["widthM", 64], ["lengthM", 64], ["pitchDegrees", 64]] as const)
  ("rejects excessive raw draft %s before catalog access", async (key, maximum) => {
    await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft,
      roofTakeoffs: [{ ...draft.roofTakeoffs[0], [key]: " ".repeat(maximum + 1) }],
    } })).rejects.toThrow("UTF-16");
    expect(catalog.load).not.toHaveBeenCalled();
  });

it("rejects excessive draft contingency count/key/numeric text before catalog access", async () => {
  for (const contingencies of [Object.fromEntries(Array.from({ length: 201 }, (_, index) => [String(index), { extraStockPieces: "0" }])),
    { ["x".repeat(2049)]: { extraStockPieces: "0" } }, { group: { extraStockPieces: "0".repeat(65) } },
    { group: { extraStockPieces: "0", reason: "x".repeat(1025) } }]) {
    await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, contingencies } })).rejects.toThrow();
  }
  expect(catalog.load).not.toHaveBeenCalled();
});

it("rejects aggregate draft work at save time, without expanding cuts", async () => {
  const gutter = estimatorMaterial();
  catalog.load.mockResolvedValue([gutter]);
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, roofTakeoffs: [],
    runs: [{ id: "run", label: "", materialId: gutter.id, selectedColor: "", lengthM: "6", quantity: "2000" }],
  } })).rejects.toThrow("5000 total fixed-run cuts");
});

it.each([
  { widthM: "500.001" }, { lengthM: "100.001", lengthMode: "SLOPE_LENGTH" as const },
  { lengthM: "100", pitchDegrees: "15", lengthMode: "HORIZONTAL_RUN" as const },
])("rejects numeric roof bounds in a serialized draft save and saved-draft conversion: %j", async (override) => {
  const payload = { ...draft, roofTakeoffs: [{ ...draft.roofTakeoffs[0], ...override }] };
  const original = JSON.stringify(payload);
  await expect(parseCompleteQuotationDraftWrite(JSON.parse(JSON.stringify({ payload })))).rejects.toThrow();
  expect(() => estimatorDraftToCreateInput(payload, [material])).toThrow();
  expect(JSON.stringify(payload)).toBe(original);
});

it("rejects excessive spare quantities even for a removed draft group", async () => {
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, contingencies: { removed: { extraStockPieces: "1001" } } } })).rejects.toThrow("1000 per material/color group");
});

it("rejects a calculated amount above the POS ceiling during draft saving", async () => {
  catalog.load.mockResolvedValue([estimatorMaterial({ ...material, unitPrice: 1e308 })]);
  await expect(parseCompleteQuotationDraftWrite({ payload: draft })).rejects.toThrow("supported POS amount limit");
});

it("rejects draft run lengths above 1000 m before millimeter rounding can hide the excess", async () => {
  const gutter = estimatorMaterial();
  catalog.load.mockResolvedValue([gutter]);
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft, roofTakeoffs: [],
    runs: [{ id: "run", label: "Run", materialId: gutter.id, selectedColor: "", lengthM: "1000.0004", quantity: "1" }],
  } })).rejects.toThrow("1000 m per run");
});

it.each(["spandrel", "decking"])("saves a complete %s-only draft using loaded catalog data", async (kind) => {
  catalog.load.mockResolvedValue([spandrelMaterial(), mouldingMaterial(), deckingMaterial()]);
  const payload = createEstimatorDraft({ ...draft, roofTakeoffs: [],
    spandrelTakeoffs: kind === "spandrel" ? [{ ...makeSpandrelDraft(1, "ceiling"), materialId: "spandrel", widthM: "72", panelLengthM: "0.6",
      moulding: { materialId: "moulding", selectedColor: "" } }] : [],
    deckingTakeoffs: kind === "decking" ? [{ ...makeDeckingDraft(1, "deck"), materialId: "decking", widthM: "10", panelLengthM: "6" }] : [],
  });
  expect(await parseCompleteQuotationDraftWrite({ payload })).toEqual(payload);
  expect(catalog.load.mock.calls[0][0]).toEqual(kind === "spandrel" ? ["spandrel", "moulding"] : ["decking"]);
});

it.each([["id", 256], ["materialId", 256], ["label", 512], ["selectedColor", 256], ["widthM", 64], ["panelLengthM", 64]] as const)
  ("rejects excessive raw panel %s before catalog access", async (key, maximum) => {
    await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft,
      spandrelTakeoffs: [{ ...makeSpandrelDraft(1, "ceiling"), [key]: "x".repeat(maximum + 1) }],
    } })).rejects.toThrow("UTF-16");
    expect(catalog.load).not.toHaveBeenCalled();
  });

it.each([["materialId", 256], ["selectedColor", 256]] as const)("rejects excessive raw moulding %s before catalog access", async (key, maximum) => {
  await expect(parseCompleteQuotationDraftWrite({ payload: { ...draft,
    spandrelTakeoffs: [{ ...makeSpandrelDraft(1, "ceiling"), moulding: { materialId: "moulding", selectedColor: "", [key]: "x".repeat(maximum + 1) } }],
  } })).rejects.toThrow("UTF-16");
  expect(catalog.load).not.toHaveBeenCalled();
});
