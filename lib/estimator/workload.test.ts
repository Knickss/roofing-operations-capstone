import { describe, expect, it } from "vitest";
import { assertEstimatorWorkload } from "./workload";
import { estimatorMaterial, spandrelMaterial, spandrelTakeoff } from "./test-fixtures";
import { EstimatorValidationError } from "./types";
import { parseEstimatorRequest, type EstimatorRequestInput } from "./request";
const material = estimatorMaterial();
const run = { id: "run", label: "Run", materialId: material.id, lengthMm: 4000, quantity: 1 };

it("identifies the affected panel entry for invalid server catalog coverage", () => {
  const input = { spandrelTakeoffs: [spandrelTakeoff({ materialId: "valid" }), spandrelTakeoff({ id: "second" })] };
  try {
    assertEstimatorWorkload(input, [spandrelMaterial({ id: "valid" }), spandrelMaterial({ effectiveCoverage: 0 })]);
    throw new Error("Expected invalid catalog coverage");
  } catch (error) {
    expect(error).toBeInstanceOf(EstimatorValidationError);
    expect((error as EstimatorValidationError).issues).toContainEqual(expect.objectContaining({ field: "spandrelTakeoffs[1].effectiveCoverageM", materialId: "spandrel" }));
  }
});

describe("aggregate estimator preflight", () => {
  it("accepts 2,000 copies and exactly 5,000 cuts across groups", () => {
    const second = estimatorMaterial({ id: "second" });
    expect(() => assertEstimatorWorkload({ fixedRuns: [
      { ...run, quantity: 1000 }, { ...run, id: "second", materialId: second.id, lengthMm: 6000, quantity: 1000 },
    ] }, [material, second])).not.toThrow();
  });
  it("rejects individually acceptable material/color groups exceeding the combined cut budget", () => {
    const second = estimatorMaterial({ id: "second" });
    const first = { ...run, lengthMm: 6000, quantity: 1000 };
    const last = { ...first, id: "second", materialId: second.id, selectedColor: "Blue" };
    expect(() => assertEstimatorWorkload({ fixedRuns: [first] }, [material])).not.toThrow();
    expect(() => assertEstimatorWorkload({ fixedRuns: [last] }, [second])).not.toThrow();
    expect(() => assertEstimatorWorkload({ fixedRuns: [first, last] }, [material, second])).toThrow("5000 total fixed-run cuts");
  });
  it("rejects exactly one cut over with quantities still supported", () => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, lengthMm: 6000, quantity: 1000 },
      { ...run, id: "second", lengthMm: 4000, quantity: 999 },
      { ...run, id: "last", lengthMm: 6000 }] }, [material])).toThrow("5000 total fixed-run cuts");
  });
  it.each([2001, Number.MAX_SAFE_INTEGER])("rejects excessive quantities without expansion: %s", (quantity) => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, quantity }] }, [material])).toThrow("2000 total fixed-run copies");
  });
  it.each([Number.MAX_SAFE_INTEGER, 1_000_000_000])("rejects enormous safe lengths without expansion: %s", (lengthMm) => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, lengthMm }] }, [material])).toThrow();
  });
  it.each([0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1])("preserves invalid quantity rejection: %s", (quantity) => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, quantity }] }, [material])).toThrow();
  });
  it.each([{ stockLengthMm: 0 }, { stockLengthMm: 1.5 }, { overlapMm: -1 }, { overlapMm: 2440 },
    { overlapMm: null }, { minimumReusableOffcutMm: null }])("rejects invalid catalog rules: %j", (override) => {
    expect(() => assertEstimatorWorkload({ fixedRuns: [run] }, [estimatorMaterial(override)]))
      .toThrow("invalid stock, overlap, or reusable-offcut rules");
  });
  it("rejects excessive lengths before unsafe catalog join arithmetic", () => {
    const stock = estimatorMaterial({ stockLengthMm: Number.MAX_SAFE_INTEGER - 1, overlapMm: Number.MAX_SAFE_INTEGER - 2 });
    expect(() => assertEstimatorWorkload({ fixedRuns: [{ ...run, lengthMm: Number.MAX_SAFE_INTEGER }] }, [stock]))
      .toThrow("1000 m per run");
  });
  it("preserves the long-run example without changing its input", () => {
    const input: EstimatorRequestInput = { fixedRuns: [{ ...run, lengthMm: 30000, quantity: 2 }] };
    const before = JSON.stringify(input);
    assertEstimatorWorkload(input, [material]);
    expect(JSON.stringify(input)).toBe(before);
  });
  it.each([["roofTakeoffs", 32], ["fixedRuns", 200], ["manualAddOns", 100], ["contingencies", 200]] as const)
    ("checks all %s counts before parsing rows", (key, maximum) => {
      expect(() => parseEstimatorRequest({ fixedRuns: [run], [key]: Array(maximum + 1).fill(null) })).toThrow(`at most ${maximum} entries`);
    });
  it.each([["id", 256], ["materialId", 256], ["label", 512], ["selectedColor", 256]] as const)
    ("caps raw %s before trimming and accepts the exact boundary", (key, maximum) => {
      expect(() => parseEstimatorRequest({ fixedRuns: [{ ...run, [key]: "x".repeat(maximum) }] })).not.toThrow();
      expect(() => parseEstimatorRequest({ fixedRuns: [{ ...run, [key]: " ".repeat(maximum + 1) }] })).toThrow("UTF-16");
    });
  it("counts supplementary text in UTF-16 without narrowing roof snapshot bounds", () => {
    const roof = { id: "😀".repeat(128), label: "😀".repeat(200), materialId: "roof", selectedColor: "😀".repeat(100),
      widthM: 1, lengthM: 1, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" };
    expect(() => parseEstimatorRequest({ roofTakeoffs: [roof] })).not.toThrow();
    expect(() => parseEstimatorRequest({ roofTakeoffs: [{ ...roof, id: `${roof.id}x` }] })).toThrow("UTF-16");
    expect(() => parseEstimatorRequest({ roof: { ...roof, id: undefined, label: undefined } })).not.toThrow();
  });
  it("bounds contingency reasons on the raw string", () => {
    expect(() => parseEstimatorRequest({ fixedRuns: [run], contingencies: [{ materialId: material.id, extraStockPieces: 1, reason: "x".repeat(1024) }] })).not.toThrow();
    expect(() => parseEstimatorRequest({ fixedRuns: [run], contingencies: [{ materialId: material.id, extraStockPieces: 1, reason: " ".repeat(1025) }] })).toThrow("UTF-16");
  });
});
