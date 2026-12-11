import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_ESTIMATOR_DRAFT } from "./estimator-draft";

const mocks = vi.hoisted(() => ({ materials: vi.fn(), draft: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { material: { findMany: mocks.materials }, quotationDraft: { findUnique: mocks.draft } } }));
vi.mock("@/lib/auth", () => ({ requirePageUser: vi.fn() }));
vi.mock("./estimator-client", () => ({ EstimatorClient: () => null }));
import EstimatorPage from "./page";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.materials.mockResolvedValue([]);
});

it("uses a fresh editor identity when navigating between new estimates and different drafts", async () => {
  const newEstimate = await EstimatorPage({ searchParams: Promise.resolve({}) });
  expect(newEstimate.key).toBe("new-estimate");
  for (const id of ["first-draft", "second-draft"]) {
    mocks.draft.mockResolvedValue({ id, payload: { ...EMPTY_ESTIMATOR_DRAFT, clientName: id }, updatedAt: new Date("2026-10-06T00:00:00Z") });
    const edit = await EstimatorPage({ searchParams: Promise.resolve({ draftId: id }) });
    expect(edit.key).toBe(id);
    expect(edit.props.serverDraft?.clientName).toBe(id);
  }
});

it("reports a missing draft without changing the requested editor identity", async () => {
  mocks.draft.mockResolvedValue(null);
  const page = await EstimatorPage({ searchParams: Promise.resolve({ draftId: "missing-draft" }) });
  expect(page.key).toBe("missing-draft");
  expect(page.props).toMatchObject({ serverDraft: null, serverDraftId: null, draftMissing: true });
});

it("loads panel-meter products even when the catalog has no roofing or gutter products", async () => {
  await EstimatorPage({ searchParams: Promise.resolve({}) });
  expect(mocks.materials).toHaveBeenCalledWith(expect.objectContaining({ where: {
    availability: "AVAILABLE",
    OR: expect.arrayContaining([{ category: { in: ["SPANDREL", "STEEL_DECKING"] }, unitType: "METER", effectiveCoverage: { gt: 0 } }]),
  } }));
});

it.each(["deleted", "invalid"])("keeps the editor mounted when a draft becomes %s during refresh", async (state) => {
  const row = { id: "saved-draft", payload: { ...EMPTY_ESTIMATOR_DRAFT, clientName: "Saved customer" }, updatedAt: new Date("2026-10-06T00:00:00Z") };
  mocks.draft.mockResolvedValue(row);
  const initial = await EstimatorPage({ searchParams: Promise.resolve({ draftId: row.id }) });

  mocks.draft.mockResolvedValue(state === "deleted" ? null : { ...row, payload: null });
  const refreshed = await EstimatorPage({ searchParams: Promise.resolve({ draftId: row.id }) });
  expect(refreshed.type).toBe(initial.type);
  expect(refreshed.key).toBe(initial.key);
  expect(refreshed.props).toMatchObject({ serverDraft: null, serverDraftId: null, draftMissing: true });

  const newEstimate = await EstimatorPage({ searchParams: Promise.resolve({}) });
  expect(newEstimate.key).not.toBe(refreshed.key);
});
