import { describe, expect, it } from "vitest";
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { assertPanelCount, calculateMouldingDimensions, calculatePanelDimensions, panelMetersToMm } from "./panel-precision";

describe("panel application precision", () => {
  it.each([
    [0.42, 1, 0.14, 3, 3], [0.421, 1, 0.14, 4, 4],
    [72, 0.6, 0.14, 515, 309], [10, 6, 1, 10, 60],
    [10, 6, 0.46, 22, 132], [10, 6, 0.25, 40, 240],
    [1.001, 0.123, 0.143, 7, 0.861],
  ])("calculates W=%s, L=%s, C=%s without decimal ceiling errors", (width, length, coverage, panelCount, totalLinearMeters) => {
    expect(calculatePanelDimensions(width, length, coverage)).toMatchObject({ panelCount, totalLinearMeters });
  });

  it("accepts inclusive dimension limits and one millimeter without changing them", () => {
    expect(calculatePanelDimensions(limits.panelWidthM, limits.panelLengthM, limits.panelCoverageM)).toMatchObject({ widthM: 500, panelLengthM: 100, effectiveCoverageM: 10 });
    expect(panelMetersToMm(0.001, "length", 100)).toBe(1);
    expect(panelMetersToMm(1.001, "length", 100)).toBe(1001);
  });

  it.each([0, -1, NaN, Infinity, -Infinity, 0.0001, 0.1401, 1.0000000000000002, 100.001, Number.MAX_SAFE_INTEGER])(
    "rejects unsupported precision or dimensions: %s", (length) => {
      expect(() => calculatePanelDimensions(1, length, 0.14)).toThrow("application millimeter precision");
    });

  it.each([[500.001, 1, 1], [1, 1, 10.001], [1, 1, 0], [1, 1, 0.1401], [NaN, 1, 1]])(
    "validates width and authoritative coverage too", (width, length, coverage) => {
      expect(() => calculatePanelDimensions(width, length, coverage)).toThrow();
    });

  it("rejects unsafe integer conversions and derived count/meter overflows", () => {
    expect(() => panelMetersToMm(Number.MAX_SAFE_INTEGER, "length", Number.MAX_SAFE_INTEGER)).toThrow();
    expect(() => calculatePanelDimensions(500, 1, 0.001)).toThrow("Panel count");
    expect(() => calculatePanelDimensions(100, 100, 0.001)).toThrow("Panel billing quantity");
    expect(() => assertPanelCount(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => assertPanelCount(1.1)).toThrow();
    expect(() => assertPanelCount(limits.panelCount)).not.toThrow();
  });

  it("rounds takeoffs independently before commercial merging", () => {
    const entry = calculatePanelDimensions(0.15, 1, 0.14);
    expect(entry.panelCount * 2).toBe(4);
    expect(entry.totalLinearMeters * 2).toBe(4);
    expect(calculatePanelDimensions(0.3, 1, 0.14).panelCount).toBe(3);
  });

  it("uses the moulding divisor once and keeps separate perimeters", () => {
    expect(calculateMouldingDimensions(72, 0.6, 2250)).toEqual({ widthM: 72, panelLengthM: 0.6,
      perimeterM: 145.2, usableLengthM: 2.25, pieceCount: 65 });
    expect(calculateMouldingDimensions(0.125, 1, 2250).pieceCount).toBe(1);
    expect(calculateMouldingDimensions(0.126, 1, 2250).pieceCount).toBe(2);
    expect(calculateMouldingDimensions(0.15, 1, 2250).pieceCount * 2).toBe(4);
    expect(calculateMouldingDimensions(0.3, 1, 2250).pieceCount).toBe(2);
    expect(() => calculateMouldingDimensions(72, 0.6001, 2250)).toThrow();
  });

  it("uses configured lengths and integer ceilings at exact perimeter multiples", () => {
    expect(calculateMouldingDimensions(72, 0.6, 2000)).toMatchObject({ usableLengthM: 2, pieceCount: 73 });
    expect(calculateMouldingDimensions(72, 0.6, 2440)).toMatchObject({ usableLengthM: 2.44, pieceCount: 60 });
    expect(calculateMouldingDimensions(1, 1, 2000).pieceCount).toBe(2);
    expect(calculateMouldingDimensions(1.001, 1, 2000).pieceCount).toBe(3);
  });

  it.each([undefined, null, 0, -1, 2250.1, NaN, Infinity, 100001])("rejects invalid/missing configured millimeters: %s", (length) => {
    expect(() => calculateMouldingDimensions(72, 0.6, length as number)).toThrow("Usable moulding length");
  });
});
