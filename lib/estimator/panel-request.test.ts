import { describe, expect, it } from "vitest";
import { calculateEstimate } from "./calculate-estimate";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { collectEstimatorMaterialIds, parseEstimatorRequest, parseQuotationCreate } from "./request";
import { deckingMaterial, deckingTakeoff, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "./test-fixtures";

describe("panel request boundaries", () => {
  it.each(["SPANDREL", "DECKING"] as const)("accepts %s-only requests at calculation and quotation parsing gates", (kind) => {
    const input = kind === "SPANDREL" ? { spandrelTakeoffs: [spandrelTakeoff()] } : { deckingTakeoffs: [deckingTakeoff()] };
    expect(collectEstimatorMaterialIds(parseEstimatorRequest(input))).toEqual([kind === "SPANDREL" ? "spandrel" : "decking"]);
    const quotation = parseQuotationCreate({ ...input, clientName: "Customer", clientPhone: "09123456789" });
    expect(quotation.mode).toBe("ESTIMATOR");
    expect(quotation.estimator).toEqual(parseEstimatorRequest(input));
  });

  it("collects panels, nested mouldings, and other selections once", () => {
    const input = parseEstimatorRequest({ spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } }),
      spandrelTakeoff({ id: "other", moulding: { materialId: "other-moulding" } })], deckingTakeoffs: [deckingTakeoff()],
      manualAddOns: [{ id: "manual", materialId: "moulding", quantity: 1 }] });
    expect(collectEstimatorMaterialIds(input)).toEqual(["spandrel", "moulding", "other-moulding", "decking"]);
  });

  it("ignores spoofed catalog, derived, money, pitch, waste and snapshot fields", () => {
    const takeoff = spandrelTakeoff({ moulding: { materialId: "moulding" } });
    const input = parseEstimatorRequest({ materials: [{ id: "spandrel", unitPrice: 0.01 }], totalAmount: 0.01,
      mouldingResults: [{ pieceCount: 1 }], snapshot: { totalAmount: 0.01 }, spandrelTakeoffs: [{ ...takeoff,
        unitPrice: 0.01, effectiveCoverageM: 100, panelCount: 1, totalLinearMeters: 1, subtotal: 0.01,
        pitchDegrees: 60, lengthMode: "HORIZONTAL_RUN", wasteFactor: 10, extraStockPieces: 20,
        moulding: { ...takeoff.moulding, pieceCount: 1, perimeterM: 1, usableLengthM: 999,
          overlapMm: 999, stockLengthMm: 999, unitPrice: 0.01, subtotal: 0.01 } }] });
    expect(input.spandrelTakeoffs).toEqual([takeoff]);
    const result = calculateEstimate({ ...input, materials: [spandrelMaterial(), mouldingMaterial()] });
    expect(result.spandrelResults[0]).toMatchObject({ panelCount: 515, totalLinearMeters: 309 });
    expect(result.mouldingResults[0]).toMatchObject({ pieceCount: 65, usableLengthM: 2.25 });
    expect(result.totals.totalAmount).toBe(31220);
    expect(result.groupPlans).toEqual([]);
    expect(result.snapshot.spandrelTakeoffs[0]).not.toHaveProperty("wasteFactor");
    const deckInput = parseEstimatorRequest({ deckingTakeoffs: [{ ...deckingTakeoff(), unitPrice: 0.01,
      effectiveCoverage: 123, panelCount: 1, quantity: 1 }] });
    expect(calculateEstimate({ ...deckInput, materials: [deckingMaterial()] }).totals.totalAmount).toBe(33000);
  });

  it.each([{}, { moulding: { materialId: "moulding" } }, { mouldingResults: [{ pieceCount: 65 }] },
    { spandrelTakeoffs: [], deckingTakeoffs: [] }, { manualAddOns: [{ id: "m", materialId: "moulding", quantity: 1 }] }])
    ("rejects empty or standalone moulding requests: %j", (body) => {
      expect(() => parseEstimatorRequest(body)).toThrow("Provide a roof, spandrel, or decking");
    });

  it.each([null, "spandrel", {}, { ...spandrelTakeoff(), kind: "DECKING" },
    { ...spandrelTakeoff(), materialId: "" }, { ...spandrelTakeoff(), widthM: "72" },
    { ...spandrelTakeoff(), panelLengthM: null }, { ...spandrelTakeoff(), widthM: NaN },
    { ...spandrelTakeoff(), moulding: null }, { ...spandrelTakeoff(), moulding: [] },
    { ...spandrelTakeoff(), moulding: {} }, { ...spandrelTakeoff(), moulding: { materialId: " " } }])
    ("validates every nested spandrel input: %j", (row) => {
      expect(() => parseEstimatorRequest({ spandrelTakeoffs: [row] })).toThrow();
    });
  it("rejects a decking moulding association and malformed section types", () => {
    expect(() => parseEstimatorRequest({ deckingTakeoffs: [{ ...deckingTakeoff(), moulding: { materialId: "m" } }] })).toThrow("spandrel takeoff");
    expect(() => parseEstimatorRequest({ spandrelTakeoffs: {} })).toThrow("array");
    expect(() => parseEstimatorRequest({ deckingTakeoffs: null })).toThrow("array");
  });

  it.each(["spandrelTakeoffs", "deckingTakeoffs"] as const)("accepts 32 %s and rejects excess raw counts", (section) => {
    const row = section === "spandrelTakeoffs" ? spandrelTakeoff() : deckingTakeoff();
    expect(parseEstimatorRequest({ [section]: Array.from({ length: limits.panelTakeoffs }, (_, index) => ({ ...row, id: `entry-${index}` })) })[section]).toHaveLength(32);
    expect(() => parseEstimatorRequest({ [section]: Array(33).fill(null) })).toThrow("at most 32 entries");
  });
  it.each(["id", "label", "materialId", "selectedColor"] as const)("bounds panel %s before trimming", (key) => {
    const max = key === "label" ? limits.label : key === "selectedColor" ? limits.selectedColor : limits.id;
    expect(() => parseEstimatorRequest({ spandrelTakeoffs: [{ ...spandrelTakeoff(), [key]: " ".repeat(max + 1) }] })).toThrow(`at most ${max}`);
  });
  it.each(["materialId", "selectedColor"] as const)("bounds nested moulding %s", (key) => {
    const max = key === "selectedColor" ? limits.selectedColor : limits.id;
    expect(() => parseEstimatorRequest({ spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "m", [key]: "x".repeat(max + 1) } })] })).toThrow(`at most ${max}`);
  });
});
