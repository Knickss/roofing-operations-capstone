import { describe, expect, it } from "vitest";
import { ESTIMATOR_LIMITS } from "./estimator/limits";
import { formatPanelRequirement, parsePanelRequirementSnapshot } from "./panel-requirements";
import { MAX_ROOF_SHEET_BATCHES, type RoofingCut } from "./roof-sheet-requirements";
import { roundMoney } from "./sales/money";
import { assertDirectPanelBasketLimits, DIRECT_PANEL_LIMITS as limits, panelCutsSnapshot, parsePanelCuts } from "./direct-panel-requirements";

const spandrel = { id: "plain-spandrel", category: "SPANDREL", unitType: "METER" };
const deck = { id: "webdeck", category: "STEEL_DECKING", unitType: "METER" };
const cut = (panelCount = 1, panelLengthM = 1) => ({ panelCount, panelLengthM });
const roofCut: RoofingCut = { sheetCount: 1, length: 12, lengthUnit: "FOOT" };

describe("direct panel input and version-1 evidence", () => {
  it.each(["plain-spandrel", "woodseries-spandrel"])("keeps the owner-sized known count for %s without estimating a moulding", (id) => {
    const snapshot = panelCutsSnapshot({ ...spandrel, id }, "Woodgrain", [cut(515, 0.6)]);
    expect(snapshot).toEqual({ version: 1, kind: "SPANDREL", materialId: id, selectedColor: "Woodgrain",
      totalPanelCount: 515, totalLinearMeters: 309, batches: [{ sourceTakeoffId: "direct-panel-1",
        sourceTakeoffLabel: "Length group 1", panelCount: 515, panelLengthM: 0.6, totalLinearMeters: 309 }] });
    expect(roundMoney(snapshot.totalLinearMeters * 80)).toBe(24720);
    expect(snapshot).not.toHaveProperty("widthM");
    expect(snapshot).not.toHaveProperty("effectiveCoverageM");
    expect(snapshot).not.toHaveProperty("moulding");
    expect(snapshot).not.toHaveProperty("commercialSourceSnapshot");
  });

  it("retains every mixed decking length in entry order and uses one merged billing quantity", () => {
    const snapshot = panelCutsSnapshot(deck, null, [cut(10, 6), cut(5, 4)]);
    expect(snapshot).toMatchObject({ kind: "DECKING", totalPanelCount: 15, totalLinearMeters: 80,
      batches: [{ sourceTakeoffId: "direct-panel-1", panelCount: 10, panelLengthM: 6, totalLinearMeters: 60 },
        { sourceTakeoffId: "direct-panel-2", panelCount: 5, panelLengthM: 4, totalLinearMeters: 20 }] });
    expect(roundMoney(snapshot.totalLinearMeters * 550)).toBe(44000);
    expect(formatPanelRequirement(snapshot)).toEqual({ physicalQuantityText: "15 panels",
      lengthText: "10 × 6 m; 5 × 4 m", billingQuantityText: "80 linear meters billed" });
    expect(panelCutsSnapshot(deck, null, [cut(10, 6), cut(5, 6)]).batches).toHaveLength(2);
  });

  it.each([[10, 60], [22, 132], [40, 240]])("accepts %s customer-supplied decking panels without a width or coverage", (panelCount, meters) => {
    expect(panelCutsSnapshot(deck, null, [cut(panelCount, 6)]).totalLinearMeters).toBe(meters);
  });

  it("sums integer millimeters exactly and rounds the final direct subtotal only once", () => {
    const snapshot = panelCutsSnapshot(spandrel, null, [cut(3, 0.125), cut(1, 0.001)]);
    expect(snapshot.totalLinearMeters).toBe(0.376);
    expect(snapshot.batches.map((batch) => batch.totalLinearMeters)).toEqual([0.375, 0.001]);
    expect(panelCutsSnapshot(spandrel, null, [cut(1, 0.1), cut(1, 0.2)]).totalLinearMeters).toBe(0.3);
    const merged = panelCutsSnapshot(spandrel, null, [cut(1, 0.375), cut(1, 0.375)]);
    expect(merged.totalLinearMeters).toBe(0.75);
    expect(roundMoney(merged.totalLinearMeters * 80.25)).toBe(60.19);
    expect(merged.batches.reduce((sum, batch) => sum + roundMoney(batch.totalLinearMeters * 80.25), 0)).toBe(60.18);
  });

  it("makes frozen defensive copies of raw groups and evidence", () => {
    const input = [cut(10, 6), cut(5, 4)];
    const cuts = parsePanelCuts(input);
    const snapshot = panelCutsSnapshot(deck, null, input);
    input[0].panelCount = 1;
    input.push(cut());
    expect(cuts).toEqual([cut(10, 6), cut(5, 4)]);
    expect(snapshot.totalPanelCount).toBe(15);
    expect(Object.isFrozen(cuts)).toBe(true);
    expect(cuts.every(Object.isFrozen)).toBe(true);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.batches)).toBe(true);
    expect(snapshot.batches.every(Object.isFrozen)).toBe(true);
    expect(Object.isFrozen(input)).toBe(false);
  });

  it("accepts inclusive count, length, group and meter boundaries", () => {
    expect(parsePanelCuts([cut(limits.panelsPerGroup, 0.001)])).toEqual([cut(100000, 0.001)]);
    expect(panelCutsSnapshot(deck, null, [cut(1, limits.panelLengthM)]).totalLinearMeters).toBe(100);
    const groups = Array.from({ length: limits.groupsPerLine }, () => cut(limits.panelsPerGroup, 0.001));
    const snapshot = panelCutsSnapshot(deck, null, groups);
    expect(snapshot).toMatchObject({ totalPanelCount: limits.totalPanels, totalLinearMeters: 3200 });
    expect(snapshot.batches).toHaveLength(32);
    expect(snapshot.batches[31].sourceTakeoffId).toBe("direct-panel-32");
    expect(parsePanelRequirementSnapshot(snapshot, { materialId: deck.id, selectedColor: null,
      quantity: 3200, unitTypeSnapshot: "METER" })).toEqual(snapshot);
    expect(panelCutsSnapshot(deck, null, [cut(100000, 10)]).totalLinearMeters).toBe(limits.totalLinearMeters);
  });

  it.each([undefined, null, "309", 309, {}, [], Array(1), Array.from({ length: limits.groupsPerLine + 1 }, () => cut())])(
    "rejects empty, malformed or excessive arrays: %j", (value) => {
      expect(() => parsePanelCuts(value)).toThrow();
    });

  it.each([null, [], 1, {}, { panelCount: 1 }, { panelLengthM: 1 }, { panelCount: "1", panelLengthM: 1 },
    { panelCount: 1, panelLengthM: "1" }, { panelCount: true, panelLengthM: 1 }, { panelCount: 1, panelLengthM: null },
    { ...cut(), kind: "DECKING" }, { ...cut(), totalLinearMeters: 1 }, { ...cut(), unitPrice: 1 },
    { ...cut(), lengthUnit: "FOOT" }, { ...cut(), widthM: 1 }])("rejects non-closed or nonnumeric groups: %j", (value) => {
    expect(() => parsePanelCuts([value])).toThrow(/only a numeric/);
  });

  it.each([0, -1, 1.5, NaN, Infinity, -Infinity, limits.panelsPerGroup + 1, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1])(
    "rejects malformed, excessive and unsafe counts: %s", (panelCount) => {
      expect(() => parsePanelCuts([cut(panelCount)])).toThrow(/positive safe integer/);
    });

  it.each([0, -1, NaN, Infinity, -Infinity, 0.0001, 0.1401, 1.0000000000000002, 100.001, Number.MAX_SAFE_INTEGER])(
    "rejects unsupported or excessive lengths: %s", (panelLengthM) => {
      expect(() => parsePanelCuts([cut(1, panelLengthM)])).toThrow(/millimeter precision/);
    });

  it("rejects per-line meter overflow instead of silently truncating it", () => {
    expect(() => parsePanelCuts([cut(100000, 10.001)])).toThrow(/1000000 m/);
    expect(() => parsePanelCuts([cut(100000, 10), cut(1, 0.001)])).toThrow(/1000000 m/);
    expect(() => parsePanelCuts([cut(100000, 100)])).toThrow(/1000000 m/);
  });

  it.each([{ category: "ROOFING" }, { category: "HARDWARE" }, { category: null }, { unitType: "PIECE" }, { unitType: "BOX" }])(
    "rejects incompatible authoritative materials: %j", (change) => {
      expect(() => panelCutsSnapshot({ ...spandrel, ...change }, null, [cut()])).toThrow(/does not support/);
    });

  it.each([{ id: "" }, { id: "x".repeat(ESTIMATOR_LIMITS.id + 1) }])("bounds material identity: %j", (change) => {
    expect(() => panelCutsSnapshot({ ...spandrel, ...change }, null, [cut()])).toThrow(/valid material\/color/);
  });

  it.each(["", "bad\ncolor", "x".repeat(ESTIMATOR_LIMITS.selectedColor + 1)])("bounds saved color: %j", (color) => {
    expect(() => panelCutsSnapshot(spandrel, color, [cut()])).toThrow(/valid material\/color/);
  });
});

describe("direct panel basket budgets", () => {
  it("reuses the installed panel and POS application limits", () => {
    expect(limits).toEqual({ groupsPerLine: 32, panelsPerGroup: 100000, panelLengthM: 100,
      totalPanels: 3200000, totalLinearMeters: 1000000, basketLines: 1000, totalLengthGroups: 1000 });
    expect(limits.basketLines).toBe(MAX_ROOF_SHEET_BATCHES);
  });

  it("counts panels and exact meters across product/color lines without budgeting roofing as panels", () => {
    const atCountLimit = { panelCuts: Array.from({ length: 32 }, () => cut(100000, 0.001)) };
    expect(() => assertDirectPanelBasketLimits([atCountLimit, { roofingCuts: [roofCut] }, {}])).not.toThrow();
    expect(() => assertDirectPanelBasketLimits([atCountLimit, { panelCuts: [cut(1, 0.001)] }])).toThrow(/3200000/);
    const atMeterLimit = [{ panelCuts: [cut(100000, 5)] }, { panelCuts: [cut(100000, 5)] }];
    expect(() => assertDirectPanelBasketLimits(atMeterLimit)).not.toThrow();
    expect(() => assertDirectPanelBasketLimits([...atMeterLimit, { panelCuts: [cut(1, 0.001)] }])).toThrow(/1000000 m/);
    expect(() => assertDirectPanelBasketLimits([{ panelCuts: [cut(1, 0.1)] }, { panelCuts: [cut(1, 0.2)] }])).not.toThrow();
  });

  it("caps combined roofing/panel groups at 1000 including mixed baskets", () => {
    const panels = { panelCuts: Array.from({ length: 32 }, () => cut()) };
    const roofs = { roofingCuts: Array.from({ length: 968 }, () => roofCut) };
    expect(() => assertDirectPanelBasketLimits([panels, roofs])).not.toThrow();
    expect(() => assertDirectPanelBasketLimits([panels, roofs, { panelCuts: [cut()] }])).toThrow(/1000 combined/);
    expect(() => assertDirectPanelBasketLimits([{ roofingCuts: Array(1001).fill(roofCut) }])).toThrow(/1000 combined/);
    expect(() => assertDirectPanelBasketLimits(Array.from({ length: 1000 }, () => ({ panelCuts: [cut()] })))).not.toThrow();
  });

  it("includes ordinary products in the 1000-line budget and rechecks merged panel groups", () => {
    expect(() => assertDirectPanelBasketLimits(Array.from({ length: 1000 }, () => ({})))).not.toThrow();
    expect(() => assertDirectPanelBasketLimits(Array.from({ length: 1001 }, () => ({})))).toThrow(/1000 basket lines/);
    expect(() => assertDirectPanelBasketLimits([{ panelCuts: Array.from({ length: 33 }, () => cut()) }])).toThrow(/32 panel length groups/);
    expect(() => assertDirectPanelBasketLimits([{ panelCuts: [] }])).toThrow(/between 1/);
    expect(() => assertDirectPanelBasketLimits([{ panelCuts: [cut()], roofingCuts: [roofCut] }])).toThrow(/both panel and roofing/);
  });
});
