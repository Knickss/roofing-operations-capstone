import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, validateAuditEvent, type AuditEvent } from "@/lib/audit/contract";
import { auditSqlContract } from "@/lib/audit/sql-contract";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { draftSnapshot, quotationAuditContext, quotationSnapshot } from "./audit";
import { quotationDetailInclude } from "./query";
import { makeRoofDraft, makeSpandrelDraft, makeDeckingDraft } from "@/app/(app)/estimator/estimator-form";
import { createEstimatorDraft, type EstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { toPrismaJson, adaptEstimatorMaterial } from "@/lib/estimator/server-catalog";
import { studyEnvelopeFixture } from "@/lib/estimator/study-test-fixtures";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import { estimatorDraftToCreateInput } from "./draft-payload";
import { ESTIMATOR_LIMITS } from "@/lib/estimator/limits";

const { authorize, loginState, auditWrite } = vi.hoisted(() => ({ authorize: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.QUOTATION_AUDIT_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(/^\/roofing_quotation_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Quotation tests require an isolated loopback quotation or CI database.");
  }
  const max = process.env.QUOTATION_TEST_SINGLE_CONNECTION === "true" ? 1 : 8;
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max })) }) };
});

import { prisma } from "@/lib/prisma";
import { POST as createDraft, GET as listDrafts } from "../../app/api/quotation-drafts/route";
import { PUT as editDraft, DELETE as deleteDraft, GET as getDraft } from "../../app/api/quotation-drafts/[id]/route";
import { POST as issueDraft } from "../../app/api/quotation-drafts/[id]/issue/route";
import { GET as previewDraft } from "../../app/api/quotation-drafts/[id]/preview/route";
import { compareDraftPreview } from "./draft-preview";
import { POST as directIssue, GET as listQuotations } from "../../app/api/quotations/route";
import { PUT as editQuotation, GET as getQuotation } from "../../app/api/quotations/[id]/route";
import { POST as customerEvent } from "../../app/api/quotations/[id]/customer-events/route";
import { POST as archiveQuotation } from "../../app/api/quotations/[id]/archive/route";
import { POST as restoreQuotation } from "../../app/api/quotations/[id]/restore/route";
import { getAuditLog, listAuditLogs } from "@/lib/audit/service";
import { readAuditEvent } from "@/lib/audit/read";

const { writeAuditEvent: actualWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
const ids = {
  OWNER: "90000000-0000-4000-8000-000000000001", ADMIN: "90000000-0000-4000-8000-000000000002",
  EMPLOYEE: "90000000-0000-4000-8000-000000000003",
};
let actorId: string = ids.ADMIN;
let previousLogIds: string[] = [];
let pool: pg.Pool;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (method: string, body?: unknown) => new Request("http://local/api/quotations", {
  method, headers: { Origin: "http://local", "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
async function roofMaterial() {
  return prisma.material.create({ data: { name: "Quotation roof", sku: `QUOTE-${randomUUID()}`, category: "ROOFING", unitType: "METER",
    pricePerMeter: 100, effectiveCoverage: 1, fulfillmentMode: "STOCKED", stockQuantity: 1000, allowedColors: ["Red"] } });
}
async function panelFixture() {
  const spandrel = await prisma.material.create({ data: { name: "Plain spandrel", category: "SPANDREL", profile: "SPANDREL_PANEL",
    unitType: "METER", pricePerMeter: 80, effectiveCoverage: 0.14 } });
  const moulding = await prisma.material.create({ data: { name: "Plain moulding", category: "SPANDREL", profile: "SPANDREL_MOULDING",
    unitType: "PIECE", pricePerMeter: 100, mouldingUsableLengthMm: 2250, ffdEligible: false } });
  const decking = await prisma.material.create({ data: { name: "Webdeck 48", category: "STEEL_DECKING", profile: "WEBDECK",
    unitType: "METER", pricePerMeter: 550, effectiveCoverage: 1 } });
  const body = createEstimatorDraft({ clientName: "Panel customer", clientPhone: "09123456789", roofTakeoffs: [], runs: [], addOns: [],
    contingencies: {}, nextRoofNumber: 1,
    spandrelTakeoffs: [{ ...makeSpandrelDraft(1, "ceiling"), materialId: spandrel.id, widthM: "72", panelLengthM: "0.6",
      moulding: { materialId: moulding.id, selectedColor: "" } }],
    deckingTakeoffs: [{ ...makeDeckingDraft(1, "deck"), materialId: decking.id, widthM: "10", panelLengthM: "6" }],
  });
  return { spandrel, moulding, decking, body };
}
function payload(materialId: string, clientName = "Quotation customer"): EstimatorDraft {
  return createEstimatorDraft({ clientName, clientPhone: "09123456789", roofTakeoffs: [{ ...makeRoofDraft(1, "roof-1"), materialId, selectedColor: "Red", widthM: "4", lengthM: "3" }],
    runs: [], addOns: [], contingencies: {}, nextRoofNumber: 2 });
}
const createInput = (materialId: string) => ({ clientName: "Direct customer", clientPhone: "09123456789", roofTakeoffs: [{ id: "roof-1", label: "Roof takeoff 1", materialId,
  selectedColor: "Red", widthM: 4, lengthM: 3, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }] });
async function draft() {
  const material = await roofMaterial();
  const savedPayload = payload(material.id);
  const saved = await prisma.quotationDraft.create({ data: { clientName: savedPayload.clientName, payload: toPrismaJson(savedPayload),
    createdByUserId: ids.ADMIN, updatedByUserId: ids.ADMIN } });
  return { ...saved, savedPayload };
}
async function quotation(status = "Pending", immutable = true) {
  const material = await roofMaterial();
  return prisma.quotation.create({ data: { clientName: "Original customer", status, totalAmount: 200,
    ...(immutable ? { calculationSnapshot: { version: 1, marker: "Frozen calculation" } } : {}),
    roofLength: 3, roofWidth: 4, items: { create: { materialId: material.id, quantity: 2, subtotal: 200,
      unitPriceSnapshot: 100, unitTypeSnapshot: "METER", selectedColor: "Red" } } }, include: quotationDetailInclude });
}
async function logs() {
  return prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds }, group: "QUOTATIONS" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}
const allNewLogs = () => prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds } } });
async function rejectAudit(action = "ALL") {
  auditWrite.mockImplementation(async (tx, event) => {
    await tx.$queryRaw`SELECT set_config('roofing.quotation_test_reject', ${action}, true)`;
    return actualWrite(tx, event);
  });
}
async function waitForLock(table: string, count = 1) {
  await vi.waitFor(async () => {
    const result = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()
      AND pid <> pg_backend_pid() AND wait_event_type = 'Lock' AND query LIKE $1`, [`%${table}%`]);
    expect(result.rows[0].n).toBeGreaterThanOrEqual(count);
  }, { timeout: 3000, interval: 20 });
}

describe.runIf(Boolean(process.env.QUOTATION_AUDIT_TEST_DATABASE_URL))("quotation auditing on isolated PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.QUOTATION_AUDIT_TEST_DATABASE_URL, max: 8 });
    // CI shares its disposable database with preceding suites. Retain their
    // accounts and append-only history while releasing their synthetic Owner.
    await prisma.userProfile.updateMany({ where: { role: "OWNER", userId: { not: ids.OWNER } }, data: { role: "EMPLOYEE" } });
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION public.roofing_quotation_test_reject() RETURNS trigger
      LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
        IF current_setting('roofing.quotation_test_reject', true) IN ('ALL', NEW.action) THEN
          RAISE EXCEPTION 'Simulated quotation audit failure.';
        END IF; RETURN NEW;
      END; $$`);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'roofing_quotation_test_reject') THEN
      CREATE TRIGGER roofing_quotation_test_reject BEFORE INSERT ON public."AccountChangeLog"
      FOR EACH ROW EXECUTE FUNCTION public.roofing_quotation_test_reject(); END IF; END $$`);
    await prisma.$executeRawUnsafe("REVOKE ALL ON FUNCTION public.roofing_quotation_test_reject() FROM PUBLIC");
  });
  beforeEach(async () => {
    vi.resetAllMocks();
    actorId = ids.ADMIN;
    for (const [role, userId] of Object.entries(ids)) {
      const data = { role: role as "OWNER" | "ADMIN" | "EMPLOYEE", displayName: `Quotation ${role}`, isActive: true, authSyncPending: false };
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    }
    authorize.mockImplementation(async () => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      return profile.isActive && !profile.authSyncPending ? { ...profile, id: profile.userId, email: "quotation@example.invalid" }
        : NextResponse.json({ error: "Forbidden" }, { status: 403 });
    });
    loginState.mockResolvedValue({ status: "anonymous" });
    auditWrite.mockImplementation(actualWrite);
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
  });
  afterAll(async () => { await prisma?.$disconnect(); await pool?.end(); });

  it("previews a persisted draft without writes, creates Pending at current prices, and keeps frozen readback after later changes", async () => {
    const fixture = await panelFixture();
    const saved = await (await createDraft(request("POST", { payload: fixture.body }))).json();
    const auditCount = (await logs()).length;
    const quotationCount = await prisma.quotation.count();
    const saleCount = await prisma.sale.count();
    const previewResponse = await previewDraft(request("GET"), params(saved.id));
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json();
    expect(preview).toMatchObject({ draftId: saved.id, clientName: saved.clientName });
    expect(preview).not.toHaveProperty("createdAt");
    expect(await prisma.quotation.count()).toBe(quotationCount);
    expect(await prisma.sale.count()).toBe(saleCount);
    expect((await logs()).length).toBe(auditCount);
    await prisma.material.update({ where: { id: fixture.spandrel.id }, data: { pricePerMeter: 95 } });
    const createdResponse = await issueDraft(request("POST", { expectedUpdatedAt: preview.updatedAt }), params(saved.id));
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    expect(created.status).toBe("Pending");
    expect(created.sale).toBeNull();
    expect(compareDraftPreview(preview, created)?.changes.join(" ")).toContain("80.00 → 95.00");
    expect(await prisma.quotationDraft.findUnique({ where: { id: saved.id } })).toBeNull();
    expect((await previewDraft(request("GET"), params(saved.id))).status).toBe(404);
    await prisma.material.update({ where: { id: fixture.spandrel.id }, data: { pricePerMeter: 999, name: "Changed after creation" } });
    const readback = await (await getQuotation(request("GET"), params(created.id))).json();
    expect(readback.totalAmount).toBe(created.totalAmount);
    expect(readback.calculationSnapshot).toEqual(created.calculationSnapshot);
    expect(readback.documentSnapshot).toEqual(created.documentSnapshot);
    expect(readback.items.map((item: { subtotal: number; unitPriceSnapshot: number }) => [item.subtotal, item.unitPriceSnapshot]))
      .toEqual(created.items.map((item: { subtotal: number; unitPriceSnapshot: number }) => [item.subtotal, item.unitPriceSnapshot]));
    expect(await prisma.sale.count()).toBe(saleCount);
  });

  it.each(["spandrel", "decking"])("saves, restores and issues a %s-only shared draft with matching SQL audits", async (kind) => {
    const fixture = await panelFixture();
    const body = { ...fixture.body, ...(kind === "spandrel" ? { deckingTakeoffs: [] } : { spandrelTakeoffs: [] }) };
    const response = await createDraft(request("POST", { payload: body }));
    expect(response.status).toBe(201);
    const saved = await response.json();
    expect(saved.payload).toEqual(body);
    expect((await (await getDraft(request("GET"), params(saved.id))).json()).payload).toEqual(body);
    const issuedResponse = await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id));
    expect(issuedResponse.status).toBe(201);
    const issued = await issuedResponse.json();
    expect(issued.items.find((item: { panelRequirementSnapshot: unknown }) => item.panelRequirementSnapshot)).toMatchObject({
      quantity: kind === "spandrel" ? 309 : 60,
      panelRequirementSnapshot: { kind: kind === "spandrel" ? "SPANDREL" : "DECKING", totalPanelCount: kind === "spandrel" ? 515 : 10 },
    });
    const events = await logs();
    expect(events.map((event) => event.action)).toEqual(["QUOTATION_DRAFT_CREATED", "QUOTATION_ISSUED"]);
    expect(events[0].details).toMatchObject({ after: { spandrelTakeoffCount: kind === "spandrel" ? 1 : 0,
      deckingTakeoffCount: kind === "decking" ? 1 : 0, mouldingSelectionCount: kind === "spandrel" ? 1 : 0,
      preview: [{ kind: kind === "spandrel" ? "SPANDREL" : "DECKING", lengthM: kind === "spandrel" ? 0.6 : 6 }] } });
    expect(events[1].details).toMatchObject({ after: { itemsPreview: expect.arrayContaining([expect.objectContaining({ panels: expect.objectContaining({ batchCount: 1 }) })]) } });
  });

  it("preserves merged length batches, issued rates and separate manual/generated mouldings through frozen readback", async () => {
    const { body, spandrel, moulding, decking } = await panelFixture();
    const draftBody = { ...body,
      spandrelTakeoffs: [...body.spandrelTakeoffs, { ...makeSpandrelDraft(2, "short"), materialId: spandrel.id, widthM: "0.15", panelLengthM: "1" }],
      deckingTakeoffs: [...body.deckingTakeoffs, { ...makeDeckingDraft(2, "deck-short"), materialId: decking.id, widthM: "5", panelLengthM: "4" }],
      addOns: [{ id: "manual", materialId: moulding.id, selectedColor: "", quantity: "3" }],
    };
    const saved = await (await createDraft(request("POST", { payload: draftBody }))).json();
    const response = await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id));
    expect(response.status).toBe(201);
    const issued = await response.json();
    expect(issued.totalAmount).toBe(75680);
    const record = await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id }, include: quotationDetailInclude });
    expect(record.items).toHaveLength(4);
    const ordered = issued.items as { commercialSourceSnapshot: { source: string }; quantity: number }[];
    expect(ordered.filter((item) => item.commercialSourceSnapshot.source === "SPANDREL_MOULDING")).toMatchObject([{ quantity: 65 }]);
    expect(ordered.filter((item) => item.commercialSourceSnapshot.source === "MANUAL_ADD_ON")).toMatchObject([{ quantity: 3 }]);
    expect(issued.items.find((item: { materialId: string }) => item.materialId === spandrel.id)).toMatchObject({ quantity: 311,
      unitPriceSnapshot: 80, panelRequirementSnapshot: { totalPanelCount: 517, totalLinearMeters: 311, batches: [
        { sourceTakeoffId: "ceiling", panelCount: 515, panelLengthM: 0.6 }, { sourceTakeoffId: "short", panelCount: 2, panelLengthM: 1 },
      ] }, commercialSourceSnapshot: { source: "SPANDREL_TAKEOFF", sourceTakeoffIds: ["ceiling", "short"] } });
    expect(issued.items.find((item: { materialId: string }) => item.materialId === decking.id)).toMatchObject({ quantity: 80,
      panelRequirementSnapshot: { totalPanelCount: 15, batches: [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }] } });
    const frozenAudit = quotationSnapshot(record);
    await prisma.material.updateMany({ where: { id: { in: [spandrel.id, moulding.id, decking.id] } }, data: {
      name: "Renamed catalog product", category: "HARDWARE", unitType: "BOX", pricePerMeter: 999, effectiveCoverage: 0.001,
      allowedColors: ["Blue"], availability: "UNAVAILABLE",
    } });
    const read = await (await getQuotation(request("GET"), params(issued.id))).json();
    expect(read.calculationSnapshot).toEqual(issued.calculationSnapshot);
    expect(read.totalAmount).toBe(75680);
    for (const item of issued.items) expect(read.items.find((candidate: { id: string }) => candidate.id === item.id)).toMatchObject({
      panelRequirementSnapshot: item.panelRequirementSnapshot, commercialSourceSnapshot: item.commercialSourceSnapshot,
      quantity: item.quantity, unitPriceSnapshot: item.unitPriceSnapshot, unitTypeSnapshot: item.unitTypeSnapshot,
    });
    expect((await logs())[1].details).toMatchObject({ after: { itemsDigest: frozenAudit.itemsDigest,
      itemsPreview: expect.arrayContaining([expect.objectContaining({ panels: expect.objectContaining({ batchCount: 2 }),
        commercialSource: expect.objectContaining({ source: "SPANDREL_TAKEOFF" }) })]) } });
  });

  it.each(["spandrel", "decking"])("directly issues a %s-only quotation with authoritative item metadata", async (kind) => {
    const fixture = await panelFixture();
    const body = { ...fixture.body, ...(kind === "spandrel" ? { deckingTakeoffs: [] } : { spandrelTakeoffs: [] }) };
    const input = estimatorDraftToCreateInput(body, [fixture.spandrel, fixture.moulding, fixture.decking].map(adaptEstimatorMaterial));
    const response = await directIssue(request("POST", { clientName: input.clientName, clientPhone: input.clientPhone,
      ...input.estimator, panelRequirementSnapshot: { totalPanelCount: 999 }, commercialSourceSnapshot: { source: "MANUAL_ADD_ON" } }));
    expect(response.status).toBe(201);
    const issued = await response.json();
    const expected = calculateEstimate({ ...input.estimator, materials: [fixture.spandrel, fixture.moulding, fixture.decking].map(adaptEstimatorMaterial) });
    expect(issued.calculationSnapshot).toEqual(expected.snapshot);
    for (const line of expected.commercialLines) expect(issued.items).toEqual(expect.arrayContaining([expect.objectContaining({
      materialId: line.materialId, quantity: line.quantity, unitPriceSnapshot: line.unitPrice, unitTypeSnapshot: line.unitType,
      panelRequirementSnapshot: line.panelRequirementSnapshot ?? null, commercialSourceSnapshot: line.commercialSourceSnapshot,
    })]));
  });

  it.each(["unavailable", "wrong-role", "moulding-color", "coverage-precision"])("rejects a stale draft after a %s catalog change without issuance effects", async (change) => {
    const { body, spandrel, moulding } = await panelFixture();
    const saved = await (await createDraft(request("POST", { payload: body }))).json();
    const count = await prisma.quotation.count();
    await prisma.material.update({ where: { id: change === "moulding-color" ? moulding.id : spandrel.id }, data:
      change === "unavailable" ? { availability: "UNAVAILABLE" } : change === "wrong-role" ? { category: "HARDWARE" }
        : change === "moulding-color" ? { allowedColors: ["Red"] } : { effectiveCoverage: 0.1401 } });
    expect((await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id))).status).toBe(400);
    expect(await prisma.quotation.count()).toBe(count);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).payload).toEqual(saved.payload);
    expect((await logs()).map((event) => event.action)).toEqual(["QUOTATION_DRAFT_CREATED"]);
  });

  it("waits for a concurrent nested moulding price change and recalculates under the material lock", async () => {
    const { body, moulding } = await panelFixture();
    const saved = await (await createDraft(request("POST", { payload: body }))).json();
    const connection = await pool.connect();
    let pending: Promise<Response> | undefined;
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Material" SET "pricePerMeter"=150 WHERE id=$1', [moulding.id]);
      pending = issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id));
      await waitForLock("Material");
      await connection.query("COMMIT");
      const response = await pending;
      expect(response.status).toBe(201);
      const issued = await response.json();
      expect(issued.items.find((item: { materialId: string }) => item.materialId === moulding.id)).toMatchObject({
        unitPriceSnapshot: 150, quantity: 65, subtotal: 9750, commercialSourceSnapshot: { source: "SPANDREL_MOULDING" },
      });
      expect(issued.totalAmount).toBe(67470);
    } finally { await connection.query("ROLLBACK"); connection.release(); await pending; }
  });

  it("locks referenced catalog rows during draft validation and rejects a concurrent eligibility change", async () => {
    const { body, moulding } = await panelFixture();
    const count = await prisma.quotationDraft.count();
    const connection = await pool.connect();
    let pending: Promise<Response> | undefined;
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Material" SET "ffdEligible"=true WHERE id=$1', [moulding.id]);
      pending = createDraft(request("POST", { payload: body }));
      await waitForLock("Material");
      await connection.query("COMMIT");
      expect((await pending).status).toBe(400);
      expect(await prisma.quotationDraft.count()).toBe(count);
      expect(await logs()).toHaveLength(0);
    } finally { await connection.query("ROLLBACK"); connection.release(); await pending; }
  });

  it("rolls back new-only issuance and draft removal when the SQL audit rejects new metadata", async () => {
    const { body } = await panelFixture();
    const saved = await (await createDraft(request("POST", { payload: body }))).json();
    const quoteCount = await prisma.quotation.count();
    const itemCount = await prisma.quotationItem.count();
    await rejectAudit("QUOTATION_ISSUED");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try { expect((await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id))).status).toBe(500); }
    finally { spy.mockRestore(); }
    expect(await prisma.quotation.count()).toBe(quoteCount);
    expect(await prisma.quotationItem.count()).toBe(itemCount);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).payload).toEqual(saved.payload);
    expect((await logs()).map((event) => event.action)).toEqual(["QUOTATION_DRAFT_CREATED"]);
  });

  it("rejects unauthenticated panel writes without durable draft or quotation effects", async () => {
    const { body, spandrel } = await panelFixture();
    const quoteCount = await prisma.quotation.count();
    const draftCount = await prisma.quotationDraft.count();
    authorize.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    expect((await createDraft(request("POST", { payload: body }))).status).toBe(401);
    expect((await directIssue(request("POST", { clientName: body.clientName, clientPhone: body.clientPhone, spandrelTakeoffs: [{
      kind: "SPANDREL", id: "ceiling", label: "Ceiling", materialId: spandrel.id, widthM: 72, panelLengthM: 0.6,
    }] }))).status).toBe(401);
    expect(await prisma.quotation.count()).toBe(quoteCount);
    expect(await prisma.quotationDraft.count()).toBe(draftCount);
    expect(await logs()).toHaveLength(0);
  });

  it("preserves maximum supported direct issue, shared draft edit/reopen/issue and audit effects for Employee", async () => {
    const fixture = studyEnvelopeFixture();
    const materials = fixture.materials.map((material, index) => ({ ...material, sku: `STUDY-${index}` }));
    for (const material of materials) {
      const { unitPrice, ...fields } = material;
      const data = { ...fields, allowedColors: [...material.allowedColors], availability: "AVAILABLE" as const,
        pricePerMeter: unitPrice, stockQuantity: 10000 };
      await prisma.material.upsert({ where: { id: material.id }, create: data, update: data });
    }
    const beforeStock = await prisma.material.findMany({ where: { id: { in: materials.map((material) => material.id) } },
      select: { id: true, stockQuantity: true }, orderBy: { id: "asc" } });
    const expectedDirect = calculateEstimate({ ...fixture.estimator, materials });
    actorId = ids.EMPLOYEE;
    const directResponse = await directIssue(request("POST", { clientName: fixture.draft.clientName,
      clientPhone: fixture.draft.clientPhone, ...fixture.estimator }));
    expect(directResponse.status).toBe(201);
    const direct = await directResponse.json();
    expect(direct.calculationSnapshot).toEqual(expectedDirect.snapshot);
    expect(direct.totalAmount).toBe(3702964.8);
    expect(direct.status).toBe("Pending");
    actorId = ids.ADMIN;
    const saveResponse = await createDraft(request("POST", { payload: fixture.draft }));
    expect(saveResponse.status).toBe(201);
    const saved = await saveResponse.json();
    actorId = ids.EMPLOYEE;
    const shared = { ...fixture.draft, clientName: "Shared study estimate" };
    const editedResponse = await editDraft(request("PUT", { payload: shared, expectedUpdatedAt: saved.updatedAt }), params(saved.id));
    expect(editedResponse.status).toBe(200);
    const edited = await editedResponse.json();
    const reopened = await (await getDraft(new Request("http://local"), params(saved.id))).json();
    expect(reopened.payload).toEqual(shared);
    const expectedDraft = calculateEstimate({ ...estimatorDraftToCreateInput(shared, materials).estimator, materials });
    const issueResponse = await issueDraft(request("POST", { expectedUpdatedAt: edited.updatedAt }), params(saved.id));
    expect(issueResponse.status).toBe(201);
    const issued = await issueResponse.json();
    expect(issued.calculationSnapshot).toEqual(expectedDraft.snapshot);
    expect(issued.totalAmount).toBe(direct.totalAmount);
    expect(issued.documentSnapshot).toEqual(direct.documentSnapshot);
    expect(await prisma.quotationDraft.findUnique({ where: { id: saved.id } })).toBeNull();
    expect(await prisma.material.findMany({ where: { id: { in: materials.map((material) => material.id) } },
      select: { id: true, stockQuantity: true }, orderBy: { id: "asc" } })).toEqual(beforeStock);
    expect((await logs()).map((event) => [event.action, event.actorRole])).toEqual([
      ["QUOTATION_ISSUED", "EMPLOYEE"], ["QUOTATION_DRAFT_CREATED", "ADMIN"],
      ["QUOTATION_DRAFT_UPDATED", "EMPLOYEE"], ["QUOTATION_ISSUED", "EMPLOYEE"],
    ]);
  });

  it("rejects excessive direct, draft create/update and stored-draft work without quotation, draft or audit writes", async () => {
    const gutter = estimatorMaterial({ id: `study-reject-${randomUUID()}`, sku: `STUDY-REJECT-${randomUUID()}` });
    const { unitPrice, ...fields } = gutter;
    await prisma.material.create({ data: { ...fields, allowedColors: [...gutter.allowedColors], availability: "AVAILABLE", pricePerMeter: unitPrice } });
    const bad = { ...payload(gutter.id), roofTakeoffs: [], runs: [
      { id: "run", label: "Run", materialId: gutter.id, selectedColor: "", lengthM: "6", quantity: "2000" },
    ] };
    const saved = await prisma.quotationDraft.create({ data: { clientName: bad.clientName, payload: toPrismaJson(bad) } });
    const quoteCount = await prisma.quotation.count();
    const draftCount = await prisma.quotationDraft.count();
    const body = { clientName: bad.clientName, clientPhone: bad.clientPhone, fixedRuns: [
      { id: "run", label: "Run", materialId: gutter.id, lengthMm: 6000, quantity: 2000 },
    ] };
    for (const response of [await directIssue(request("POST", body)), await createDraft(request("POST", { payload: bad })),
      await editDraft(request("PUT", { payload: bad }), params(saved.id)), await issueDraft(request("POST"), params(saved.id))]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ issues: [{ field: "fixedRuns" }] });
    }
    expect(await prisma.quotation.count()).toBe(quoteCount);
    expect(await prisma.quotationDraft.count()).toBe(draftCount);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).toEqual(saved);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it.each(["width", "slope", "pitch", "gutter", "spares", "addOn", "amount"])("rejects %s bounds for direct issue and draft create/update/issue without durable effects", async (kind) => {
    const roof = await roofMaterial();
    const gutter = await prisma.material.create({ data: { name: "Numeric-bound gutter", category: "ACCESSORIES", unitType: "PIECE",
      pricePerMeter: 500, ffdEligible: true, stockLengthMm: 2440, overlapMm: 190, minimumReusableOffcutMm: 500 } });
    const hardware = await prisma.material.create({ data: { name: "Numeric-bound hardware", category: "HARDWARE", unitType: "BOX", pricePerMeter: 250 } });
    if (kind === "amount") await prisma.material.update({ where: { id: roof.id }, data: { pricePerMeter: 1e308 } });
    const bad: EstimatorDraft = { ...payload(roof.id),
      roofTakeoffs: [{ ...payload(roof.id).roofTakeoffs[0],
        widthM: kind === "width" ? "500.001" : "4",
        lengthM: kind === "slope" ? "100.001" : kind === "pitch" ? "100" : "3",
        lengthMode: kind === "slope" ? "SLOPE_LENGTH" : "HORIZONTAL_RUN", pitchDegrees: "15" }],
      runs: [{ id: "run", label: "Run", materialId: gutter.id, selectedColor: "", lengthM: kind === "gutter" ? "1000.001" : "4", quantity: "1" }],
      addOns: [{ id: "addon", materialId: hardware.id, selectedColor: "", quantity: kind === "addOn" ? "10001" : "1" }],
      contingencies: { [`${gutter.id}::`]: { extraStockPieces: kind === "spares" ? "1001" : "0" } },
    };
    // Insert an old-style invalid saved draft only in this isolated fixture.
    const saved = await prisma.quotationDraft.create({ data: { clientName: bad.clientName, payload: toPrismaJson(bad), createdByUserId: ids.ADMIN } });
    const direct = { clientName: bad.clientName, clientPhone: bad.clientPhone,
      roofTakeoffs: bad.roofTakeoffs.map((row) => ({ ...row, widthM: Number(row.widthM), lengthM: Number(row.lengthM), pitchDegrees: Number(row.pitchDegrees) })),
      fixedRuns: bad.runs.map((row) => ({ ...row, lengthMm: Number(row.lengthM) * 1000, quantity: Number(row.quantity) })),
      manualAddOns: bad.addOns.map((row) => ({ ...row, quantity: Number(row.quantity) })),
      contingencies: [{ materialId: gutter.id, extraStockPieces: Number(bad.contingencies[`${gutter.id}::`].extraStockPieces) }],
    };
    actorId = ids.EMPLOYEE;
    const quotationCount = await prisma.quotation.count();
    const draftCount = await prisma.quotationDraft.count();
    const stockBefore = await prisma.material.findMany({ where: { id: { in: [roof.id, gutter.id, hardware.id] } }, select: { id: true, stockQuantity: true }, orderBy: { id: "asc" } });
    for (const response of [await directIssue(request("POST", direct)), await createDraft(request("POST", { payload: bad })),
      await editDraft(request("PUT", { payload: bad, expectedUpdatedAt: saved.updatedAt }), params(saved.id)),
      await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt }), params(saved.id))]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ issues: expect.any(Array) });
    }
    expect(await prisma.quotation.count()).toBe(quotationCount);
    expect(await prisma.quotationDraft.count()).toBe(draftCount);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).toEqual(saved);
    expect(await prisma.material.findMany({ where: { id: { in: [roof.id, gutter.id, hardware.id] } }, select: { id: true, stockQuantity: true }, orderBy: { id: "asc" } })).toEqual(stockBefore);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it("rechecks stored-draft field bounds and current catalog rules before issue", async () => {
    const saved = await draft();
    const oversized = { ...saved.savedPayload, runs: Array(201).fill(null) };
    await prisma.quotationDraft.update({ where: { id: saved.id }, data: { payload: toPrismaJson(oversized) } });
    expect((await issueDraft(request("POST"), params(saved.id))).status).toBe(400);
    const gutter = await prisma.material.create({ data: { name: "Invalid current joins", pricePerMeter: 500,
      category: "ACCESSORIES", unitType: "PIECE", ffdEligible: true, stockLengthMm: 2440, overlapMm: 2440, minimumReusableOffcutMm: 500 } });
    const changed = { ...saved.savedPayload, roofTakeoffs: [], runs: [
      { id: "run", label: "Run", materialId: gutter.id, selectedColor: "", lengthM: "6", quantity: "1" },
    ] };
    await prisma.quotationDraft.update({ where: { id: saved.id }, data: { payload: toPrismaJson(changed) } });
    const count = await prisma.quotation.count();
    const response = await issueDraft(request("POST"), params(saved.id));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ issues: [{ code: "INVALID_FFD_CATALOG_RULES" }] });
    expect(await prisma.quotation.count()).toBe(count);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).payload).toEqual(changed);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it.each(["direct", "createDraft", "editDraft"])("rejects oversized %s streams with misleading Content-Length before business writes", async (entry) => {
    const saved = await draft();
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new Uint8Array(ESTIMATOR_LIMITS.requestBytes).fill(32));
      controller.enqueue(Uint8Array.of(32));
      controller.close();
    } });
    const init: RequestInit & { duplex: "half" } = { method: entry === "editDraft" ? "PUT" : "POST", body: stream,
      duplex: "half", headers: { Origin: "http://local", "Content-Type": "application/json", "Content-Length": "1" } };
    const streamed = new Request("http://local/api/quotations", init);
    const response = entry === "direct" ? await directIssue(streamed) : entry === "createDraft" ? await createDraft(streamed)
      : await editDraft(streamed, params(saved.id));
    expect(response.status).toBe(413);
    expect(await allNewLogs()).toHaveLength(0);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).toEqual(
      expect.objectContaining({ payload: saved.payload, updatedAt: saved.updatedAt }));
  });

  it("keeps the deployed SQL contract identical to the expanded typed registry", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_audit_contract() AS contract`;
    expect(row.contract).toEqual(auditSqlContract());
  });

  it("reads and issues v1 drafts and accepts historical typed audits without optional panel fields", async () => {
    const material = await roofMaterial();
    const current = payload(material.id);
    const { spandrelTakeoffs, deckingTakeoffs, nextSpandrelNumber, nextDeckingNumber, ...fields } = current;
    expect([spandrelTakeoffs, deckingTakeoffs]).toEqual([[], []]);
    expect([nextSpandrelNumber, nextDeckingNumber]).toEqual([1, 1]);
    const legacy = { ...fields, version: 1 };
    const saved = await prisma.quotationDraft.create({ data: { clientName: legacy.clientName, payload: toPrismaJson(legacy) } });
    expect((await (await getDraft(request("GET"), params(saved.id))).json()).payload).toEqual(legacy);
    expect((await editDraft(request("PUT", { payload: legacy }), params(saved.id))).status).toBe(200);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).payload).toEqual(legacy);
    expect(await logs()).toHaveLength(0);
    const response = await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt.toISOString() }), params(saved.id));
    expect(response.status).toBe(201);
    const issued = await response.json();
    const record = await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id }, include: quotationDetailInclude });
    const actor = auditActorFromProfile(await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } }));
    const after = quotationSnapshot(record);
    const before = draftSnapshot(saved);
    const historicalDraft = Object.fromEntries(Object.entries(before).filter(([key]) =>
      !["spandrelTakeoffCount", "deckingTakeoffCount", "mouldingSelectionCount"].includes(key)));
    const historicalQuotation = { ...after, itemsPreview: after.itemsPreview.map(({ commercialSource, panels, ...item }) => {
      expect(commercialSource?.source).toBe("ROOF_TAKEOFF");
      expect(panels).toBeUndefined();
      return item;
    }) };
    const event = { ...quotationAuditContext(actor, after), action: "QUOTATION_ISSUED", details: { after: historicalQuotation, sourceDraft: historicalDraft } };
    expect(() => validateAuditEvent(event)).not.toThrow();
    await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(event)}::jsonb)`).resolves.toHaveLength(1);
  });

  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("records %s durable draft saves with trusted snapshots", async (role) => {
    actorId = ids[role];
    const material = await roofMaterial();
    const body = payload(material.id, "  Draft customer  ");
    const response = await createDraft(request("POST", { payload: body, actorName: "Forged", token: "excluded-secret" }));
    expect(response.status).toBe(201);
    const saved = await response.json();
    expect(saved.clientName).toBe("Draft customer");
    expect(saved.payload).not.toHaveProperty("token");
    const [event] = await logs();
    expect(event).toMatchObject({ action: "QUOTATION_DRAFT_CREATED", actorId, actorName: `Quotation ${role}`, actorRole: role,
      targetId: saved.id, targetName: "Draft customer", targetUserId: null, category: "BUSINESS", outcome: "SUCCESS" });
    expect(event.details).toEqual({ after: draftSnapshot(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })) });
    expect(JSON.stringify(event)).not.toContain("excluded-secret");
  });

  it("records edited draft configurations but suppresses unchanged saves and object-key reorderings", async () => {
    const saved = await draft();
    expect((await editDraft(request("PUT", { payload: saved.savedPayload }), params(saved.id))).status).toBe(200);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).updatedAt).toEqual(saved.updatedAt);
    expect(await logs()).toHaveLength(0);
    const changed = { ...saved.savedPayload, roofTakeoffs: saved.savedPayload.roofTakeoffs.map((roof) => ({ ...roof, widthM: "6" })) };
    expect((await editDraft(request("PUT", { payload: changed, expectedUpdatedAt: saved.updatedAt.toISOString() }), params(saved.id))).status).toBe(200);
    const [event] = await logs();
    expect(event).toMatchObject({ action: "QUOTATION_DRAFT_UPDATED", targetId: saved.id });
    expect(event.details).toMatchObject({ before: { preview: [{ widthM: 4 }] }, after: { preview: [{ widthM: 6 }] } });
    const after = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } });
    const reordered = Object.fromEntries(Object.entries(changed).reverse());
    expect((await editDraft(request("PUT", { payload: reordered }), params(saved.id))).status).toBe(200);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).updatedAt).toEqual(after.updatedAt);
    expect(await logs()).toHaveLength(1);
  });

  it("preserves discarded draft identity/configuration after deletion and later actor renames", async () => {
    const saved = await draft();
    expect((await deleteDraft(request("DELETE", { expectedUpdatedAt: saved.updatedAt.toISOString() }), params(saved.id))).status).toBe(200);
    expect(await prisma.quotationDraft.findUnique({ where: { id: saved.id } })).toBeNull();
    await prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Later name" } });
    const [event] = await logs();
    expect(readAuditEvent(event)).toMatchObject({ actor: { name: "Quotation ADMIN" }, target: { id: saved.id, name: saved.clientName },
      details: { before: { roofTakeoffCount: 1, preview: [{ label: "Roof takeoff 1", widthM: 4, lengthM: 3 }] } } });
    expect((await deleteDraft(request("DELETE"), params(saved.id))).status).toBe(404);
    expect(await logs()).toHaveLength(1);
  });

  it("issues a shared draft with one linking event and no automatic deletion event", async () => {
    const saved = await draft();
    const response = await issueDraft(request("POST", { expectedUpdatedAt: saved.updatedAt.toISOString() }), params(saved.id));
    expect(response.status).toBe(201);
    const issued = await response.json();
    expect(issued.clientPhone).toBe("09123456789");
    expect(issued.status).toBe("Pending");
    expect(issued.calculationSnapshot).not.toBeNull();
    expect(issued.items[0].roofSheetSnapshot).toMatchObject({ version: 1, totalSheetCount: 4,
      totalLinearMeters: issued.items[0].quantity, batches: [{ sheetCount: 4 }] });
    expect(await prisma.quotationDraft.findUnique({ where: { id: saved.id } })).toBeNull();
    const events = await logs();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "QUOTATION_ISSUED", targetId: issued.id });
    expect(events[0].details).toMatchObject({ after: { id: issued.id, reference: events[0].targetReference, clientName: saved.clientName },
      sourceDraft: { id: saved.id, reference: `Draft ${saved.id}`, clientName: saved.clientName, roofTakeoffCount: 1 } });
    expect((await issueDraft(request("POST"), params(saved.id))).status).toBe(409);
    expect(await logs()).toHaveLength(1);
  });

  it("records direct issue with no source draft and the persisted calculation and totals", async () => {
    const material = await roofMaterial();
    const response = await directIssue(request("POST", createInput(material.id)));
    expect(response.status).toBe(201);
    const issued = await response.json();
    expect(issued.clientPhone).toBe("09123456789");
    const [event] = await logs();
    expect(issued.calculationSnapshot.snapshotVersion).toBe("1.5.0");
    expect(issued.items[0].roofSheetSnapshot).toMatchObject({ materialId: material.id, selectedColor: "Red", totalSheetCount: 4,
      totalLinearMeters: issued.items[0].quantity, batches: [{ sourceRoofId: "roof-1", sourceRoofLabel: "Roof takeoff 1" }] });
    expect(event.details).toMatchObject({ after: { itemsPreview: [{ roofSheets: { totalSheetCount: 4,
      totalLinearMeters: issued.items[0].quantity, batchCount: 1 } }] } });
    expect(event.details).toEqual({ after: quotationSnapshot(await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id }, include: quotationDetailInclude })), sourceDraft: null });
    expect(event.targetReference).toMatch(/^QT-\d{8}-[A-Z0-9]{4}$/);
  });

  it("keeps draft changes beyond the preview detectable and can discard an incomplete legacy draft", async () => {
    const saved = await draft();
    const expanded = { ...saved.savedPayload, roofTakeoffs: Array.from({ length: 5 }, (_, index) => ({ ...saved.savedPayload.roofTakeoffs[0], id: `roof-${index}`, label: `Roof ${index}` })) };
    expect((await editDraft(request("PUT", expanded), params(saved.id))).status).toBe(200);
    const changed = { ...expanded, roofTakeoffs: expanded.roofTakeoffs.map((roof, index) => index === 4 ? { ...roof, widthM: "5" } : roof) };
    expect((await editDraft(request("PUT", changed), params(saved.id))).status).toBe(200);
    const changedRecord = await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } });
    const event = (await logs()).find((row) => (row.details as { after: { configurationDigest: string } }).after.configurationDigest === draftSnapshot(changedRecord).configurationDigest)!;
    const details = event.details as { before: { preview: unknown; configurationDigest: string }; after: { preview: unknown; configurationDigest: string; roofTakeoffCount: number } };
    expect(details.before.preview).toEqual(details.after.preview);
    expect(details.before.configurationDigest).not.toBe(details.after.configurationDigest);
    expect(details.after.roofTakeoffCount).toBe(5);
    const legacy = await prisma.quotationDraft.create({ data: { clientName: "", payload: toPrismaJson({ ...saved.savedPayload, clientName: "", roofTakeoffs: [makeRoofDraft(1, "legacy-roof")] }) } });
    expect((await deleteDraft(request("DELETE"), params(legacy.id))).status).toBe(200);
    expect((await logs()).find((row) => row.targetId === legacy.id)?.details).toMatchObject({ before: { clientName: "Untitled draft", roofTakeoffCount: 1, preview: [] } });
  });

  it("keeps quotation lines beyond the preview detectable and snapshots readable after later record deletion", async () => {
    const saved = await quotation("Pending", false);
    await prisma.quotationItem.createMany({ data: Array.from({ length: 4 }, () => ({ quotationId: saved.id, materialId: saved.items[0].materialId,
      quantity: 2, subtotal: 200, unitPriceSnapshot: 100, unitTypeSnapshot: "METER", selectedColor: "Red" })) });
    const before = await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude });
    const items = before.items.map((item, index) => ({ materialId: item.materialId, quantity: index === 4 ? 4 : item.quantity, selectedColor: "Red" }));
    expect((await editQuotation(request("PUT", { items }), params(saved.id))).status).toBe(200);
    const [event] = await logs();
    expect(event.details).toMatchObject({ before: { itemCount: 5 }, after: { itemCount: 5, totalAmount: 1200 } });
    const details = event.details as { before: { itemsDigest: string }; after: { itemsDigest: string } };
    expect(details.before.itemsDigest).not.toBe(details.after.itemsDigest);
    await prisma.quotation.delete({ where: { id: saved.id } });
    expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: event.id } }))).toMatchObject({
      target: { id: saved.id, name: saved.clientName }, details: { after: { itemsPreview: expect.arrayContaining([expect.objectContaining({ materialName: "Quotation roof", unitPrice: 100 })]) } },
    });
  });

  it.each([["Pending", "Approved"], ["Pending", "Rejected"], ["Approved", "Pending"], ["Rejected", "Pending"], ["Draft", "Approved"], ["Draft", "Rejected"]])("blocks status-only %s → %s without fabricating customer history", async (from, to) => {
    const saved = await quotation(from);
    expect((await editQuotation(request("PUT", { status: to, expectedUpdatedAt: saved.updatedAt.toISOString() }), params(saved.id))).status).toBe(400);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(saved);
    expect(await logs()).toHaveLength(0);
  });

  it.each([501, 42, {}, [], true, "bad\u0000reason", "two\nlines"])("rejects invalid reasons without mutation or event: %j", async (reason) => {
    const saved = await quotation();
    const actualReason = reason === 501 ? "x".repeat(501) : reason;
    expect((await editQuotation(request("PUT", { status: "Rejected", clientName: "Should roll back", reason: actualReason }), params(saved.id))).status).toBe(400);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(saved);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it.each([
    ["Approved", "Rejected"], ["Rejected", "Approved"], ["Converted to Sale", "Pending"], ["Pending", "Converted to Sale"],
  ])("rejects invalid or terminal %s → %s transitions without false success", async (from, to) => {
    const saved = await quotation(from);
    expect([400, 409]).toContain((await editQuotation(request("PUT", { status: to }), params(saved.id))).status);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).status).toBe(from);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["Pending", "Approved", "Rejected", "Draft"])("suppresses unchanged %s saves and timestamps", async (status) => {
    const saved = await quotation(status);
    const requestedStatus = status === "Draft" ? "Pending" : status;
    expect((await editQuotation(request("PUT", { clientName: saved.clientName, status: requestedStatus }), params(saved.id))).status).toBe(200);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).updatedAt).toEqual(saved.updatedAt);
    expect(await logs()).toHaveLength(0);
  });

  it("refuses a combined metadata edit and status-only decision atomically", async () => {
    const saved = await quotation();
    expect((await editQuotation(request("PUT", { clientName: "Renamed client", status: "Rejected", reason: "Budget" }), params(saved.id))).status).toBe(400);
    expect(await getQuotation(new Request("http://local"), params(saved.id)).then(r=>r.json())).toMatchObject({ clientName: saved.clientName, status: "Pending" });
    expect(await logs()).toHaveLength(0);
  });

  it("preserves legacy manual item editing, snapshots exact repriced lines, and suppresses an identical re-save", async () => {
    const saved = await quotation("Pending", false);
    const items = [{ materialId: saved.items[0].materialId, quantity: 3, selectedColor: "Red" }];
    expect((await editQuotation(request("PUT", { items }), params(saved.id))).status).toBe(200);
    const [event] = await logs();
    expect(event.details).toMatchObject({ before: { totalAmount: 200, itemsPreview: [{ quantity: 2, unitPrice: 100 }] },
      after: { totalAmount: 300, itemsPreview: [{ quantity: 3, subtotal: 300, materialName: "Quotation roof" }] } });
    const after = await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude });
    expect((await editQuotation(request("PUT", { items }), params(saved.id))).status).toBe(200);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(after);
    expect(await logs()).toHaveLength(1);
  });

  it("does not mistake reordered unchanged manual lines for an edit", async () => {
    const saved = await quotation("Pending", false);
    await prisma.quotationItem.create({ data: { quotationId: saved.id, materialId: saved.items[0].materialId, quantity: 3, subtotal: 300,
      unitPriceSnapshot: 100, unitTypeSnapshot: "METER", selectedColor: "Red" } });
    await prisma.quotation.update({ where: { id: saved.id }, data: { totalAmount: 500 } });
    const before = await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude });
    const items = before.items.map((item) => ({ materialId: item.materialId, quantity: item.quantity, selectedColor: "Red" })).reverse();
    expect((await editQuotation(request("PUT", { items }), params(saved.id))).status).toBe(200);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("bounds large Unicode snapshots and retains useful archive details within the SQL payload limit", async () => {
    const saved = await quotation();
    await prisma.material.update({ where: { id: saved.items[0].materialId }, data: { name: "🧱".repeat(100), sku: "色".repeat(64) + randomUUID() } });
    await prisma.quotationItem.updateMany({ where: { quotationId: saved.id }, data: { selectedColor: "色".repeat(100) } });
    await prisma.quotationItem.createMany({ data: Array.from({ length: 5 }, () => ({ quotationId: saved.id, materialId: saved.items[0].materialId,
      quantity: 2, subtotal: 200, unitPriceSnapshot: 100, unitTypeSnapshot: "METER", selectedColor: "色".repeat(100) })) });
    await prisma.quotation.update({ where: { id: saved.id }, data: { clientName: "🧱".repeat(200) } });
    expect((await archiveQuotation(request("POST", { reason: "🧱".repeat(250) }), params(saved.id))).status).toBe(200);
    expect((await restoreQuotation(request("POST"), params(saved.id))).status).toBe(200);
    for (const event of await logs()) {
      expect(Buffer.byteLength(JSON.stringify(event.details))).toBeLessThanOrEqual(16384);
      expect(event.details).toMatchObject({ before: { itemCount: 6 }, after: { itemCount: 6 } });
    }
  });

  it.each(["items", "calculationSnapshot", "totalAmount", "roof", "roofTakeoffs", "fixedRuns", "contingencies", "roofLength", "roofWidth", "pitchDegrees", "gutterRun", "roofLengthMode", "manualAddOns"])("preserves issued calculation immutability for %s", async (field) => {
    const saved = await quotation();
    expect((await editQuotation(request("PUT", { clientName: "Forbidden", [field]: [] }), params(saved.id))).status).toBe(400);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(saved);
    expect(await logs()).toHaveLength(0);
  });

  it("retains cleared archive information in restore details and preserves status/calculations", async () => {
    const saved = await quotation("Rejected");
    expect((await archiveQuotation(request("POST", { reason: "  Finished review  " }), params(saved.id))).status).toBe(200);
    const archived = await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude });
    expect((await editQuotation(request("PUT", { status: "Pending" }), params(saved.id))).status).toBe(409);
    expect((await archiveQuotation(request("POST"), params(saved.id))).status).toBe(409);
    expect((await restoreQuotation(request("POST", { expectedUpdatedAt: archived.updatedAt.toISOString() }), params(saved.id))).status).toBe(200);
    const restored = await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude });
    expect(restored).toMatchObject({ archivedAt: null, archivedByUserId: null, archiveReason: null, status: saved.status, calculationSnapshot: saved.calculationSnapshot });
    const events = await logs();
    expect(events.map((event) => event.action)).toEqual(["QUOTATION_ARCHIVED", "QUOTATION_RESTORED"]);
    expect(events[1].details).toMatchObject({ before: { archive: { archivedAt: archived.archivedAt!.toISOString(), archivedByUserId: actorId,
      archivedByName: "Quotation ADMIN", reason: "Finished review" } }, after: { archive: null, status: "Rejected" } });
    expect((await restoreQuotation(request("POST"), params(saved.id))).status).toBe(409);
    expect(await logs()).toHaveLength(2);
  });

  it("continues to allow archiving and restoring a converted quotation without changing its terminal status", async () => {
    const saved = await quotation("Converted to Sale");
    expect((await archiveQuotation(request("POST"), params(saved.id))).status).toBe(200);
    expect((await restoreQuotation(request("POST"), params(saved.id))).status).toBe(200);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).status).toBe("Converted to Sale");
    expect(await logs()).toHaveLength(2);
  });

  it.each(["CREATE_DRAFT", "EDIT_DRAFT", "DELETE_DRAFT", "ISSUE_DRAFT", "DIRECT_ISSUE", "EDIT_QUOTE", "MANUAL_ITEMS", "ARCHIVE", "RESTORE"])("rolls back %s completely when SQL rejects its success audit", async (operation) => {
    const savedDraft = await draft();
    const status = operation === "REVOKE" ? "Approved" : operation === "REOPEN" ? "Rejected" : "Pending";
    const savedQuote = await quotation(status, operation !== "MANUAL_ITEMS");
    if (operation === "RESTORE") await archiveQuotation(request("POST", { reason: "Retain on failure" }), params(savedQuote.id));
    const beforeQuote = await prisma.quotation.findUniqueOrThrow({ where: { id: savedQuote.id }, include: quotationDetailInclude });
    const beforeCount = await prisma.quotation.count();
    const beforeDraftCount = await prisma.quotationDraft.count();
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
    await rejectAudit();
    let response: Response;
    if (operation === "CREATE_DRAFT") response = await createDraft(request("POST", savedDraft.savedPayload));
    else if (operation === "EDIT_DRAFT") response = await editDraft(request("PUT", { ...savedDraft.savedPayload, clientName: "Rejected save" }), params(savedDraft.id));
    else if (operation === "DELETE_DRAFT") response = await deleteDraft(request("DELETE"), params(savedDraft.id));
    else if (operation === "ISSUE_DRAFT") response = await issueDraft(request("POST"), params(savedDraft.id));
    else if (operation === "DIRECT_ISSUE") response = await directIssue(request("POST", createInput(savedDraft.savedPayload.roofTakeoffs[0].materialId)));
    else if (operation === "ARCHIVE") response = await archiveQuotation(request("POST"), params(savedQuote.id));
    else if (operation === "RESTORE") response = await restoreQuotation(request("POST"), params(savedQuote.id));
    else response = await editQuotation(request("PUT", operation === "MANUAL_ITEMS" ? { items: [{ materialId: savedQuote.items[0].materialId, quantity: 8, selectedColor: "Red" }] } :
      operation === "EDIT_QUOTE" ? { clientName: "Rejected edit" } : { status: operation === "APPROVE" ? "Approved" : operation === "REJECT" ? "Rejected" : "Pending" }), params(savedQuote.id));
    expect(response.status).toBe(500);
    expect(await prisma.quotation.count()).toBe(beforeCount);
    expect(await prisma.quotationDraft.count()).toBe(beforeDraftCount);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: savedQuote.id }, include: quotationDetailInclude })).toEqual(beforeQuote);
    expect(await prisma.quotationDraft.findUniqueOrThrow({ where: { id: savedDraft.id } })).toEqual({ id: savedDraft.id, clientName: savedDraft.clientName,
      payload: savedDraft.payload, createdByUserId: savedDraft.createdByUserId, updatedByUserId: savedDraft.updatedByUserId,
      createdAt: savedDraft.createdAt, updatedAt: savedDraft.updatedAt, revisionOfId: null, revisionNote: null });
    expect(await logs()).toHaveLength(0);
  });

  it("rejects status-only decisions before any metadata edit or audit", async () => {
    const saved = await quotation();
    await rejectAudit("QUOTATION_REJECTED");
    expect((await editQuotation(request("PUT", { clientName: "No commit", status: "Rejected" }), params(saved.id))).status).toBe(400);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id }, include: quotationDetailInclude })).toEqual(saved);
    expect(await logs()).toHaveLength(0);
  });

  it("retains a draft and produces no issue event when its material becomes unavailable", async () => {
    const saved = await draft();
    await prisma.material.update({ where: { id: saved.savedPayload.roofTakeoffs[0].materialId }, data: { availability: "UNAVAILABLE" } });
    expect((await issueDraft(request("POST"), params(saved.id))).status).toBe(400);
    expect(await prisma.quotationDraft.findUnique({ where: { id: saved.id } })).not.toBeNull();
    expect(await logs()).toHaveLength(0);
  });

  it.each(["edit", "delete", "issue"])("rejects a stale shared-draft %s after another save", async (operation) => {
    const saved = await draft();
    expect((await editDraft(request("PUT", { ...saved.savedPayload, clientName: "Newer draft" }), params(saved.id))).status).toBe(200);
    const stale = { expectedUpdatedAt: saved.updatedAt.toISOString() };
    const response = operation === "edit" ? await editDraft(request("PUT", { ...stale, payload: saved.savedPayload }), params(saved.id)) :
      operation === "delete" ? await deleteDraft(request("DELETE", stale), params(saved.id)) : await issueDraft(request("POST", stale), params(saved.id));
    expect(response.status).toBe(409);
    expect((await prisma.quotationDraft.findUniqueOrThrow({ where: { id: saved.id } })).clientName).toBe("Newer draft");
    expect((await logs()).map((event) => event.action)).toEqual(["QUOTATION_DRAFT_UPDATED"]);
  });

  it.each(["edit", "archive", "restore"])("rejects a stale quotation %s after another mutation", async (operation) => {
    const saved = await quotation();
    if (operation === "restore") await archiveQuotation(request("POST"), params(saved.id));
    else await editQuotation(request("PUT", { clientName: "Newer client" }), params(saved.id));
    const stale = { expectedUpdatedAt: saved.updatedAt.toISOString() };
    const response = operation === "edit" ? await editQuotation(request("PUT", { ...stale, status: "Approved" }), params(saved.id)) :
      operation === "archive" ? await archiveQuotation(request("POST", stale), params(saved.id)) : await restoreQuotation(request("POST", stale), params(saved.id));
    expect(response.status).toBe(409);
    expect(await logs()).toHaveLength(1);
  });

  it("lets only one concurrent draft issue succeed", async () => {
    const saved = await draft();
    const responses = await Promise.all([issueDraft(request("POST"), params(saved.id)), issueDraft(request("POST"), params(saved.id))]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect((await logs()).map((event) => event.action)).toEqual(["QUOTATION_ISSUED"]);
  });

  it("prevents two concurrent draft edits with the same version from both committing", async () => {
    const saved = await draft();
    const responses = await Promise.all(["First", "Second"].map((clientName) => editDraft(request("PUT", {
      payload: { ...saved.savedPayload, clientName }, expectedUpdatedAt: saved.updatedAt.toISOString(),
    }), params(saved.id))));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await logs()).toHaveLength(1);
  });

  it("serializes draft issue versus discard into one truthful terminal event", async () => {
    const saved = await draft();
    const responses = await Promise.all([issueDraft(request("POST"), params(saved.id)), deleteDraft(request("DELETE"), params(saved.id))]);
    expect(responses.filter((response) => response.ok)).toHaveLength(1);
    expect([404, 409]).toContain(responses.find((response) => !response.ok)!.status);
    const events = await logs();
    expect(events).toHaveLength(1);
    expect(["QUOTATION_ISSUED", "QUOTATION_DRAFT_DELETED"]).toContain(events[0].action);
  });

  it.each(["issue", "discard"])("guards concurrent shared-draft edits versus %s with the submitted version", async (terminal) => {
    const saved = await draft();
    const body = { expectedUpdatedAt: saved.updatedAt.toISOString() };
    const responses = await Promise.all([
      editDraft(request("PUT", { ...body, payload: { ...saved.savedPayload, clientName: "Edited concurrently" } }), params(saved.id)),
      terminal === "issue" ? issueDraft(request("POST", body), params(saved.id)) : deleteDraft(request("DELETE", body), params(saved.id)),
    ]);
    expect(responses.filter((response) => response.ok)).toHaveLength(1);
    expect([404, 409]).toContain(responses.find((response) => !response.ok)!.status);
    expect(await logs()).toHaveLength(1);
  });

  it("guards a concurrent status decision versus archive with the same submitted version", async () => {
    const saved = await quotation();
    const body = { expectedUpdatedAt: saved.updatedAt.toISOString() };
    const responses = await Promise.all([customerEvent(request("POST", { ...body, type: "PRESENTED", method: "IN_PERSON", happenedAt: new Date().toISOString(), requestId: randomUUID() }), params(saved.id)), archiveQuotation(request("POST", body), params(saved.id))]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await logs()).toHaveLength(1);
  });

  it("prevents concurrent conflicting status decisions from producing two successes", async () => {
    const saved = await quotation();
    const responses = await Promise.all(["PRESENTED", "DECLINED"].map((type) => customerEvent(request("POST", { type, method: "IN_PERSON", reason: "Customer decision", expectedUpdatedAt: saved.updatedAt.toISOString(), happenedAt: new Date().toISOString(), requestId: randomUUID() }), params(saved.id))));
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const events = await logs();
    expect(events).toHaveLength(1);
    expect(events[0].action).toBe("QUOTATION_CUSTOMER_EVENT");
  });

  it("allows only one concurrent archive and one concurrent restore event", async () => {
    const saved = await quotation();
    const archives = await Promise.all([archiveQuotation(request("POST"), params(saved.id)), archiveQuotation(request("POST"), params(saved.id))]);
    expect(archives.map((response) => response.status).sort()).toEqual([200, 409]);
    const restores = await Promise.all([restoreQuotation(request("POST"), params(saved.id)), restoreQuotation(request("POST"), params(saved.id))]);
    expect(restores.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await logs()).map((event) => event.action)).toEqual(["QUOTATION_ARCHIVED", "QUOTATION_RESTORED"]);
  });

  it("reloads committed state after waiting for a competing conversion and rejects a stale metadata edit", async () => {
    const saved = await quotation("Approved");
    const connection = await pool.connect();
    let pending: Promise<Response> | undefined;
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Quotation" SET status = $1, "updatedAt" = "updatedAt" + interval \'1 millisecond\' WHERE id = $2', ["Converted to Sale", saved.id]);
      pending = editQuotation(request("PUT", { clientName: "Cannot edit a sale" }), params(saved.id));
      await waitForLock('Quotation');
      await connection.query("COMMIT");
      expect((await pending).status).toBe(409);
    } finally { await connection.query("ROLLBACK"); connection.release(); await pending; }
    expect(await logs()).toHaveLength(0);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).clientName).toBe(saved.clientName);
  });

  it("holds the actor name/role stable until the mutation and event have committed", async () => {
    const saved = await quotation();
    const resource = await pool.connect();
    const profile = await pool.connect();
    let edit: Promise<Response> | undefined;
    let rename: Promise<pg.QueryResult> | undefined;
    try {
      await resource.query("BEGIN");
      await resource.query('SELECT id FROM public."Quotation" WHERE id = $1 FOR UPDATE', [saved.id]);
      edit = editQuotation(request("PUT", { clientName: "Updated under lock" }), params(saved.id));
      await waitForLock('Quotation');
      rename = profile.query('UPDATE public."UserProfile" SET "displayName" = \'After commit\' WHERE "userId" = $1', [actorId]);
      await waitForLock('UserProfile');
      await resource.query("COMMIT");
      expect((await edit).status).toBe(200);
      await rename;
    } finally { await resource.query("ROLLBACK"); resource.release(); profile.release(); await edit; await rename; }
    expect((await logs())[0].actorName).toBe("Quotation ADMIN");
  });

  it("rechecks deactivated authorization under the profile lock and retains denial through audit outage", async () => {
    const saved = await quotation();
    const oldProfile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
    authorize.mockResolvedValue({ ...oldProfile, id: actorId, email: "quotation@example.invalid" });
    await prisma.userProfile.update({ where: { userId: actorId }, data: { isActive: false } });
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
    expect((await editQuotation(request("PUT", { status: "Approved" }), params(saved.id))).status).toBe(403);
    expect(await logs()).toHaveLength(0);
    expect(await allNewLogs()).toEqual([expect.objectContaining({ action: "SECURITY_ACTION_DENIED", outcome: "BLOCKED",
      details: expect.objectContaining({ requestedAction: "MANAGE_QUOTATION", reasonCode: "ACCOUNT_DISABLED" }) })]);
    auditWrite.mockRejectedValue(new Error("private-provider-error"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await archiveQuotation(request("POST"), params(saved.id))).status).toBe(403);
      expect(spy.mock.calls.flat().join(" ")).not.toContain("private-provider-error");
    } finally { spy.mockRestore(); }
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).archivedAt).toBeNull();
  });

  it("keeps browsing, calculation, invalid inputs, and cross-origin requests free of success events", async () => {
    const saved = await quotation();
    const savedDraft = await draft();
    expect((await listQuotations(request("GET"))).status).toBe(200);
    expect((await listDrafts(new Request("http://local/api/quotation-drafts"))).status).toBe(200);
    expect((await getQuotation(request("GET"), params(saved.id))).status).toBe(200);
    expect((await getDraft(request("GET"), params(savedDraft.id))).status).toBe(200);
    const wrongOrigin = new Request("http://local/api/quotations", { method: "POST", headers: { Origin: "http://other", "Content-Type": "application/json" }, body: "{}" });
    expect((await directIssue(wrongOrigin)).status).toBe(403);
    for (const action of [archiveQuotation, restoreQuotation, issueDraft]) {
      const malformed = new Request("http://local/api/quotations", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: "{" });
      expect((await action(malformed, params(saved.id))).status).toBe(400);
    }
    expect((await editQuotation(request("PUT", { status: "Approved", reason: "Not allowed" }), params(saved.id))).status).toBe(400);
    expect((await editQuotation(request("PUT", { clientName: "x".repeat(201) }), params(saved.id))).status).toBe(400);
    expect((await editQuotation(request("PUT", { expectedUpdatedAt: "not-a-date" }), params(saved.id))).status).toBe(400);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it("does not leak raw thrown errors when a business audit fails", async () => {
    const saved = await quotation();
    auditWrite.mockRejectedValue(new Error("private-db-token-body"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await editQuotation(request("PUT", { clientName: "New name" }), params(saved.id));
      expect(response.status).toBe(500);
      expect(JSON.stringify(await response.json()) + spy.mock.calls.flat().join(" ")).not.toContain("private-db-token-body");
    } finally { spy.mockRestore(); }
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: saved.id } })).status).toBe("Pending");
  });

  it.each(["CREATE_DRAFT", "EDIT_DRAFT", "DELETE_DRAFT", "ISSUE_DRAFT", "DIRECT_ISSUE", "EDIT_QUOTE", "ARCHIVE", "RESTORE"])("audits denied %s authentication without business writes", async (operation) => {
    authorize.mockResolvedValue(NextResponse.json({ error: "Authentication required." }, { status: 401 }));
    let response: Response;
    if (operation === "CREATE_DRAFT") response = await createDraft(request("POST", {}));
    else if (operation === "EDIT_DRAFT") response = await editDraft(request("PUT", {}), params("missing"));
    else if (operation === "DELETE_DRAFT") response = await deleteDraft(request("DELETE"), params("missing"));
    else if (operation === "ISSUE_DRAFT") response = await issueDraft(request("POST"), params("missing"));
    else if (operation === "DIRECT_ISSUE") response = await directIssue(request("POST", {}));
    else if (operation === "EDIT_QUOTE") response = await editQuotation(request("PUT", {}), params("missing"));
    else if (operation === "ARCHIVE") response = await archiveQuotation(request("POST"), params("missing"));
    else response = await restoreQuotation(request("POST"), params("missing"));
    expect(response.status).toBe(401);
    expect(await logs()).toHaveLength(0);
    expect(await allNewLogs()).toEqual([expect.objectContaining({ action: "SECURITY_ACTION_DENIED", actorType: "UNAUTHENTICATED",
      details: expect.objectContaining({ requestedAction: "MANAGE_QUOTATION", reasonCode: "UNAUTHENTICATED" }) })]);
  });

  it("makes all quotation business actions visible to Admins, including Owner decisions and discarded drafts", async () => {
    actorId = ids.OWNER;
    const saved = await draft();
    const created = await createDraft(request("POST", saved.savedPayload));
    const body = await created.json();
    await editDraft(request("PUT", { ...saved.savedPayload, clientName: "Edited draft" }), params(body.id));
    await deleteDraft(request("DELETE"), params(body.id));
    const issued = await issueDraft(request("POST"), params(saved.id));
    const quote = await issued.json();
    await editQuotation(request("PUT", { clientName: "Renamed client" }), params(quote.id));
    for (const type of ["ACCEPTED", "WITHDRAWN", "DECLINED", "REOPENED"]) {
      const current = await prisma.quotation.findUniqueOrThrow({where:{id:quote.id}});
      expect((await customerEvent(request("POST", { type, method: "SIGNED", signedCopyFormat: "PAPER", reason: "Customer decision", confirmed: true, presentationMethod: "IN_PERSON", happenedAt: new Date().toISOString(), requestId: randomUUID(), expectedUpdatedAt: current.updatedAt.toISOString() }), params(quote.id))).status).toBe(200);
    }
    await archiveQuotation(request("POST"), params(quote.id));
    await restoreQuotation(request("POST"), params(quote.id));
    const events = await logs();
    expect(new Set(events.map((event) => event.action)).size).toBe(8);
    const query = parseAuditLogQuery(new URLSearchParams({ category: "BUSINESS", pageSize: "50" }));
    const list = await listAuditLogs(prisma, ids.ADMIN, query);
    for (const event of events) {
      expect(list.filterOptions.actions.map((option) => option.value)).toContain(event.action);
      expect((await getAuditLog(prisma, ids.ADMIN, event.id))?.event.action).toBe(event.action);
    }
  });

  it("rejects secrets, mismatched targets, untrimmed reasons, and invented status transitions in TypeScript and SQL", async () => {
    const saved = await quotation();
    const actor = auditActorFromProfile(await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } }));
    const before = quotationSnapshot(saved);
    const event: AuditEvent<"QUOTATION_REJECTED"> = { ...quotationAuditContext(actor, before), action: "QUOTATION_REJECTED",
      details: { before, after: { ...before, status: "Rejected" }, reason: "Review" } };
    const invalid = [
      { ...event, details: { ...event.details, token: "excluded-secret" } },
      { ...event, details: { ...event.details, after: { ...event.details.after, rawBody: "excluded-secret" } } },
      { ...event, target: { ...event.target, id: null } },
      { ...event, target: { ...event.target, id: "wrong-record" } },
      { ...event, details: { ...event.details, reason: "\u00a0Untrimmed\u00a0" } },
      { ...event, details: { ...event.details, before: { ...before, status: "Approved" } } },
    ];
    for (const unsafe of invalid) {
      expect(() => validateAuditEvent(unsafe)).toThrow("Invalid audit event payload");
      await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(unsafe)}::jsonb)`).rejects.toThrow("Invalid audit event payload");
    }
    expect(await logs()).toHaveLength(0);
  });
});
