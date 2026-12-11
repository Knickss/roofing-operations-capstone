import { describe, expect, it } from "vitest";
import {
  ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M,
  isMeterSoldRoofSheet,
  suggestedRoofSheetCoverageM,
  isRoofingRoofCoverageProfile,
} from "./coverage";

describe("roof sheet effective coverage", () => {
  it("suggests 1.00 m only as a UI/import default for meter-sold roof sheets", () => {
    expect(ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M).toBe(1);
    expect(isMeterSoldRoofSheet("ROOFING", "METER")).toBe(true);
    expect(suggestedRoofSheetCoverageM("ROOFING", "METER")).toBe(1);
  });

  it("limits import coverage fallback to confirmed sample profiles", () => {
    expect(isRoofingRoofCoverageProfile("RIBTYPE")).toBe(true);
    expect(isRoofingRoofCoverageProfile("CORRUGATED")).toBe(true);
    expect(isRoofingRoofCoverageProfile("WIDESPAN")).toBe(false);
    expect(isRoofingRoofCoverageProfile(null)).toBe(false);
  });

  it("does not suggest cover width for accessories or piece skylights", () => {
    expect(suggestedRoofSheetCoverageM("ACCESSORIES", "PIECE")).toBeNull();
    expect(suggestedRoofSheetCoverageM("ROOFING", "PIECE")).toBeNull();
    expect(isMeterSoldRoofSheet("ROOFING", "PIECE")).toBe(false);
  });
});
