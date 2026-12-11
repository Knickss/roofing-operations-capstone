import { beforeEach, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), materials: vi.fn(), calculate: vi.fn(), revisionDraft: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { quotationDraft: { findUnique: mocks.revisionDraft } } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: mocks.authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/estimator", () => ({ calculateEstimate: mocks.calculate }));
vi.mock("@/lib/estimator/server-catalog", () => ({ loadReferencedMaterials: mocks.materials, adaptEstimatorMaterial: (value: unknown) => value }));
import { POST } from "./route";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff, mouldingMaterial, spandrelMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";

const body = { roofTakeoffs: [{ id: "roof", label: "Roof", materialId: "roof-material", widthM: 2, lengthM: 3, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" }] };
const request = (value: unknown) => new Request("http://localhost/api/estimator/calculate", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ id: "staff" });
  mocks.materials.mockResolvedValue([]);
  mocks.calculate.mockReturnValue({ totals: { totalAmount: 100 } });
});

it.each([undefined, "", "08123456789", "0912345678", 9123456789])("rejects invalid mobile numbers before accessing the catalog: %s", async (clientPhone) => {
  const response = await POST(request({ ...body, clientPhone }));
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ issues: [{ field: "clientPhone" }] });
  expect(mocks.materials).not.toHaveBeenCalled();
});

it("calculates an estimate with a valid mobile number", async () => {
  expect((await POST(request({ ...body, clientPhone: "09123456789" }))).status).toBe(200);
  expect(mocks.materials).toHaveBeenCalledWith(["roof-material"]);
});

it("keeps calculation authentication enforced", async () => {
  mocks.authorize.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  expect((await POST(request({ ...body, clientPhone: "09123456789" }))).status).toBe(401);
  expect(mocks.materials).not.toHaveBeenCalled();
});

it("rejects excessive row counts before catalog access", async () => {
  const response = await POST(request({ ...body, clientPhone: "09123456789", fixedRuns: Array(201).fill(null) }));
  expect(response.status).toBe(400);
  expect(mocks.materials).not.toHaveBeenCalled();
  expect(mocks.calculate).not.toHaveBeenCalled();
});

it("rejects aggregate work before calculateEstimate can expand", async () => {
  const material = estimatorMaterial();
  mocks.materials.mockResolvedValue([material]);
  const response = await POST(request({ clientPhone: "09123456789", fixedRuns: [{
    id: "run", label: "Run", materialId: material.id, lengthMm: 6000, quantity: 2000,
  }] }));
  expect(response.status).toBe(400);
  expect(mocks.calculate).not.toHaveBeenCalled();
});

it.each([{ widthM: 1000000 }, { lengthM: 100.001 }, { lengthM: 100, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }])
  ("rejects oversized roof inputs before calculation: %j", async (override) => {
    const response = await POST(request({ clientPhone: "09123456789", roofTakeoffs: [{ ...body.roofTakeoffs[0], ...override }] }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ code: expect.stringMatching(/^ROOF_(WIDTH|LENGTH)_LIMIT$/) })]) });
    expect(mocks.calculate).not.toHaveBeenCalled();
  });

it.each(["SPANDREL", "DECKING"] as const)("calculates authoritative %s-only requests with the real engine", async (kind) => {
  mocks.calculate.mockImplementation(calculateEstimate);
  mocks.materials.mockResolvedValue([spandrelMaterial(), mouldingMaterial(), deckingMaterial()]);
  const input = kind === "SPANDREL" ? { spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })] }
    : { deckingTakeoffs: [deckingTakeoff()] };
  const response = await POST(request({ ...input, clientPhone: "09123456789", totalAmount: 1, materials: [{ unitPrice: 1 }] }));
  expect(response.status).toBe(200);
  expect(mocks.materials).toHaveBeenCalledWith(kind === "SPANDREL" ? ["spandrel", "moulding"] : ["decking"]);
  expect(await response.json()).toMatchObject({ totals: { totalAmount: kind === "SPANDREL" ? 31220 : 33000 },
    groupPlans: [], snapshot: { snapshotVersion: "1.5.0", algorithm: { scope: "GUTTER_GROUPS" } } });
});

it("returns 400 for unavailable mouldings or disallowed panel/moulding colors", async () => {
  mocks.calculate.mockImplementation(calculateEstimate);
  const input = { clientPhone: "09123456789", spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "moulding" } })] };
  for (const catalog of [
    [spandrelMaterial(), mouldingMaterial({ availability: "UNAVAILABLE" })],
    [spandrelMaterial({ allowedColors: ["Red"] }), mouldingMaterial()],
    [spandrelMaterial(), mouldingMaterial({ allowedColors: ["Blue"] })],
    [spandrelMaterial(), mouldingMaterial({ profile: null })],
    [spandrelMaterial()],
    [spandrelMaterial({ category: "STEEL_DECKING" }), mouldingMaterial()],
  ]) {
    mocks.materials.mockResolvedValue(catalog);
    const response = await POST(request(input));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ issues: expect.any(Array) });
  }
});

it.each([0, 0.4201, 500.001])("returns 400 for invalid panel dimensions %s before calculation", async (widthM) => {
  mocks.materials.mockResolvedValue([spandrelMaterial()]);
  const response = await POST(request({ clientPhone: "09123456789", spandrelTakeoffs: [spandrelTakeoff({ widthM })] }));
  expect(response.status).toBe(400);
  expect(mocks.calculate).not.toHaveBeenCalled();
});

it("rejects new section/nested text limits and standalone mouldings before catalog access", async () => {
  for (const input of [{ spandrelTakeoffs: Array(33).fill(null) }, { deckingTakeoffs: Array(33).fill(null) },
    { spandrelTakeoffs: [spandrelTakeoff({ moulding: { materialId: "x".repeat(257) } })] }, { moulding: { materialId: "moulding" } }]) {
    expect((await POST(request({ ...input, clientPhone: "09123456789" }))).status).toBe(400);
  }
  expect(mocks.materials).not.toHaveBeenCalled();
});

it("returns 400 for unsafe totals and 413 for an oversized streamed panel payload", async () => {
  mocks.calculate.mockImplementation(calculateEstimate);
  mocks.materials.mockResolvedValue([deckingMaterial({ unitPrice: 1e308 })]);
  expect((await POST(request({ clientPhone: "09123456789", deckingTakeoffs: [deckingTakeoff()] }))).status).toBe(400);
  mocks.materials.mockClear();
  expect((await POST(request({ clientPhone: "09123456789", deckingTakeoffs: [deckingTakeoff()], padding: "x".repeat(2_097_152) }))).status).toBe(413);
  expect(mocks.materials).not.toHaveBeenCalled();
});
