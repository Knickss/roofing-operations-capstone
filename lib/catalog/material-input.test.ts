import { describe, expect, it } from "vitest";
import {
  parseMaterialEstimatorRules,
  parseMaterialListAvailability,
  parseMaterialCoverage,
  parseMouldingUsableLength,
} from "./material-input";

const validRules = {
  availability: "AVAILABLE",
  profile: "GUTTER_FLASHING",
  widthMm: 203.2,
  thicknessMm: 0.4,
  materialType: "PREPAINTED_GI",
  finish: "COLORED",
  stockLengthMm: 2440,
  overlapMm: 190,
  minimumReusableOffcutMm: 500,
  mouldingUsableLengthMm: null,
  ffdEligible: true,
};

describe("parseMaterialEstimatorRules", () => {
  it("accepts complete piece-based FFD rules for accessories", () => {
    expect(
      parseMaterialEstimatorRules(validRules, "PIECE", {}, "ACCESSORIES"),
    ).toEqual({
      ok: true,
      data: validRules,
    });
  });

  it("rejects incomplete or incompatible FFD rules", () => {
    expect(
      parseMaterialEstimatorRules(validRules, "METER", {}, "ACCESSORIES"),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("PIECE"),
    });
    expect(
      parseMaterialEstimatorRules(
        { ...validRules, overlapMm: validRules.stockLengthMm },
        "PIECE",
        {},
        "ACCESSORIES",
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("less than the stock length"),
    });
    expect(
      parseMaterialEstimatorRules(
        { ...validRules, minimumReusableOffcutMm: 3000 },
        "PIECE",
        {},
        "ACCESSORIES",
      ),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("no greater than"),
    });
    expect(
      parseMaterialEstimatorRules(validRules, "PIECE", {}, "HARDWARE"),
    ).toMatchObject({
      ok: false,
      error: expect.stringContaining("Gutters / flashings"),
    });
  });

  it("keeps omitted metadata from the existing catalog row", () => {
    expect(
      parseMaterialEstimatorRules(
        { ffdEligible: false },
        "METER",
        {
          availability: "AVAILABLE",
          profile: "GUTTER_FLASHING",
          materialType: "PREPAINTED_GI",
          finish: "COLORED",
        },
      ),
    ).toEqual({
      ok: true,
      data: {
        availability: "AVAILABLE",
        profile: "GUTTER_FLASHING",
        widthMm: null,
        thicknessMm: null,
        materialType: "PREPAINTED_GI",
        finish: "COLORED",
        stockLengthMm: null,
        overlapMm: null,
        minimumReusableOffcutMm: null,
        mouldingUsableLengthMm: null,
        ffdEligible: false,
      },
    });
  });

  it("keeps non-FFD products available with nullable rules", () => {
    expect(
      parseMaterialEstimatorRules(
        {
          availability: "UNAVAILABLE",
          ffdEligible: false,
        },
        "BOX",
      ),
    ).toEqual({
      ok: true,
      data: {
        availability: "UNAVAILABLE",
        profile: null,
        widthMm: null,
        thicknessMm: null,
        materialType: null,
        finish: null,
        stockLengthMm: null,
        overlapMm: null,
        minimumReusableOffcutMm: null,
        mouldingUsableLengthMm: null,
        ffdEligible: false,
      },
    });
  });
});

describe("panel catalog configuration", () => {
  it.each(["SPANDREL", "STEEL_DECKING"])("accepts only calculator-compatible coverage for %s", (category) => {
    for (const coverage of [0.1401, "0.1401", 0.0001, 10.001]) {
      expect(parseMaterialCoverage(coverage, category, "METER")).toMatchObject({ ok: false,
        error: expect.stringContaining("at most three decimal places") });
    }
    for (const coverage of [0.001, 0.14, 0.25, 0.46, 1, 10]) {
      expect(parseMaterialCoverage(coverage, category, "METER")).toEqual({ ok: true, value: coverage });
    }
  });

  it("preserves roofing precision and unrelated optional coverage", () => {
    expect(parseMaterialCoverage(0.1401, "ROOFING", "METER")).toEqual({ ok: true, value: 0.1401 });
    expect(parseMaterialCoverage(0.1401, "SPANDREL", "PIECE")).toEqual({ ok: true, value: 0.1401 });
  });
  it.each(["ROOFING", "SPANDREL", "STEEL_DECKING"])("requires confirmed coverage for %s meter panels", (category) => {
    for (const coverage of [undefined, null, "", " ", 0, -1, NaN, Infinity, -Infinity, "Infinity", "0.14m", {}, true]) {
      expect(parseMaterialCoverage(coverage, category, "METER")).toMatchObject({ ok: false });
    }
    expect(parseMaterialCoverage("0.14", category, "METER")).toEqual({ ok: true, value: 0.14 });
  });

  it.each(["SPANDREL", "HARDWARE", "INSULATION", "ROOFING"])("does not require panel coverage for %s pieces/boxes", (category) => {
    for (const unit of ["PIECE", "BOX"]) {
      expect(parseMaterialCoverage(null, category, unit)).toEqual({ ok: true, value: null });
      expect(parseMaterialCoverage(" ", category, unit)).toEqual({ ok: true, value: null });
      expect(parseMaterialCoverage(Infinity, category, unit)).toMatchObject({ ok: false });
    }
  });

  it.each([
    ["SPANDREL_PANEL", "SPANDREL", "METER"],
    ["SPANDREL_MOULDING", "SPANDREL", "PIECE"],
    ["WEBDECK", "STEEL_DECKING", "METER"],
    ["FLATDECK", "STEEL_DECKING", "METER"],
  ] as const)("validates the category and billing unit of %s", (profile, category, unit) => {
    expect(parseMaterialEstimatorRules({ profile, mouldingUsableLengthMm: profile === "SPANDREL_MOULDING" ? 2250 : null }, unit, {}, category)).toMatchObject({ ok: true });
    expect(parseMaterialEstimatorRules({ profile }, unit, {}, "HARDWARE")).toMatchObject({ ok: false });
    expect(parseMaterialEstimatorRules({ profile }, "BOX", {}, category)).toMatchObject({ ok: false });
  });

  it("preserves unspecified/custom profiles while requiring decking meter pricing", () => {
    expect(parseMaterialEstimatorRules({}, "METER", { profile: "CUSTOM" }, "STEEL_DECKING")).toMatchObject({ ok: true, data: { profile: "CUSTOM" } });
    expect(parseMaterialEstimatorRules({}, "PIECE", {}, "STEEL_DECKING")).toMatchObject({ ok: false });
    expect(parseMaterialEstimatorRules({ profile: "SPANDREL_MOULDING", ffdEligible: true }, "PIECE", {}, "SPANDREL")).toMatchObject({ ok: false });
  });
});

describe("configurable moulding lengths", () => {
  it.each([undefined, null, "", " ", 0, -1, Infinity, NaN, "2.2501", true, {}, 100.001])("rejects invalid/blank meter entries: %s", (length) => {
    expect(parseMouldingUsableLength(length)).toMatchObject({ ok: false });
  });
  it("stores exact millimeters and requires a confirmed value for mouldings", () => {
    expect(parseMouldingUsableLength("2.251")).toEqual({ ok: true, value: 2251 });
    expect(parseMaterialEstimatorRules({ profile: "SPANDREL_MOULDING" }, "PIECE", {}, "SPANDREL")).toMatchObject({ ok: false });
    expect(parseMaterialEstimatorRules({ profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2000 }, "PIECE", {}, "SPANDREL"))
      .toMatchObject({ ok: true, data: { mouldingUsableLengthMm: 2000 } });
    expect(parseMaterialEstimatorRules({}, "PIECE", { profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2000 }, "SPANDREL"))
      .toMatchObject({ ok: true, data: { mouldingUsableLengthMm: 2000 } });
    for (const value of [null, 0, -1, 2.25, 100001, NaN, Infinity]) {
      expect(parseMaterialEstimatorRules({ profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: value }, "PIECE", {}, "SPANDREL"))
        .toMatchObject({ ok: false });
    }
  });
});

describe("parseMaterialListAvailability", () => {
  it("defaults catalog lists to active products", () => {
    expect(parseMaterialListAvailability(null)).toEqual({
      ok: true,
      availability: "AVAILABLE",
    });
    expect(parseMaterialListAvailability("")).toEqual({
      ok: true,
      availability: "AVAILABLE",
    });
  });

  it("accepts archived lists and rejects unknown values", () => {
    expect(parseMaterialListAvailability("UNAVAILABLE")).toEqual({
      ok: true,
      availability: "UNAVAILABLE",
    });
    expect(parseMaterialListAvailability("ARCHIVED")).toEqual({
      ok: false,
      error: "Unknown material availability.",
    });
  });
});
