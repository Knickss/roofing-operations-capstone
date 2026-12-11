import { createEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { estimatorGroupKey } from "./calculate-estimate";
import { estimatorMaterial } from "./test-fixtures";
import type { EstimatorRequestInput } from "./request";

// Reconstruct the Phase 1 synthetic envelope without depending on ignored cache
// evidence. No fixture expands beyond the documented 5,000-cut budget.
export function studyEnvelopeFixture() {
  const id = (prefix: string, index: number) => `${prefix}-${index}`.padEnd(128, "x");
  const color = "色".repeat(100);
  const label = "屋".repeat(200);
  const numeric = (value: number) => `${value}.`.padEnd(32, "0");
  const gutters = Array.from({ length: 200 }, (_, index) => estimatorMaterial({ id: id("g", index), allowedColors: [color] }));
  const roof = estimatorMaterial({ id: id("roof", 0), category: "ROOFING", unitType: "METER", effectiveCoverage: 0.855,
    unitPrice: 410, ffdEligible: false, allowedColors: [color] });
  const hardware = estimatorMaterial({ id: id("hw", 0), category: "HARDWARE", unitType: "BOX", unitPrice: 250,
    ffdEligible: false, stockLengthMm: null, overlapMm: null, minimumReusableOffcutMm: null });
  const draft = createEstimatorDraft({
    clientName: "名".repeat(200), clientPhone: "09123456789",
    roofTakeoffs: Array.from({ length: 32 }, (_, index) => ({ id: id("roof-row", index), label, materialId: roof.id,
      selectedColor: color, widthM: numeric(10), lengthM: numeric(6), pitchDegrees: numeric(15), lengthMode: "HORIZONTAL_RUN" as const })),
    runs: gutters.map((material, index) => ({ id: id("run", index), label, materialId: material.id, selectedColor: color,
      lengthM: numeric(index < 100 ? 6 : 4), quantity: numeric(10) })),
    addOns: Array.from({ length: 100 }, (_, index) => ({ id: id("addon", index), materialId: hardware.id,
      selectedColor: "", quantity: numeric(1) })),
    contingencies: Object.fromEntries(gutters.map((material) => [estimatorGroupKey(material.id, color), { extraStockPieces: numeric(2) }])),
    nextRoofNumber: 33,
  });
  const estimator: EstimatorRequestInput = {
    roofTakeoffs: draft.roofTakeoffs.map((row) => ({ ...row, widthM: 10, lengthM: 6, pitchDegrees: 15 })),
    fixedRuns: draft.runs.map((row, index) => ({ id: row.id, label: `Run ${index + 1}`, materialId: row.materialId,
      lengthMm: index < 100 ? 6000 : 4000, quantity: 10, selectedColor: color })),
    contingencies: gutters.map((material) => ({ materialId: material.id, extraStockPieces: 2, selectedColor: color, reason: "余".repeat(512) })),
    manualAddOns: draft.addOns.map((row) => ({ id: row.id, materialId: row.materialId, quantity: 1 })),
  };
  return { draft, estimator, materials: [...gutters, roof, hardware] };
}
