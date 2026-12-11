import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff, estimatorMaterial, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";
import type { Quotation } from "@/lib/quotation-types";

export function panelPreviewFixture(includeRoofAndGutter = false) {
  const materials = [
    spandrelMaterial({ name: "Plain spandrel 0.40 mm", allowedColors: ["White", "Gray"] }),
    mouldingMaterial({ name: "Plain moulding 6-inch", allowedColors: ["Brown"] }),
    deckingMaterial({ name: "Webdeck 48-inch 0.80 mm", allowedColors: ["Blue", "Gray"] }),
    estimatorMaterial({ id: "hardware", name: "Manual screws", category: "HARDWARE", unitType: "BOX", ffdEligible: false }),
    estimatorMaterial({ id: "roof", name: "Rib roofing", category: "ROOFING", unitType: "METER", effectiveCoverage: 1, ffdEligible: false }),
    estimatorMaterial({ id: "gutter", name: "Box gutter" }),
  ];
  const result = calculateEstimate({
    materials,
    spandrelTakeoffs: [
      spandrelTakeoff({ label: "Spandrel 1", selectedColor: "White", moulding: { materialId: "moulding", selectedColor: "Brown" } }),
      spandrelTakeoff({ id: "ceiling-2", label: "Spandrel 2", selectedColor: "White", widthM: 0.7, panelLengthM: 1.25 }),
      spandrelTakeoff({ id: "ceiling-gray", label: "Gray ceiling", selectedColor: "Gray", widthM: 0.28, panelLengthM: 0.5 }),
    ],
    deckingTakeoffs: [
      deckingTakeoff({ label: "Decking 1", selectedColor: "Blue" }),
      deckingTakeoff({ id: "deck-2", label: "Decking 2", selectedColor: "Blue", widthM: 5, panelLengthM: 4 }),
      deckingTakeoff({ id: "deck-gray", label: "Gray deck", selectedColor: "Gray", widthM: 2, panelLengthM: 0.375 }),
    ],
    manualAddOns: [{ id: "manual-moulding", materialId: "moulding", selectedColor: "Brown", quantity: 2 },
      { id: "manual-hardware", materialId: "hardware", quantity: 3 }],
    ...(includeRoofAndGutter ? {
      roofTakeoffs: [{ id: "roof-1", label: "Roof 1", materialId: "roof", widthM: 3, lengthM: 4, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" as const }],
      fixedRuns: [{ id: "run-1", label: "Gutter 1", materialId: "gutter", lengthMm: 4000, quantity: 1 }],
    } : {}),
  });
  const quotation: Quotation = {
    id: "phase7-quotation", clientName: "Preview customer", clientPhone: "09123456789", status: "Pending",
    createdAt: "2026-10-13T01:00:00Z", updatedAt: "2026-10-13T01:00:00Z", totalAmount: result.totals.totalAmount,
    roofWidth: 0, roofLength: 0, pitchDegrees: 0, gutterRun: includeRoofAndGutter ? 4 : 0,
    calculationSnapshot: JSON.parse(JSON.stringify(result.snapshot)),
    items: result.commercialLines.map((line, index) => ({
      id: `item-${index}`, materialId: line.materialId, selectedColor: line.selectedColor, quantity: line.quantity, subtotal: line.subtotal,
      unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType, panelRequirementSnapshot: line.panelRequirementSnapshot,
      commercialSourceSnapshot: line.commercialSourceSnapshot, roofSheetSnapshot: line.roofSheetSnapshot,
      material: { id: line.materialId, name: "Changed catalog name", sku: "CHANGED-SKU", category: "HARDWARE",
        effectiveCoverage: 0.01, pricePerMeter: 9999, unitType: "BOX" },
    })),
  };
  return { result, quotation };
}
