import { describe, expect, it } from "vitest";
import { buildPreviewPanelAudits, buildQuotationItemPreview, buildQuotationPreviewMeasurements, commercialSourceLabel } from "./quotation-preview";
import { resolveQuotationItemSource, splitQuotationItems } from "./quotation-types";
import { panelPreviewFixture } from "./quotation-preview.test-fixtures";
import { formatPanelRequirement } from "./panel-requirements";
import { createCommercialSourceSnapshot } from "./estimator/commercial-source";
import { calculateEstimate } from "./estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff, spandrelMaterial, spandrelTakeoff } from "./estimator/test-fixtures";

describe("frozen panel preview adapters", () => {
  it("preserves every length and color from current calculation to serialized saved items", () => {
    const { result, quotation } = panelPreviewFixture();
    const previews = quotation.items.map((item) => buildQuotationItemPreview(item, quotation.calculationSnapshot, quotation.items));
    const panels = previews.filter((preview) => preview.panelRequirement);
    expect(panels.map((preview) => preview.panelRequirement)).toEqual(result.commercialLines.filter((line) => line.panelRequirementSnapshot).map((line) => line.panelRequirementSnapshot));
    expect(panels.map((preview) => preview.unit)).toEqual(["METER", "METER", "METER", "METER"]);
    expect(panels.map((preview) => preview.unitPrice)).toEqual([80, 80, 550, 550]);
    expect(panels.map((preview) => preview.materialName)).not.toContain("Changed catalog name");
    expect(panels.every((preview) => preview.roofRequirement === null)).toBe(true);
    const blue = panels.find((preview) => preview.panelRequirement?.selectedColor === "Blue")!.panelRequirement!;
    expect(formatPanelRequirement(blue)).toEqual({ physicalQuantityText: "15 panels", lengthText: "10 × 6 m; 5 × 4 m", billingQuantityText: "80 linear meters billed" });
    expect(blue.batches.map((batch) => batch.sourceTakeoffId)).toEqual(["deck", "deck-2"]);
    expect(panels.find((preview) => preview.panelRequirement?.selectedColor === "Gray" && preview.source === "DECKING_TAKEOFF")!.panelRequirement!.totalLinearMeters).toBe(0.75);
  });

  it("separates generated and manually ordered pieces with the same product/color and reconciles charges once", () => {
    const { result, quotation } = panelPreviewFixture(true);
    const split = splitQuotationItems(quotation);
    expect(split.addOnItems.map((item) => item.quantity)).toEqual([2, 3]);
    const moulding = split.calculatedItems.find((item) => item.materialId === "moulding")!;
    expect(buildQuotationItemPreview(moulding, quotation.calculationSnapshot)).toMatchObject({
      sourceLabel: "Spandrel moulding", unit: "PIECE", unitPrice: 100, mouldingLabels: ["Spandrel 1"], panelRequirement: null, roofRequirement: null,
    });
    expect(moulding.quantity).toBe(65);
    expect(buildQuotationItemPreview(split.addOnItems[0], quotation.calculationSnapshot).mouldingLabels).toEqual([]);
    const { totalAmount, ...subtotals } = result.totals;
    expect(Object.values(subtotals).reduce((sum, amount) => sum + amount, 0)).toBe(totalAmount);
    expect([...split.calculatedItems, ...split.addOnItems].reduce((sum, item) => sum + item.subtotal, 0)).toBe(quotation.totalAmount);
  });

  it("uses saved commercial sources for older items, leaving unresolved same-quantity collisions unclassified", () => {
    const { quotation } = panelPreviewFixture();
    const generated = quotation.items.find((item) => item.commercialSourceSnapshot?.source === "SPANDREL_MOULDING")!;
    expect(resolveQuotationItemSource({ ...generated, commercialSourceSnapshot: null }, quotation.calculationSnapshot)).toBe("SPANDREL_MOULDING");
    const manual = quotation.items.find((item) => item.commercialSourceSnapshot?.source === "MANUAL_ADD_ON" && item.materialId === "moulding")!;
    const ambiguous = { ...quotation.calculationSnapshot!, commercialLines: quotation.calculationSnapshot!.commercialLines.map((line) =>
      line.source === "MANUAL_ADD_ON" && line.materialId === "moulding" ? { ...line, quantity: generated.quantity, subtotal: generated.subtotal } : line) };
    expect(resolveQuotationItemSource({ ...generated, commercialSourceSnapshot: null }, ambiguous)).toBeNull();
    expect(resolveQuotationItemSource(generated, ambiguous)).toBe("SPANDREL_MOULDING");
    expect(resolveQuotationItemSource(manual, ambiguous)).toBe("MANUAL_ADD_ON");
    const onlyManual = { ...ambiguous, commercialLines: ambiguous.commercialLines.filter((line) => line.source === "MANUAL_ADD_ON") };
    expect(resolveQuotationItemSource({ ...generated, quantity: 66, commercialSourceSnapshot: null }, onlyManual)).toBeNull();
  });

  it.each(["missing", "wrong-material", "wrong-color", "wrong-quantity", "wrong-unit", "wrong-version", "wrong-source-ids"])("does not invent physical counts for %s evidence", (problem) => {
    const { quotation } = panelPreviewFixture();
    const item = quotation.items.find((entry) => entry.selectedColor === "Blue")!;
    const panel = item.panelRequirementSnapshot!;
    const changed = { ...item,
      ...(problem === "missing" ? { panelRequirementSnapshot: null } : {}),
      ...(problem === "wrong-material" ? { panelRequirementSnapshot: { ...panel, materialId: "spandrel" } } : {}),
      ...(problem === "wrong-color" ? { panelRequirementSnapshot: { ...panel, selectedColor: "Gray" } } : {}),
      ...(problem === "wrong-quantity" ? { quantity: item.quantity + 1 } : {}),
      ...(problem === "wrong-unit" ? { unitTypeSnapshot: "PIECE" } : {}),
      ...(problem === "wrong-version" ? { panelRequirementSnapshot: { ...panel, version: 2 as 1 } } : {}),
      ...(problem === "wrong-source-ids" ? { commercialSourceSnapshot: createCommercialSourceSnapshot("DECKING_TAKEOFF", item.materialId, "Blue", ["another-deck"]) } : {}),
    };
    expect(buildQuotationItemPreview(changed, quotation.calculationSnapshot)).toMatchObject({ panelRequirement: null, panelDetailsMissing: true, roofRequirement: null });
  });

  it("never uses current category/coverage/unit/price to rebuild missing evidence", () => {
    const { quotation } = panelPreviewFixture();
    const item = quotation.items[0];
    const preview = buildQuotationItemPreview({ ...item, unitTypeSnapshot: null, unitPriceSnapshot: null,
      panelRequirementSnapshot: null, commercialSourceSnapshot: null }, quotation.calculationSnapshot);
    expect(preview).toMatchObject({ unit: "METER", unitPrice: 80, materialName: "Plain spandrel 0.40 mm", panelDetailsMissing: true, panelRequirement: null });
    const noEvidence = buildQuotationItemPreview({ ...item, panelRequirementSnapshot: null, commercialSourceSnapshot: null });
    expect(noEvidence).toMatchObject({ source: null, panelRequirement: null, unit: "METER", unitPrice: 80 });
  });

  it("retains saved dimensions and moulding facts per entry without roofing controls or aggregate widths", () => {
    const { quotation } = panelPreviewFixture();
    const measurements = buildQuotationPreviewMeasurements(quotation);
    expect(measurements.roofTakeoffs).toEqual([]);
    expect(measurements.spandrelTakeoffs.map((entry) => entry.widthM)).toEqual([72, 0.7, 0.28]);
    expect(measurements.deckingTakeoffs.map((entry) => entry.panelLengthM)).toEqual([6, 4, 0.375]);
    expect(measurements.spandrelTakeoffs[0]).toMatchObject({ materialName: "Plain spandrel 0.40 mm", panelCount: 515, totalLinearMeters: 309,
      moulding: { materialName: "Plain moulding 6-inch", perimeterM: 145.2, usableLengthM: 2.25, pieceCount: 65, selectedColor: "Brown" } });
    expect(measurements.spandrelTakeoffs[1].moulding).toBeUndefined();
    for (const panel of [...measurements.spandrelTakeoffs, ...measurements.deckingTakeoffs]) {
      expect(panel).not.toHaveProperty("pitchDegrees");
      expect(panel).not.toHaveProperty("lengthMode");
    }
  });

  it("explains saved panel and moulding quantities with readable methods while retaining frozen units and rates", () => {
    const { quotation } = panelPreviewFixture();
    const audits = buildPreviewPanelAudits(quotation.calculationSnapshot!);
    expect(audits).toHaveLength(7);
    expect(audits[0].metrics).toEqual(expect.arrayContaining([
      { label: "Required panels", value: "515 panels" },
      { label: "Billing quantity", value: "309 linear meters" },
      { label: "Calculation method", value: "Panel count from effective coverage" },
    ]));
    expect(audits[0].roundingNote).toBe("Panel quantities are rounded up to whole panels.");
    expect(audits[1]).toMatchObject({ label: "Moulding for Spandrel 1", materialName: "Plain moulding 6-inch", selectedColor: "Brown" });
    expect(audits[1].metrics).toEqual(expect.arrayContaining([
      { label: "Calculated perimeter", value: "145.2 m" },
      { label: "Pieces to purchase", value: "65 pieces" },
      { label: "Calculation method", value: "Moulding pieces from perimeter" },
      { label: "Saved unit price", value: expect.stringContaining("100.00") },
    ]));
    expect(audits[1].roundingNote).toContain("rounded up to whole pieces");
    expect(audits.find((audit) => audit.label === "Gray deck")?.metrics).toContainEqual({ label: "Panel length", value: "0.375 m" });
    expect(JSON.stringify(audits)).not.toMatch(/ceil\(|PANEL_COVERAGE_CEILING|PERIMETER_PIECE_CEILING|FIRST_FIT_DECREASING|pitch|utilization|offcut|spare/i);
    expect(quotation.calculationSnapshot!.spandrelResults![0].calculationMethod).toBe("PANEL_COVERAGE_CEILING");
    expect(quotation.calculationSnapshot!.mouldingResults![0].calculationMethod).toBe("PERIMETER_PIECE_CEILING");
  });

  it("keeps old/unknown snapshots free of new inferred sections and ignores corrupt saved calculations", () => {
    const { quotation } = panelPreviewFixture();
    for (const snapshotVersion of ["1.0.0", "1.4.0", "99.0.0"]) {
      const saved = { ...quotation.calculationSnapshot!, snapshotVersion } as typeof quotation.calculationSnapshot;
      expect(buildQuotationPreviewMeasurements({ ...quotation, calculationSnapshot: saved }).spandrelTakeoffs).toEqual([]);
      expect(buildPreviewPanelAudits(saved!)).toEqual([]);
    }
    const saved = { ...quotation.calculationSnapshot!, spandrelResults: [{ ...quotation.calculationSnapshot!.spandrelResults![0], panelCount: 999 }] };
    expect(buildQuotationPreviewMeasurements({ ...quotation, calculationSnapshot: saved }).spandrelTakeoffs).toEqual([]);
    expect(buildPreviewPanelAudits(saved).some((audit) => audit.label.startsWith("Moulding"))).toBe(false);
  });

  it("supports spandrel-only and decking-only calculations with empty sections omitted", () => {
    const spandrel = calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff()] });
    const decking = calculateEstimate({ materials: [deckingMaterial()], deckingTakeoffs: [deckingTakeoff()] });
    expect(buildQuotationPreviewMeasurements({ gutterRun: 0, calculationSnapshot: spandrel.snapshot }).deckingTakeoffs).toEqual([]);
    expect(buildQuotationPreviewMeasurements({ gutterRun: 0, calculationSnapshot: decking.snapshot }).spandrelTakeoffs).toEqual([]);
    expect(commercialSourceLabel("SPANDREL_TAKEOFF")).toBe("Spandrel takeoff");
    expect(commercialSourceLabel("DECKING_TAKEOFF")).toBe("Decking takeoff");
  });
});
