import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { makeRoofDraft } from "@/app/(app)/estimator/estimator-form";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), draft: vi.fn(), materials: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: mocks.auth, isAuthError: (value: unknown) => value instanceof Response }));
// Expose read methods only: a mutation during preview will fail the test.
vi.mock("@/lib/prisma", () => ({ prisma: { quotationDraft: { findUnique: mocks.draft }, material: { findMany: mocks.materials } } }));
import { GET } from "./route";

const draft = { id: "persisted-draft", updatedAt: new Date("2026-11-06T00:00:00Z"), payload: createEstimatorDraft({
  clientName: "Saved customer", clientPhone: "09123456789", roofTakeoffs: [{ ...makeRoofDraft(1, "roof-1"), materialId: "roof", widthM: "3", lengthM: "4", lengthMode: "SLOPE_LENGTH" }],
  runs: [], addOns: [], contingencies: {}, nextRoofNumber: 2,
}) };
const material = { ...estimatorMaterial({ id: "roof", name: "Current roof", category: "ROOFING", unitType: "METER", effectiveCoverage: 1, ffdEligible: false }), pricePerMeter: 100 };
const get = () => GET(new Request("http://local/api/quotation-drafts/persisted-draft/preview"), { params: Promise.resolve({ id: "persisted-draft" }) });
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ id: "staff" }); mocks.draft.mockResolvedValue(draft); mocks.materials.mockResolvedValue([material]); });

describe("saved draft preview API", () => {
  it("reads the specific persisted payload, calculates current prices and creates no document or payment", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.json();
    expect(mocks.draft).toHaveBeenCalledWith({ where: { id: draft.id } });
    expect(body).toMatchObject({ draftId: draft.id, updatedAt: draft.updatedAt.toISOString(), clientName: "Saved customer", totalAmount: 1200,
      items: [{ material: { name: "Current roof" }, quantity: 12, unitPriceSnapshot: 100, subtotal: 1200 }] });
    expect(body).not.toHaveProperty("createdAt");
    expect(body).not.toHaveProperty("status");
    expect(body).not.toHaveProperty("sale");
    mocks.materials.mockResolvedValue([{ ...material, pricePerMeter: 125 }]);
    expect(await (await get()).json()).toMatchObject({ totalAmount: 1500, items: [{ unitPriceSnapshot: 125 }] });
  });
  it("returns a clear missing-draft result", async () => {
    mocks.draft.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.materials).not.toHaveBeenCalled();
  });
  it("requires authentication before reading any record", async () => {
    mocks.auth.mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    expect((await get()).status).toBe(401);
    expect(mocks.draft).not.toHaveBeenCalled();
  });
  it("returns current catalog validation without deleting an invalid draft", async () => {
    mocks.materials.mockResolvedValue([{ ...material, availability: "UNAVAILABLE" }]);
    const response = await get();
    expect(response.status).toBe(400);
    expect(await response.json()).toHaveProperty("error");
  });
});
