import { createBusinessDocumentSnapshot, DEFAULT_BUSINESS_SETTINGS } from "@/lib/business-settings/types";
import { STEEL_DECKING_VARIANTS } from "@/lib/catalog/panel-catalog";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff, estimatorMaterial, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";
import type { EstimatorCalculationResult } from "@/lib/estimator/types";
import { panelPreviewFixture } from "@/lib/quotation-preview.test-fixtures";
import type { Quotation } from "@/lib/quotation-types";

export function documentQuotation(result: EstimatorCalculationResult, id: string): Quotation {
  return {
    id, clientName: "Saved customer", clientPhone: "09123456789", status: "Pending",
    createdAt: "2026-10-13T01:00:00Z", updatedAt: "2026-10-13T01:00:00Z",
    validUntil: "2026-11-13T01:00:00Z", totalAmount: result.totals.totalAmount,
    roofWidth: 0, roofLength: 0, pitchDegrees: 0, gutterRun: 0,
    documentSnapshot: createBusinessDocumentSnapshot({ ...DEFAULT_BUSINESS_SETTINGS,
      legalName: "Saved Roofing Business", addressLines: ["123 Saved Street", "Manila"],
      phone: "09170000000", email: "saved@example.com", taxId: "123-456-789",
      quotationTerms: ["Saved materials-only terms. Subject to site verification.", "This quotation is not a sales invoice."],
      paymentInstructions: "Saved payment instructions: pay to the account on your issued quotation.",
    }),
    paymentTermsSnapshot: { version: 1, initialPaymentPercent: 40, balanceDueDays: 15 },
    calculationSnapshot: JSON.parse(JSON.stringify(result.snapshot)),
    items: result.commercialLines.map((line, index) => ({
      id: `${id}-item-${index}`, materialId: line.materialId, selectedColor: line.selectedColor,
      quantity: line.quantity, subtotal: line.subtotal, unitPriceSnapshot: line.unitPrice,
      unitTypeSnapshot: line.unitType, panelRequirementSnapshot: line.panelRequirementSnapshot,
      commercialSourceSnapshot: line.commercialSourceSnapshot, roofSheetSnapshot: line.roofSheetSnapshot,
      material: { id: line.materialId, name: "Changed catalog name", sku: "CHANGED-SKU",
        category: "HARDWARE", effectiveCoverage: 0.01, pricePerMeter: 9999, unitType: "BOX" },
    })),
  };
}

/** The same saved fixtures feed automated document checks and actual PDF visual review. */
export function quotationPdfFixtures() {
  const owner = documentQuotation(calculateEstimate({
    materials: [spandrelMaterial({ sku: "SPAN-040", name: "Plain spandrel 0.40 mm", allowedColors: ["White"] }),
      mouldingMaterial({ sku: "SPAN-ACC-06", name: "Plain moulding 6-inch", allowedColors: ["White"] })],
    spandrelTakeoffs: [spandrelTakeoff({ label: "Combined ceiling", selectedColor: "White",
      moulding: { materialId: "moulding", selectedColor: "White" } })],
    manualAddOns: [{ id: "extra-moulding", materialId: "moulding", selectedColor: "White", quantity: 2 }],
  }), "owner-spandrel");
  const decks = STEEL_DECKING_VARIANTS.map((variant) => deckingMaterial({ ...variant, id: variant.sku }));
  const decking = documentQuotation(calculateEstimate({ materials: decks,
    deckingTakeoffs: decks.map((material, index) => deckingTakeoff({ id: `deck-${index}`, materialId: material.id, label: `Deck profile ${index + 1}` })),
  }), "all-decking");
  const mixed = { ...panelPreviewFixture(true).quotation, id: "mixed-lengths",
    documentSnapshot: owner.documentSnapshot, paymentTermsSnapshot: owner.paymentTermsSnapshot };
  const longName = `Plain spandrel 0.40 mm ${"extended material specification ".repeat(6)}`.trim();
  const long = documentQuotation(calculateEstimate({
    materials: [spandrelMaterial({ name: longName }), mouldingMaterial({ name: "Plain moulding 6-inch" }),
      deckingMaterial({ name: "Webdeck 48-inch 0.80 mm" }),
      estimatorMaterial({ id: "roof", name: "Historical rib roofing", category: "ROOFING", unitType: "METER", effectiveCoverage: 1.06, ffdEligible: false }),
      estimatorMaterial({ id: "gutter", name: "Box gutter" }),
      ...Array.from({ length: 20 }, (_, index) => estimatorMaterial({ id: `hardware-${index}`, name: `Manual hardware ${index + 1}`, category: "HARDWARE", unitType: "BOX", ffdEligible: false }))],
    spandrelTakeoffs: Array.from({ length: 32 }, (_, index) => spandrelTakeoff({ id: `ceiling-${index}`,
      label: `Ceiling batch ${index + 1} with a long saved takeoff label for the ceiling area`,
      widthM: 0.7, panelLengthM: (index + 1) / 8, moulding: { materialId: "moulding" } })),
    deckingTakeoffs: Array.from({ length: 32 }, (_, index) => deckingTakeoff({ id: `deck-${index}`,
      label: `Decking batch ${index + 1}`, widthM: 5, panelLengthM: (index + 1) / 4 })),
    roofTakeoffs: [{ id: "roof-1", label: "Roof 1", materialId: "roof", widthM: 3, lengthM: 4, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }],
    fixedRuns: [{ id: "gutter-1", label: "Gutter 1", materialId: "gutter", lengthMm: 4000, quantity: 1 }],
    manualAddOns: Array.from({ length: 20 }, (_, index) => ({ id: `manual-${index}`, materialId: `hardware-${index}`, quantity: 2 })),
  }), "long-quotation");
  const legacy = documentQuotation(calculateEstimate({
    materials: [estimatorMaterial({ id: "roof", name: "Legacy rib roofing", sku: "ROOF-OLD", category: "ROOFING", unitType: "METER", effectiveCoverage: 1.06, ffdEligible: false }),
      estimatorMaterial({ id: "gutter", name: "Legacy box gutter", sku: "GUT-OLD" })],
    roofTakeoffs: [{ id: "roof-1", label: "Legacy slope", materialId: "roof", widthM: 8, lengthM: 8, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }],
    fixedRuns: [{ id: "gutter-1", label: "Legacy gutter", materialId: "gutter", lengthMm: 4000, quantity: 1 }],
  }), "legacy-roof-gutter");
  legacy.calculationSnapshot = { ...legacy.calculationSnapshot!, snapshotVersion: "1.0.0",
    roofResult: legacy.calculationSnapshot!.roofResults[0], roofResults: [], roofTakeoffs: [],
    spandrelResults: undefined, deckingResults: undefined, mouldingResults: undefined };
  legacy.items = legacy.items.map((item) => ({ ...item, commercialSourceSnapshot: null, roofSheetSnapshot: null }));
  const missing = { ...mixed, id: "missing-panel-details",
    items: mixed.items.map((item) => ({ ...item, panelRequirementSnapshot: null })) };
  return { owner, decking, mixed, long, legacy, missing };
}
