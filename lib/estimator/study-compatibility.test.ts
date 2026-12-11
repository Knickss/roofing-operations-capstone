import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { estimatorDraftToCreateInput, parseQuotationDraftWrite } from "@/lib/quotations/draft-payload";
import { calculateEstimate } from "./calculate-estimate";
import { studyEnvelopeFixture } from "./study-test-fixtures";
import { estimatorMaterial } from "./test-fixtures";
import { assertEstimatorWorkload } from "./workload";
import { parseEstimatorRequest } from "./request";
// Compare the unchanged 1.4.0 calculation evidence against its recorded hashes.
// Only the intentional 1.5.0 version/empty sections/source metadata are removed.
const hash = (snapshot: unknown) => {
  const addedFields = new Set(["scope", "spandrelTakeoffs", "deckingTakeoffs", "spandrelResults", "deckingResults", "mouldingResults",
    "spandrelSubtotal", "mouldingSubtotal", "deckingSubtotal", "calculationMethod", "commercialSourceSnapshot"]);
  const legacy = JSON.stringify(snapshot, (key, value: unknown) =>
    key === "snapshotVersion" ? "1.4.0" : addedFields.has(key) ? undefined : value);
  return createHash("sha256").update(legacy).digest("hex");
};

it("keeps the accepted maximum direct and draft snapshots and totals equal to the pre-guard baseline", () => {
  const { draft, estimator, materials } = studyEnvelopeFixture();
  const parsed = parseEstimatorRequest(estimator);
  assertEstimatorWorkload(parsed, materials);
  const direct = calculateEstimate({ ...parsed, materials });
  expect(hash(direct.snapshot)).toBe("91fdadf9ead3bd7dd75b2f57a3988a58dffe9b4f5f709e92187b89b18e2bbbdd");
  const reopened = parseQuotationDraftWrite(JSON.parse(JSON.stringify({ payload: draft })));
  const issuedInput = estimatorDraftToCreateInput(reopened, materials);
  const issued = calculateEstimate({ ...issuedInput.estimator, materials });
  // Existing draft conversion omits reasons; keep its own baseline hash.
  expect(hash(issued.snapshot)).toBe("0a786fca593aa5db95abc38e6c904f8b0511bdb60f37301fef9005e4061eacae");
  expect(issued.totals).toEqual(direct.totals);
  expect(direct.totals.totalAmount).toBe(3702964.8);
  expect(direct.groupPlans.reduce((sum, plan) => sum + plan.cuts.length, 0)).toBe(5000);
});

it("keeps the recorded worked-run snapshot and cut order", () => {
  const material = estimatorMaterial({ id: "gutter-1", name: "Box Gutter", allowedColors: ["Red", "Blue"] });
  const input = parseEstimatorRequest({ fixedRuns: ["front", "rear", "left", "right"].map((id, index) => ({
    id, label: `Run ${id}`, materialId: material.id, lengthMm: index < 2 ? 4000 : 3000, quantity: 1, selectedColor: "Red",
  })) });
  assertEstimatorWorkload(input, [material]);
  const result = calculateEstimate({ ...input, materials: [material] });
  expect(hash(result.snapshot)).toBe("bc635ab5142b82e59211a7ef8b9d359acfa6c7e24b28a5a2eff7570533dd3d0a");
  expect(result.groupPlans[0].cuts.map((cut) => cut.lengthMm)).toEqual([2440, 1750, 2440, 1750, 2440, 750, 2440, 750]);
  expect(result.totals.totalAmount).toBe(3500);
});
