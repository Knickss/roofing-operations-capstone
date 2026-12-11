import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { calculateEstimate } from "@/lib/estimator";
import { estimatorMaterial, spandrelMaterial, mouldingMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";
import { toPrismaJson } from "@/lib/estimator/server-catalog";
import { approvedQuotationQueueWhere, quotationDetailInclude } from "./query";
import { restoreRevisionInput } from "./revision-input";
import { parseCustomerEvent } from "./customer-decision";
import { formatQuotationNumber } from "./document";

const { authorize, loginState, auditWrite } = vi.hoisted(() => ({ authorize: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/prisma", () => {
  const url = process.env.QUOTATION_AUDIT_TEST_DATABASE_URL;
  if (!url) return { prisma: {} };
  const parsed = new URL(url);
  if (!["localhost", "127.0.0.1"].includes(parsed.hostname) || !(/^\/roofing_quotation_review_[a-f0-9]{8}$/.test(parsed.pathname) || (process.env.CI === "true" && parsed.pathname === "/ci"))) throw new Error("Use an isolated quotation test database.");
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString: url, max: 8 })) }) };
});
import { prisma } from "@/lib/prisma";
import { POST as record } from "../../app/api/quotations/[id]/customer-events/route";
import { PUT as edit } from "../../app/api/quotations/[id]/route";
import { POST as issueDraft } from "../../app/api/quotation-drafts/[id]/issue/route";
import { PUT as editDraft } from "../../app/api/quotation-drafts/[id]/route";
import { POST as checkout } from "../../app/api/sales/route";
import { POST as payment } from "../../app/api/sales/[id]/payments/route";
import { POST as archive } from "../../app/api/quotations/[id]/archive/route";
import { POST as restore } from "../../app/api/quotations/[id]/restore/route";
import { DELETE as cancelRevision } from "../../app/api/quotations/[id]/revision/route";
const { writeAuditEvent: actualWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
const staffId = "b1000000-0000-4000-8000-000000000004";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (body: unknown, method = "POST") => new Request("http://local/api/quotations", { method, headers: { Origin: "http://local", "Content-Type": "application/json" }, body: JSON.stringify(body) });
async function quote(status = "Pending", mode: "STOCKED" | "MADE_TO_ORDER" = "STOCKED", validUntil?: Date) {
  const material = await prisma.material.create({ data: { name: "Standard product", category: "HARDWARE", unitType: "PIECE", pricePerMeter: 100,
    fulfillmentMode: mode, stockQuantity: 500, allowedColors: [] } });
  return prisma.quotation.create({ data: { clientName: "Customer", clientPhone: "09123456789", status, totalAmount: 200, validUntil,
    items: { create: { materialId: material.id, quantity: 2, subtotal: 200, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE" } } }, include: quotationDetailInclude });
}
async function body(q: { id: string }, type = "ACCEPTED", extra: Record<string, unknown> = {}) {
  const current = await prisma.quotation.findUniqueOrThrow({ where: { id: q.id } });
  return { type, requestId: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString(), happenedAt: new Date().toISOString(),
    method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true, presentationMethod: "IN_PERSON", reason: "Customer requested this change", ...extra };
}
const act = async (q: { id: string }, type = "ACCEPTED", extra: Record<string, unknown> = {}) => record(req(await body(q, type, extra)), params(q.id));
const get = (q: { id: string }) => prisma.quotation.findUniqueOrThrow({ where: { id: q.id }, include: quotationDetailInclude });

describe("customer decision validation", () => {
  it.each(["WRITTEN", "VERBAL", "PHONE"])("rejects unsigned acceptance through %s", (method) => {
    expect(() => parseCustomerEvent({ type: "ACCEPTED", method, signedCopyFormat: "PAPER", confirmed: true, requestId: randomUUID(), happenedAt: new Date().toISOString() })).toThrow(/customer-signed/);
  });
  it.each([undefined, "", "OTHER", "WRITTEN"])("requires a supported signed-copy format: %s", (signedCopyFormat) => {
    expect(() => parseCustomerEvent({ type: "ACCEPTED", method: "SIGNED", signedCopyFormat, confirmed: true, requestId: randomUUID(), happenedAt: new Date().toISOString() })).toThrow(/signed paper copy or signed PDF/);
  });
  it("ignores caller-supplied acceptance identity and filing reference", () => {
    expect(parseCustomerEvent({ type: "ACCEPTED", method: "SIGNED", signedCopyFormat: "PDF", confirmed: true, customerName: "Another person", reference: "Forged filing reference", requestId: randomUUID(), happenedAt: new Date().toISOString() })).toMatchObject({ customerName: null, reference: null, signedCopyFormat: "PDF" });
  });
  it.each(["DECLINED", "WITHDRAWN", "REOPENED", "REVISION_STARTED"])("requires a reason for %s", (type) => {
    expect(() => parseCustomerEvent({ type, requestId: randomUUID(), happenedAt: new Date().toISOString() })).toThrow(/reason/);
  });
  it("rejects future dates and missing explicit agreement", () => {
    expect(() => parseCustomerEvent({ type: "ACCEPTED", method: "VERBAL", customerName: "Customer", requestId: randomUUID(), happenedAt: "2999-01-01T00:00:00.000Z" })).toThrow(/future/);
    expect(() => parseCustomerEvent({ type: "ACCEPTED", method: "SIGNED", signedCopyFormat: "PAPER", requestId: randomUUID(), happenedAt: new Date().toISOString() })).toThrow(/Confirm/);
  });
});

describe.runIf(Boolean(process.env.QUOTATION_AUDIT_TEST_DATABASE_URL))("customer events on isolated PostgreSQL", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    const staff = { role: "EMPLOYEE" as const, displayName: "Recording staff", isActive: true, authSyncPending: false };
    const profile = await prisma.userProfile.upsert({ where: { userId: staffId }, create: { userId: staffId, ...staff }, update: staff });
    authorize.mockResolvedValue({ ...profile, id: staffId, email: "fixture@example.invalid" });
    loginState.mockResolvedValue({ status: "anonymous" }); auditWrite.mockImplementation(actualWrite);
  });
  afterAll(async () => { await prisma.$disconnect(); });
  it.each(["PAPER", "PDF"])("records signed %s acceptance with canonical customer/filing details and unchanged values", async (signedCopyFormat) => {
    const q = await quote(); const response = await act(q, "ACCEPTED", { signedCopyFormat, customerName: "Another representative", reference: "Forged filing reference" });
    expect(await response.clone().json()).toHaveProperty("quotation"); expect(response.status).toBe(200);
    const saved = await get(q);
    expect(saved.effectiveAcceptanceId).toBeTruthy(); expect(saved.status).toBe("Approved");
    expect(saved.customerEvents.map((e) => e.type)).toEqual(["PRESENTED", "ACCEPTED"]);
    expect(saved.customerEvents[1]).toMatchObject({ recordedByUserId: staffId, staffName: "Recording staff", method: "SIGNED", customerName: q.clientName,
      reference: `${signedCopyFormat === "PAPER" ? "Signed paper copy" : "Signed PDF copy"} — filed under ${formatQuotationNumber({ id: q.id, createdAt: q.createdAt.toISOString() })}` });
    expect(saved.totalAmount).toBe(q.totalAmount); expect(saved.items).toEqual(q.items);
    expect(await prisma.quotation.findMany({ where: { id: q.id, ...approvedQuotationQueueWhere() } })).toHaveLength(1);
  });
  it.each(["IN_PERSON", "PRINTED", "PDF_SHARED"])("records only actual presentation via %s", async (method) => {
    const q = await quote(); expect((await act(q, "PRESENTED", { method, reference: "Shared by SMS" })).status).toBe(200);
    const saved = await get(q); expect(saved.status).toBe("Pending"); expect(saved.effectiveAcceptanceId).toBeNull(); expect(saved.customerEvents).toHaveLength(1);
  });
  it.each(["SIGNED", "WRITTEN", "VERBAL", "PHONE"])("enforces signed evidence for supplier orders: %s", async (method) => {
    const q = await quote("Pending", "MADE_TO_ORDER"); const response = await act(q, "ACCEPTED", { method, reference: "Evidence" });
    expect(response.status).toBe(method === "SIGNED" ? 200 : 400);
  });
  it("blocks legacy Approved from queue, checkout and status-only approval, then permits real acceptance", async () => {
    const q = await quote("Approved");
    expect(await prisma.quotation.findMany({ where: { id: q.id, ...approvedQuotationQueueWhere() } })).toHaveLength(0);
    const sale = await checkout(req({ quotationId: q.id, expectedUpdatedAt: q.updatedAt.toISOString(), customerPhone: q.clientPhone, paymentMethod: "CASH", amountPaid: 200, idempotencyKey: randomUUID() }));
    expect(sale.status).toBe(409); expect((await sale.json()).code).toBe("QUOTATION_ACCEPTANCE_REQUIRED");
    expect((await act(q)).status).toBe(200);
    const pending = await quote(); expect((await edit(req({ status: "Approved", expectedUpdatedAt: pending.updatedAt.toISOString() }, "PUT"), params(pending.id))).status).toBe(400);
  });
  it("keeps append-only acceptance, withdrawal, decline and reopening history", async () => {
    const q = await quote(); await act(q); expect((await act(q, "WITHDRAWN")).status).toBe(200);
    expect((await get(q)).effectiveAcceptanceId).toBeNull(); expect((await act(q, "DECLINED")).status).toBe(200);
    expect((await act(q, "REOPENED")).status).toBe(200); expect((await act(q)).status).toBe(200);
    expect((await get(q)).customerEvents.map((e) => e.type)).toEqual(["PRESENTED", "ACCEPTED", "WITHDRAWN", "DECLINED", "REOPENED", "PRESENTED", "ACCEPTED"]);
    const event = (await get(q)).customerEvents[0];
    await expect(prisma.quotationCustomerEvent.update({ where: { id: event.id }, data: { reason: "Rewrite" } })).rejects.toThrow(/append-only/);
    await expect(prisma.quotationCustomerEvent.delete({ where: { id: event.id } })).rejects.toThrow(/append-only/);
  });
  it("deduplicates retried and concurrent decisions and rejects stale versions and changed retry details", async () => {
    const q = await quote(); const input = await body(q);
    const replies = await Promise.all([record(req(input), params(q.id)), record(req(input), params(q.id))]);
    expect(replies.map((r) => r.status)).toEqual([200, 200]); expect((await get(q)).customerEvents).toHaveLength(2);
    expect((await record(req({ ...input, signedCopyFormat: "PDF" }), params(q.id))).status).toBe(409);
    expect((await record(req({ ...input, requestId: randomUUID() }), params(q.id))).status).toBe(409);
  });
  it("serializes conflicting customer decisions", async () => {
    const q = await quote(); const accept = await body(q); const decline = { ...accept, type: "DECLINED", requestId: randomUUID() };
    const responses = await Promise.all([record(req(accept), params(q.id)), record(req(decline), params(q.id))]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it.each(["expired", "archived", "disabled", "unauthenticated", "unit", "stock", "unavailable"])("refuses acceptance for %s without partial events", async (kind) => {
    const q = await quote("Pending", "STOCKED", kind === "expired" ? new Date(0) : undefined);
    if (kind === "archived") await archive(req({ expectedUpdatedAt: q.updatedAt.toISOString() }), params(q.id));
    if (kind === "disabled") await prisma.userProfile.update({ where: { userId: staffId }, data: { isActive: false } });
    if (kind === "unauthenticated") authorize.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    if (kind === "unit") await prisma.material.update({ where: { id: q.items[0].materialId }, data: { unitType: "BOX" } });
    if (kind === "stock") await prisma.material.update({ where: { id: q.items[0].materialId }, data: { stockQuantity: 0 } });
    if (kind === "unavailable") await prisma.material.update({ where: { id: q.items[0].materialId }, data: { availability: "UNAVAILABLE" } });
    expect((await act(q)).status).toBeGreaterThanOrEqual(400); expect((await get(q)).customerEvents).toHaveLength(0);
  });
  it("rolls back both inline presentation and acceptance if auditing fails", async () => {
    const q = await quote(); auditWrite.mockRejectedValue(new Error("Test audit failure"));
    expect((await act(q)).status).toBe(500); expect(await get(q)).toEqual(q);
  });
  it.each(["FULL", "DEPOSIT"])("accepts into existing POS for %s and preserves checkout retries and later collections", async (paymentOption) => {
    const q = await quote(); await act(q); const accepted = await get(q);
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { pricePerMeter: 999 } });
    const input = { quotationId: q.id, expectedUpdatedAt: accepted.updatedAt.toISOString(), customerPhone: q.clientPhone, paymentOption,
      paymentMethod: "CASH", amountPaid: paymentOption === "FULL" ? 200 : 50, idempotencyKey: randomUUID() };
    const response = await checkout(req(input)); expect(response.status).toBe(201); const sale = await response.json();
    expect(sale.totalAmount).toBe(200); expect(sale.items[0].priceSold).toBe(100);
    expect((await checkout(req(input))).status).toBe(201);
    expect((await act(q, "WITHDRAWN")).status).toBe(409);
    if (paymentOption === "DEPOSIT") {
      const collected = await payment(req({ paymentMethod: "CASH", amount: 150, idempotencyKey: randomUUID() }), params(sale.id));
      expect(collected.status).toBe(201); expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).amountPaid).toBe(200);
    }
  });
  it("restores roof inputs and links a fresh revision; accepting it atomically supersedes the original", async () => {
    const mat = estimatorMaterial({ id: randomUUID(), category: "ROOFING", unitType: "METER", effectiveCoverage: 1, ffdEligible: false });
    const material = await prisma.material.create({ data: { id: mat.id, name: mat.name, category: "ROOFING", unitType: "METER", pricePerMeter: mat.unitPrice, effectiveCoverage: 1, stockQuantity: 1000 } });
    const calc = calculateEstimate({ materials: [mat], roofTakeoffs: [{ id: "roof", label: "Original roof", materialId: mat.id, widthM: 4, lengthM: 3, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }] });
    const q = await prisma.quotation.create({ data: { clientName: "Revision client", clientPhone: "09123456789", totalAmount: calc.totals.totalAmount,
      calculationSnapshot: toPrismaJson(calc.snapshot), items: { create: calc.commercialLines.map((line) => ({ materialId: material.id, quantity: line.quantity,
        subtotal: line.subtotal, unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType })) } }, include: quotationDetailInclude });
    const original = restoreRevisionInput(q); expect(original.note).toBeNull(); expect(original.payload.roofTakeoffs[0].widthM).toBe(String(calc.snapshot.roofTakeoffs[0].widthM));
    const started = await act(q, "REVISION_STARTED"); expect(started.status).toBe(200); const { draftId } = await started.json();
    const draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    const issued = await issueDraft(req({ expectedUpdatedAt: draft.updatedAt.toISOString() }), params(draftId)); expect(issued.status).toBe(201); const replacement = await issued.json();
    expect(replacement.revisionOfId).toBe(q.id); expect((await get(q)).supersededById).toBeNull();
    expect((await act(replacement, "ACCEPTED", { signedCopyFormat: "PDF" })).status).toBe(200);
    expect((await get(q)).supersededById).toBe(replacement.id); expect((await get(q)).customerEvents.at(-1)?.type).toBe("SUPERSEDED");
    expect((await get(replacement)).effectiveAcceptanceId).toBeTruthy();
  });
  it("retains incomplete legacy lines and blocks revision creation until explicit recovery review", async () => {
    const q = await quote(); const response = await act(q, "REVISION_STARTED"); const { draftId } = await response.json();
    const draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } }); expect(draft.revisionNote).toMatch(/incomplete/);
    expect((await issueDraft(req({ expectedUpdatedAt: draft.updatedAt.toISOString() }), params(draft.id))).status).toBe(409);
    expect((await editDraft(req({ payload: draft.payload, expectedUpdatedAt: draft.updatedAt.toISOString() }, "PUT"), params(draft.id))).status).toBe(400);
    const recovered = await editDraft(req({ payload: draft.payload, revisionInputsConfirmed: true, expectedUpdatedAt: draft.updatedAt.toISOString() }, "PUT"), params(draft.id)); expect(await recovered.json()).toMatchObject({id:draft.id}); expect(recovered.status).toBe(200); // Manual-only legacy revisions do not invent a project takeoff.
  });

  it("saves restored old moulding inputs from an untouched recovery draft without inventing missing measurements", async () => {
    const materials = [spandrelMaterial({ id: randomUUID() }), mouldingMaterial({ id: randomUUID() })];
    for (const material of materials) await prisma.material.create({ data: { id: material.id, name: material.name, category: material.category, unitType: material.unitType,
      profile: material.profile, pricePerMeter: material.unitPrice, effectiveCoverage: material.effectiveCoverage, mouldingUsableLengthMm: material.mouldingUsableLengthMm,
      stockQuantity: 10000, allowedColors: [] } });
    const calc = calculateEstimate({ materials, spandrelTakeoffs: [spandrelTakeoff({ materialId: materials[0].id, moulding: { materialId: materials[1].id } })] });
    const oldSnapshot = { ...calc.snapshot, materials: calc.snapshot.materials.map((material) => ({ ...material, mouldingUsableLengthMm: undefined })) };
    const q = await prisma.quotation.create({ data: { clientName: "Historical ceiling", clientPhone: "09123456789", totalAmount: calc.totals.totalAmount,
      calculationSnapshot: toPrismaJson(oldSnapshot), items: { create: calc.commercialLines.map((line) => ({ materialId: line.materialId, quantity: line.quantity, subtotal: line.subtotal,
        unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType })) } }, include: quotationDetailInclude });
    const fallback = restoreRevisionInput({ ...q, calculationSnapshot: null });
    const draft = await prisma.quotationDraft.create({ data: { clientName: q.clientName, revisionOfId: q.id, revisionNote: fallback.note,
      payload: toPrismaJson(fallback.payload), createdByUserId: staffId, updatedByUserId: staffId } });
    const restored = restoreRevisionInput(q); expect(restored.note).toBeNull();
    const response = await editDraft(req({ payload: restored.payload, expectedUpdatedAt: draft.updatedAt.toISOString() }, "PUT"), params(draft.id));
    expect(response.status).toBe(200);
    const saved = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect(saved.revisionNote).toBeNull(); expect(saved.payload).toEqual(toPrismaJson(restored.payload));
    expect((await get(q)).calculationSnapshot).toEqual(q.calculationSnapshot);
  });

  async function revision(q: { id: string }) {
    const started = await act(q, "REVISION_STARTED");
    expect(started.status).toBe(200);
    const { draftId } = await started.json();
    let draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    if (draft.revisionNote) {
      const updated = await editDraft(req({ payload: draft.payload, revisionInputsConfirmed: true, expectedUpdatedAt: draft.updatedAt.toISOString() }, "PUT"), params(draft.id));
      expect(updated.status).toBe(200);
      draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    }
    const issued = await issueDraft(req({ expectedUpdatedAt: draft.updatedAt.toISOString() }), params(draft.id));
    expect(issued.status).toBe(201);
    return await issued.json() as { id: string };
  }
  it("does not duplicate a revision draft on a lost-response retry", async () => {
    const q = await quote(); const input = await body(q, "REVISION_STARTED");
    const first = await record(req(input), params(q.id)), second = await record(req(input), params(q.id));
    expect((await first.json()).draftId).toBe((await second.json()).draftId);
    expect(await prisma.quotationDraft.count({ where: { revisionOfId: q.id } })).toBe(1);
    expect((await get(q)).customerEvents).toHaveLength(1);
  });
  it("revises a proposed replacement through the same original without leaving competing proposals open", async () => {
    const q = await quote(); const proposed = await revision(q);
    const continued = await act(proposed, "REVISION_STARTED"); expect(continued.status).toBe(200);
    const { draftId } = await continued.json();
    const draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(draft.revisionOfId).toBe(q.id);
    expect((await get(proposed)).archivedAt).not.toBeNull();
    expect((await act(proposed)).status).toBe(409);
    const issued = await issueDraft(req({ expectedUpdatedAt: draft.updatedAt.toISOString() }), params(draftId));
    expect(issued.status).toBe(201);
    const next = await issued.json(); expect(next.revisionOfId).toBe(q.id);
    expect((await act(next)).status).toBe(200);
    expect((await get(q)).supersededById).toBe(next.id);
  });
  it("resumes an existing proposed replacement and allows its renewed acceptance after withdrawal", async () => {
    const q = await quote(); await act(q);
    const first = await revision(q);
    const resumed = await act(q, "REVISION_STARTED");
    expect((await resumed.json()).revisionQuotationId).toBe(first.id);
    expect(await prisma.quotation.count({ where: { revisionOfId: q.id } })).toBe(1);
    expect((await get(q)).effectiveAcceptanceId).toBeTruthy();
    const responses = await Promise.all([act(first), act(first)]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const selected = (await get(q)).supersededById!;
    expect(await prisma.quotation.count({ where: { id: { in: [q.id, first.id] }, ...approvedQuotationQueueWhere() } })).toBe(1);
    expect((await act({ id: selected }, "WITHDRAWN")).status).toBe(200);
    expect((await get(q)).effectiveAcceptanceId).toBeNull();
    expect((await act({ id: selected })).status).toBe(200);
    expect((await get(q)).customerEvents.filter((e) => e.type === "SUPERSEDED")).toHaveLength(1);
  });
  it("holds checkout during a revision, and permits it after cancellation without losing acceptance", async () => {
    const q = await quote(); await act(q); const replacement = await revision(q); const current = await get(q);
    const input = { quotationId: q.id, expectedUpdatedAt: current.updatedAt.toISOString(), customerPhone: q.clientPhone,
      paymentOption: "FULL", paymentMethod: "CASH", amountPaid: 200, idempotencyKey: randomUUID() };
    const blocked = await checkout(req(input)); expect(blocked.status).toBe(409);
    expect((await blocked.json()).code).toBe("QUOTATION_UNDER_REVISION");
    expect(await prisma.quotation.count({ where: { id: q.id, ...approvedQuotationQueueWhere() } })).toBe(0);
    const canceled = await cancelRevision(req({ revisionId: replacement.id, expectedUpdatedAt: current.updatedAt.toISOString() }, "DELETE"), params(q.id));
    expect(canceled.status).toBe(200);
    expect((await get(q)).effectiveAcceptanceId).toBe(current.effectiveAcceptanceId);
    expect((await get(replacement)).archivedAt).not.toBeNull();
    expect(await prisma.quotation.count({ where: { id: q.id, ...approvedQuotationQueueWhere() } })).toBe(1);
    const sale = await checkout(req({ ...input, expectedUpdatedAt: (await get(q)).updatedAt.toISOString() }));
    expect(sale.status).toBe(201);
    expect((await act(replacement)).status).toBe(409); expect((await act(q, "REVISION_STARTED")).status).toBe(409);
    expect((await get(replacement)).customerEvents.map((e) => e.type)).toEqual(["REVISION_CREATED"]);
  });

  it("keeps one draft across concurrent revision requests and blocks original acceptance until cancellation", async () => {
    const q = await quote(); const input = await body(q, "REVISION_STARTED");
    const responses = await Promise.all([record(req(input), params(q.id)), record(req({ ...input, requestId: randomUUID() }), params(q.id))]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const drafts = await Promise.all(responses.map((response) => response.json()));
    expect(drafts[0].draftId).toBe(drafts[1].draftId);
    expect(await prisma.quotationDraft.count({ where: { revisionOfId: q.id } })).toBe(1);
    expect((await act(q)).status).toBe(409);
    const canceled = await cancelRevision(req({ revisionId: drafts[0].draftId, expectedUpdatedAt: (await get(q)).updatedAt.toISOString() }, "DELETE"), params(q.id));
    expect(canceled.status).toBe(200);
    expect(await prisma.quotationDraft.count({ where: { revisionOfId: q.id } })).toBe(0);
    expect((await act(q)).status).toBe(200);
  });

  it("does not restore a canceled proposal over a newer revision, or cancel a different draft from a stale editor", async () => {
    const q = await quote(); const proposed = await revision(q);
    expect((await archive(req({ expectedUpdatedAt: (await get(proposed)).updatedAt.toISOString() }), params(proposed.id))).status).toBe(200);
    const started = await act(q, "REVISION_STARTED"); const next = await started.json();
    expect((await restore(req({ expectedUpdatedAt: (await get(proposed)).updatedAt.toISOString() }), params(proposed.id))).status).toBe(409);
    expect((await cancelRevision(req({ revisionId: proposed.id }, "DELETE"), params(q.id))).status).toBe(409);
    expect(await prisma.quotationDraft.findUnique({ where: { id: next.draftId } })).not.toBeNull();
  });

  it("rejects cancellation from an editor that predates another staff member's saved draft edits", async () => {
    const q = await quote(); const started = await act(q, "REVISION_STARTED"); const { draftId } = await started.json();
    const draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect((await editDraft(req({ payload: { ...(draft.payload as object), clientName: "New saved revision" }, revisionInputsConfirmed: true, expectedUpdatedAt: draft.updatedAt.toISOString() }, "PUT"), params(draftId))).status).toBe(200);
    const canceled = await cancelRevision(req({ revisionId: draftId, revisionUpdatedAt: draft.updatedAt.toISOString(), expectedUpdatedAt: (await get(q)).updatedAt.toISOString() }, "DELETE"), params(q.id));
    expect(canceled.status).toBe(409);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } })).clientName).toBe("New saved revision");
  });
  it("preserves historical balance collections without retroactive acceptance", async () => {
    const q = await quote(); await act(q); const current = await get(q);
    const response = await checkout(req({ quotationId: q.id, expectedUpdatedAt: current.updatedAt.toISOString(), customerPhone: q.clientPhone,
      paymentOption: "DEPOSIT", paymentMethod: "CASH", amountPaid: 50, idempotencyKey: randomUUID() }));
    const sale = await response.json(); expect(response.status).toBe(201);
    // Model an older converted quotation whose acceptance was never captured.
    await prisma.quotation.update({ where: { id: q.id }, data: { effectiveAcceptanceId: null } });
    expect((await payment(req({ paymentMethod: "CASH", amount: 150, idempotencyKey: randomUUID() }), params(sale.id))).status).toBe(201);
    expect((await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).amountPaid).toBe(200);
  });
  it("does not let a changed catalog bypass the signature requirement", async () => {
    const q = await quote("Pending", "MADE_TO_ORDER");
    await prisma.quotationItem.update({ where: { id: q.items[0].id }, data: { fulfillmentModeSnapshot: "MADE_TO_ORDER" } });
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { fulfillmentMode: "STOCKED" } });
    expect((await act(q, "ACCEPTED", { method: "VERBAL" })).status).toBe(400);
    expect((await get(q)).customerEvents).toHaveLength(0);
  });
  it.each(["WRITTEN", "VERBAL", "PHONE"])("rejects unsigned structured custom-cut orders via %s", async (method) => {
    const q = await quote();
    await prisma.quotation.update({ where: { id: q.id }, data: { calculationSnapshot: { fixedRuns: [{ id: "run", materialId: q.items[0].materialId, lengthMm: 2000, quantity: 2 }] } } });
    const response = await act(q, "ACCEPTED", { method, reference: "Customer conversation" });
    expect(response.status).toBe(400); expect((await response.json()).error).toMatch(/customer-signed/);
    expect((await get(q)).customerEvents).toHaveLength(0);
  });
  it("keeps customer history private from exposed API roles and prevents a foreign acceptance pointer", async () => {
    const q = await quote(); await act(q); const other = await quote();
    await expect(prisma.quotation.update({ where: { id: other.id }, data: { effectiveAcceptanceId: (await get(q)).effectiveAcceptanceId } })).rejects.toThrow();
    for (const role of ["anon", "authenticated"]) {
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        return tx.quotationCustomerEvent.findMany();
      })).rejects.toThrow(/permission denied/);
    }
    const events = await prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe("SET LOCAL ROLE roofing_app"); return tx.quotationCustomerEvent.findMany({ where: { quotationId: q.id } }); });
    expect(events).toHaveLength(2);
  });
  it("blocks acceptance above a new maximum without modifying the saved quotation or recording sharing", async () => {
    const q = await quote();
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { maximumSaleQuantity: 1 } });
    const response = await act(q);
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: "ABOVE_SALE_MAXIMUM" });
    const saved = await get(q);
    expect(saved.customerEvents).toEqual([]); expect(saved.effectiveAcceptanceId).toBeNull();
    expect(saved.customerPresentedAt).toBeNull(); expect(saved.items[0].quantity).toBe(2);
    expect((await act(q, "REVISION_STARTED")).status).toBe(200);
  });
  it("freezes maximums at acceptance for full/deposit checkout and later collections", async () => {
    for (const paymentOption of ["FULL", "DEPOSIT"] as const) {
      const q = await quote();
      await prisma.material.update({ where: { id: q.items[0].materialId }, data: { maximumSaleQuantity: 2 } });
      expect((await act(q)).status).toBe(200);
      const current = await get(q);
      expect(current.customerEvents.find((event) => event.id === current.effectiveAcceptanceId)?.minimumQuantitySnapshot).toEqual({ version: 2, products: [{ materialId: q.items[0].materialId, unitType: "PIECE", minimum: 1, maximum: 2, quantity: 2 }] });
      await prisma.material.update({ where: { id: q.items[0].materialId }, data: { maximumSaleQuantity: 1 } });
      const response = await checkout(req({ quotationId: q.id, expectedUpdatedAt: current.updatedAt.toISOString(), customerPhone: q.clientPhone, paymentOption, paymentMethod: "CASH", amountPaid: paymentOption === "FULL" ? 200 : 50, idempotencyKey: randomUUID() }));
      const sale = await response.json(); expect(response.status).toBe(201);
      expect(sale.items[0].quantity).toBe(2);
      if (paymentOption === "DEPOSIT") expect((await payment(req({ paymentMethod: "CASH", amount: 150, idempotencyKey: randomUUID() }), params(sale.id))).status).toBe(201);
    }
  });
  it("rechecks maximums after withdrawal and rejects direct over-limit API checkout without stock changes", async () => {
    const q = await quote(); const materialId = q.items[0].materialId;
    await prisma.material.update({ where: { id: materialId }, data: { maximumSaleQuantity: 2, canSellDirectly: true } });
    expect((await act(q)).status).toBe(200);
    expect((await act(q, "WITHDRAWN")).status).toBe(200);
    await prisma.material.update({ where: { id: materialId }, data: { maximumSaleQuantity: 1, allowedColors: ["Red", "Blue"] } });
    expect(await (await act(q)).json()).toHaveProperty("code", "ABOVE_SALE_MAXIMUM");
    const direct = await checkout(req({ paymentMethod: "CASH", amountPaid: 500, items: ["Red", "Blue"].map((selectedColor) => ({ materialId, expectedUnitType: "PIECE", expectedUnitPrice: 100, quantity: 1, selectedColor })), idempotencyKey: randomUUID() }));
    expect(direct.status).toBe(409); expect(await direct.json()).toHaveProperty("code", "ABOVE_SALE_MAXIMUM");
    expect((await prisma.material.findUniqueOrThrow({ where: { id: materialId } })).stockQuantity).toBe(500);
    expect(await prisma.sale.count({ where: { quotationId: q.id } })).toBe(0);
  });
  it("waits for a catalog maximum update and validates the committed cap before acceptance", async () => {
    const q = await quote();
    let release!: () => void, locked!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const editing = prisma.$transaction(async (tx) => {
      await tx.material.update({ where: { id: q.items[0].materialId }, data: { maximumSaleQuantity: 1 } });
      locked(); await hold;
    });
    await ready;
    const decision = act(q);
    try {
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ waiting: number }[]>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%Material%FOR UPDATE%'`;
        expect(row.waiting).toBe(1);
      }, { timeout: 2000, interval: 20 });
    } finally { release(); }
    await editing;
    const response = await decision;
    expect(response.status).toBe(409); expect(await response.json()).toHaveProperty("code", "ABOVE_SALE_MAXIMUM");
    expect((await get(q)).customerEvents).toEqual([]);
  });
  it("requires revision after a minimum rises, without changing a saved quotation or inventing acceptance", async () => {
    const q = await quote("Approved");
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
    const response = await act(q);
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: "BELOW_SALE_MINIMUM" });
    const saved = await get(q);
    expect(saved.customerEvents).toEqual([]); expect(saved.effectiveAcceptanceId).toBeNull();
    expect(saved.items[0].quantity).toBe(2); expect(saved.totalAmount).toBe(200);
    expect((await act(q, "REVISION_STARTED")).status).toBe(200);
  });
  it("snapshots aggregate minima at acceptance and preserves full/downpayment checkout plus later collections", async () => {
    for (const paymentOption of ["FULL", "DEPOSIT"] as const) {
      const q = await quote();
      await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 2 } });
      expect((await act(q)).status).toBe(200);
      let current = await get(q);
      expect(current.customerEvents.find((event) => event.id === current.effectiveAcceptanceId)?.minimumQuantitySnapshot).toEqual({ version: 2, products: [{ materialId: q.items[0].materialId, unitType: "PIECE", minimum: 2, maximum: null, quantity: 2 }] });
      await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
      const response = await checkout(req({ quotationId: q.id, expectedUpdatedAt: current.updatedAt.toISOString(), customerPhone: q.clientPhone, paymentOption, paymentMethod: "CASH", amountPaid: paymentOption === "FULL" ? 200 : 50, idempotencyKey: randomUUID() }));
      const sale = await response.json(); expect(response.status).toBe(201);
      expect(sale.items[0].quantity).toBe(2); expect(sale.totalAmount).toBe(200);
      if (paymentOption === "DEPOSIT") expect((await payment(req({ paymentMethod: "CASH", amount: 150, idempotencyKey: randomUUID() }), params(sale.id))).status).toBe(201);
      current = await get(q); expect(current.items[0].quantity).toBe(2);
    }
  });
  it("rechecks current minima after withdrawal and aggregates saved colors/duplicates before acceptance", async () => {
    const q = await quote();
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100, allowedColors: ["Red", "Blue"] } });
    await prisma.quotationItem.update({ where: { id: q.items[0].id }, data: { quantity: 60, subtotal: 6000, selectedColor: "Red" } });
    await prisma.quotationItem.create({ data: { quotationId: q.id, materialId: q.items[0].materialId, quantity: 40, subtotal: 4000, selectedColor: "Blue", unitTypeSnapshot: "PIECE", unitPriceSnapshot: 100 } });
    await prisma.quotation.update({ where: { id: q.id }, data: { totalAmount: 10000 } });
    expect((await act(q)).status).toBe(200);
    await act(q, "WITHDRAWN");
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 101 } });
    expect((await act(q)).status).toBe(409);
  });

  it("retains an invalid legacy revision draft, blocks save/issue, then snapshots the corrected quotation", async () => {
    const q = await quote();
    const started = await act(q, "REVISION_STARTED"); const { draftId } = await started.json();
    const draft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
    const body = { payload: draft.payload, revisionInputsConfirmed: true, expectedUpdatedAt: draft.updatedAt.toISOString() };
    const invalid = await editDraft(req(body, "PUT"), params(draftId));
    expect(invalid.status).toBe(400); expect((await invalid.json()).error).toMatch(/minimum 100.*entered 2/);
    expect((await issueDraft(req({ expectedUpdatedAt: draft.updatedAt.toISOString() }), params(draftId))).status).toBe(409);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } })).toEqual(draft);
    const payload = draft.payload as { addOns: { quantity: string }[] };
    const corrected = await editDraft(req({ ...body, payload: { ...payload, addOns: payload.addOns.map((line) => ({ ...line, quantity: "101" })) } }, "PUT"), params(draftId));
    expect(corrected.status).toBe(200);
    const savedDraft = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } });
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 102 } });
    const staleIssue = await issueDraft(req({ expectedUpdatedAt: savedDraft.updatedAt.toISOString() }), params(draftId));
    expect(staleIssue.status).toBe(400); expect((await staleIssue.json()).error).toMatch(/minimum 102.*entered 101/);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: draftId } })).toEqual(savedDraft);
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
    const issued = await issueDraft(req({ expectedUpdatedAt: savedDraft.updatedAt.toISOString() }), params(draftId));
    expect(issued.status).toBe(201); const created = await issued.json();
    expect(created.items[0]).toMatchObject({ quantity: 101, minimumSaleQuantitySnapshot: 100 });
    expect(created.effectiveAcceptanceId).toBeNull(); expect((await get(q)).items[0].quantity).toBe(2);
  });
  it("rejects a direct API shortfall without writes and accepts colors totaling the current minimum", async () => {
    const q = await quote(); const product = q.items[0].materialId;
    await prisma.material.update({ where: { id: product }, data: { canSellDirectly: true, minimumSaleQuantity: 100, allowedColors: ["Red", "Blue"] } });
    const submit = (a: number, b: number, idempotencyKey = randomUUID()) => checkout(req({ paymentMethod: "CASH", amountPaid: 20000, items: [{ materialId: product, expectedUnitType: "PIECE", expectedUnitPrice: 100, quantity: a, selectedColor: "Red" }, { materialId: product, expectedUnitType: "PIECE", expectedUnitPrice: 100, quantity: b, selectedColor: "Blue" }], idempotencyKey }));
    const invalid = await submit(40, 40); expect(invalid.status).toBe(409); expect(await invalid.json()).toHaveProperty("code", "BELOW_SALE_MINIMUM");
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product } })).stockQuantity).toBe(500);
    const key = randomUUID(); const valid = await submit(60, 41, key); expect(valid.status).toBe(201);
    const sale = await valid.json(); expect(sale.items.reduce((sum: number, line: { quantity: number }) => sum + line.quantity, 0)).toBe(101);
    await prisma.material.update({ where: { id: product }, data: { minimumSaleQuantity: 200 } });
    const replay = await submit(60, 41, key); expect(replay.status).toBe(201); expect((await replay.json()).id).toBe(sale.id);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product } })).stockQuantity).toBe(399);
  });

  it("honors an authentic pre-feature acceptance with null minimum provenance", async () => {
    const q = await quote("Approved");
    const event = await prisma.quotationCustomerEvent.create({ data: { quotationId: q.id, quotationVersion: q.updatedAt, type: "ACCEPTED", happenedAt: new Date(), recordedByUserId: staffId, staffRole: "EMPLOYEE", requestId: randomUUID(), requestDigest: "a".repeat(64), method: "VERBAL", customerName: "Earlier customer" } });
    const current = await prisma.quotation.update({ where: { id: q.id }, data: { effectiveAcceptanceId: event.id } });
    expect(event.minimumQuantitySnapshot).toBeNull();
    await prisma.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
    const response = await checkout(req({ quotationId: q.id, expectedUpdatedAt: current.updatedAt.toISOString(), customerPhone: q.clientPhone, paymentMethod: "CASH", amountPaid: 200, idempotencyKey: randomUUID() }));
    expect(response.status).toBe(201); expect((await response.json()).items[0].quantity).toBe(2);
    expect((await prisma.quotationCustomerEvent.findUniqueOrThrow({ where: { id: event.id } })).minimumQuantitySnapshot).toBeNull();
  });

  it("waits for an in-flight catalog update and checks the newly committed minimum before accepting", async () => {
    const q = await quote();
    let release!: () => void, locked!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const editing = prisma.$transaction(async (tx) => {
      await tx.material.update({ where: { id: q.items[0].materialId }, data: { minimumSaleQuantity: 100 } });
      locked(); await hold;
    });
    await ready;
    const decision = act(q);
    try {
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ waiting: number }[]>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%Material%FOR UPDATE%'`;
        expect(row.waiting).toBe(1);
      }, { timeout: 2000, interval: 20 });
    } finally { release(); }
    await editing;
    const response = await decision;
    expect(response.status).toBe(409); expect(await response.json()).toHaveProperty("code", "BELOW_SALE_MINIMUM");
    expect((await get(q)).effectiveAcceptanceId).toBeNull(); expect((await get(q)).customerEvents).toEqual([]);
  });

});
