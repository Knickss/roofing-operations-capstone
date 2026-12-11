import { describe, expect, it } from "vitest";
import {
  formatQuotationDocumentDate,
  formatQuotationNumber,
  formatQuotationPdfFileName,
  quotationIssuerContactLines,
  QUOTATION_ISSUER,
  QUOTATION_TERMS,
  buildQuotationDocumentItems,
} from "./document";
import { quotationPdfFixtures } from "./document.test-fixtures";
import { createCommercialSourceSnapshot } from "@/lib/estimator/commercial-source";

const issuedAt = "2026-09-12T04:00:00.000Z";

describe("saved customer quotation order", () => {
  it("retains the owner's panels, piece-priced moulding and separate manual pieces after catalog edits", () => {
    const { owner } = quotationPdfFixtures();
    const before = JSON.stringify(owner);
    const { calculatedItems, addOnItems } = buildQuotationDocumentItems(owner);
    expect(calculatedItems).toHaveLength(2);
    expect(calculatedItems[0]).toMatchObject({ materialName: "Plain spandrel 0.40 mm", sku: "SPAN-040",
      selectedColor: "White", sourceLabel: "Spandrel takeoff", quantityText: "515 panels",
      billingQuantityText: "309 linear meters billed", billingUnit: "linear meter", unitPrice: 80, subtotal: 24720,
      batches: [{ id: "ceiling", text: "Combined ceiling: 515 × 0.6 m each; 309 linear meters billed" }] });
    expect(calculatedItems[1]).toMatchObject({ materialName: "Plain moulding 6-inch", quantityText: "65 pieces",
      sourceLabel: "Spandrel moulding", billingUnit: "piece", unitPrice: 100, subtotal: 6500, mouldingLabels: ["Combined ceiling"], batches: [] });
    expect(addOnItems).toHaveLength(1);
    expect(addOnItems[0]).toMatchObject({ sourceLabel: "Manual add-on", quantityText: "2 pieces", subtotal: 200, mouldingLabels: [] });
    expect([...calculatedItems, ...addOnItems].reduce((total, item) => total + item.subtotal, 0)).toBe(owner.totalAmount);
    expect(owner.totalAmount).toBe(31420);
    expect(JSON.stringify(owner)).toBe(before);
    expect(JSON.stringify(calculatedItems)).not.toMatch(/Changed catalog|CHANGED-SKU|ceil\(|FIRST_FIT|utilization|perimeter/i);
  });

  it("renders all seven decking variants with frozen count, meters, rates and subtotals", () => {
    const { decking } = quotationPdfFixtures();
    const { calculatedItems, addOnItems } = buildQuotationDocumentItems(decking);
    expect(addOnItems).toEqual([]);
    expect(calculatedItems.map((item) => [item.quantityText, item.billingQuantityText, item.unitPrice, item.subtotal])).toEqual([
      ["10 panels", "60 linear meters billed", 525, 31500], ["10 panels", "60 linear meters billed", 665, 39900],
      ["10 panels", "60 linear meters billed", 845, 50700], ["22 panels", "132 linear meters billed", 325, 42900],
      ["22 panels", "132 linear meters billed", 425, 56100], ["40 panels", "240 linear meters billed", 285, 68400],
      ["40 panels", "240 linear meters billed", 365, 87600],
    ]);
    expect(calculatedItems.every((item) => item.billingUnit === "linear meter" && item.sourceLabel === "Decking takeoff")).toBe(true);
  });

  it("preserves individual length/color batches and millimeter billing precision", () => {
    const { mixed } = quotationPdfFixtures();
    const { calculatedItems } = buildQuotationDocumentItems(mixed);
    const deck = calculatedItems.find((item) => item.sourceLabel === "Decking takeoff" && item.selectedColor === "Blue")!;
    expect(deck).toMatchObject({ quantityText: "15 panels", billingQuantityText: "80 linear meters billed",
      batches: [{ id: "deck", text: "Decking 1: 10 × 6 m each; 60 linear meters billed" },
        { id: "deck-2", text: "Decking 2: 5 × 4 m each; 20 linear meters billed" }] });
    expect(calculatedItems.find((item) => item.sourceLabel === "Decking takeoff" && item.selectedColor === "Gray")).toMatchObject({
      quantityText: "2 panels", billingQuantityText: "0.75 linear meters billed",
      batches: [{ id: "deck-gray", text: "Gray deck: 2 × 0.375 m each; 0.75 linear meters billed" }],
    });
    expect(calculatedItems.find((item) => item.sourceLabel === "Spandrel takeoff" && item.selectedColor === "White")!.batches).toHaveLength(2);
  });

  it.each(["missing", "invalid-count", "wrong-color", "wrong-source"])("retains billed meters without inventing %s panel details", (problem) => {
    const { owner } = quotationPdfFixtures();
    const item = owner.items[0];
    owner.items[0] = { ...item,
      panelRequirementSnapshot: problem === "missing" ? null : { ...item.panelRequirementSnapshot!,
        ...(problem === "invalid-count" ? { totalPanelCount: 500 } : {}),
        ...(problem === "wrong-color" ? { selectedColor: "Gray" } : {}),
      },
      ...(problem === "wrong-source" ? { commercialSourceSnapshot: createCommercialSourceSnapshot("SPANDREL_TAKEOFF", item.materialId, item.selectedColor ?? null, ["another-ceiling"]) } : {}),
    };
    expect(buildQuotationDocumentItems(owner).calculatedItems[0]).toMatchObject({ quantityText: "309 linear meters billed",
      evidenceText: "Panel details not recorded", unitPrice: 80, subtotal: 24720, batches: [] });
  });

  it("reads singular and plural legacy roofing results without changing the saved billing amount", () => {
    const { legacy } = quotationPdfFixtures();
    const singular = buildQuotationDocumentItems(legacy);
    const roof = singular.calculatedItems.find((item) => item.sourceLabel === "Roof takeoff")!;
    expect(roof.materialName).toBe("Legacy rib roofing");
    expect(roof.quantityText).toBe("8 sheets");
    expect(roof.batches).toEqual([{ id: "roof-1", text: "Legacy slope: 8 × 8.282 m" }]);
    expect(roof.billingQuantityText).toContain("66.258 linear meters billed");
    expect(singular.calculatedItems.find((item) => item.sourceLabel === "Gutter / flashing")).toMatchObject({ quantityText: "2 pieces", billingUnit: "piece", unitPrice: 500, subtotal: 1000 });
    legacy.calculationSnapshot = { ...legacy.calculationSnapshot!, snapshotVersion: "1.4.0",
      roofResults: [legacy.calculationSnapshot!.roofResult!], roofResult: undefined };
    expect(buildQuotationDocumentItems(legacy)).toEqual(singular);
  });

  it("uses frozen commercial rates when item rate/unit snapshots are absent", () => {
    const { owner } = quotationPdfFixtures();
    owner.items = owner.items.map((item) => ({ ...item, unitTypeSnapshot: null, unitPriceSnapshot: null }));
    const { calculatedItems } = buildQuotationDocumentItems(owner);
    expect(calculatedItems[0]).toMatchObject({ unitPrice: 80, billingUnit: "linear meter", quantityText: "515 panels" });
    expect(calculatedItems[1]).toMatchObject({ unitPrice: 100, billingUnit: "piece", quantityText: "65 pieces" });
  });

  it("keeps every batch and association in a long mixed quotation without leaking internal audit", () => {
    const { long } = quotationPdfFixtures();
    const rows = buildQuotationDocumentItems(long);
    expect(rows.calculatedItems.filter((item) => item.sourceLabel.endsWith("takeoff") && item.sourceLabel !== "Roof takeoff").map((item) => item.batches.length)).toEqual([32, 32]);
    expect(rows.calculatedItems.find((item) => item.sourceLabel === "Spandrel moulding")!.mouldingLabels).toHaveLength(32);
    expect(rows.addOnItems).toHaveLength(20);
    expect([...rows.calculatedItems, ...rows.addOnItems].reduce((sum, item) => sum + item.subtotal, 0)).toBe(long.totalAmount);
    expect(JSON.stringify(rows)).not.toMatch(/groupPlans|utilization|offcut|PANEL_COVERAGE|PERIMETER_PIECE|FIRST_FIT/);
  });
});

describe("quotation document numbering", () => {
  it("builds a stable QT number from the Manila issue date and id", () => {
    expect(
      formatQuotationNumber({
        id: "clxyz123abcd",
        createdAt: issuedAt,
      }),
    ).toBe("QT-20260912-ABCD");
  });

  it("uses Manila calendar date when UTC is still the previous day", () => {
    expect(
      formatQuotationNumber({
        id: "q-1",
        createdAt: "2026-09-11T20:00:00.000Z",
      }),
    ).toBe("QT-20260912-Q1");
  });

  it("names the PDF from the quotation number and client", () => {
    expect(
      formatQuotationPdfFileName({
        id: "clxyz123abcd",
        createdAt: issuedAt,
        clientName: "Odette Cruz",
      }),
    ).toBe("QT-20260912-ABCD-Odette-Cruz.pdf");
  });
});

describe("quotation document dates and terms", () => {
  it("formats the issue date in Manila", () => {
    expect(formatQuotationDocumentDate(issuedAt)).toBe("September 12, 2026");
  });

  it("states commercial terms without a validity cutoff", () => {
    expect(QUOTATION_TERMS.join(" ")).toMatch(/materials only/i);
    expect(QUOTATION_TERMS.join(" ")).toMatch(/site verification/i);
    expect(QUOTATION_TERMS.join(" ")).toMatch(/not a sales invoice/i);
    expect(QUOTATION_TERMS.join(" ")).not.toMatch(/valid until/i);
  });
});

describe("quotation issuer lines", () => {
  it("omits empty contact fields by default", () => {
    expect(quotationIssuerContactLines()).toEqual([]);
    expect(QUOTATION_ISSUER.legalName).toBe("Demo Roofing Supply");
  });

  it("prints filled address, phone, email, and TIN", () => {
    expect(
      quotationIssuerContactLines({
        ...QUOTATION_ISSUER,
        addressLines: ["123 Sample Street", "Cebu City"],
        phone: " 0917 000 0000 ",
        email: "sales@example.com",
        taxId: "000-000-000-000",
      }),
    ).toEqual([
      "123 Sample Street",
      "Cebu City",
      "0917 000 0000",
      "sales@example.com",
      "TIN 000-000-000-000",
    ]);
  });
});
