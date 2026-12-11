import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { PrismaClient, Prisma } from "@/lib/generated/prisma/client";
import { validateAuditEvent, type AuditEvent } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import { auditSqlContract } from "@/lib/audit/sql-contract";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { readAuditEvent } from "@/lib/audit/read";
import { saleSnapshot } from "./audit";
import { saleDetailInclude } from "./serialize";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { estimatorMaterial } from "@/lib/estimator/test-fixtures";
import { quotationToCartItems, saleDetailToCompletedSale } from "@/lib/pos/cart";
import { pendingPosStorageKey, readPendingPosRequest } from "@/lib/pos/pending-request";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SaleReceiptPaper } from "@/components/pos/sale-receipt-dialog";
import { directSaleReceiptFixtures } from "./receipt.test-fixtures";
import { buildSalesTransactionsCsv } from "./export-csv";
import { POST as issueQuotation } from "../../app/api/quotations/route";
import { GET as getSale } from "../../app/api/sales/[id]/route";
import type { Quotation } from "@/lib/quotation-types";
import type { SaleDetail } from "./types";
import { createEstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import { makeSpandrelDraft, makeDeckingDraft } from "@/app/(app)/estimator/estimator-form";
import { buildQuotationDocumentItems } from "@/lib/quotations/document";
import { POST as createDraft } from "../../app/api/quotation-drafts/route";
import { GET as getDraft } from "../../app/api/quotation-drafts/[id]/route";
import { POST as issueDraft } from "../../app/api/quotation-drafts/[id]/issue/route";

const { authorize, loginState, auditWrite, invoiceNumber } = vi.hoisted(() => ({ authorize: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn(), invoiceNumber: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
// Invoice uniqueness is independent of the audited transaction. Give fixtures
// unique references across repeated runs without probabilistic salt collisions.
vi.mock("@/lib/sales/checkout", async (original) => ({ ...await original<typeof import("./checkout")>(),
  generateInvoiceNumber: (now: Date) => invoiceNumber(now) }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.SALES_AUDIT_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(/^\/roofing_sales_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Sales tests require an isolated loopback sales or CI database.");
  }
  const max = process.env.SALES_TEST_SINGLE_CONNECTION === "true" ? 1 : 8;
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max })) }) };
});

import { prisma } from "@/lib/prisma";
import { POST as checkout, GET as history } from "../../app/api/sales/route";
import { POST as recordPayment } from "../../app/api/sales/[id]/payments/route";
import { GET as outstandingSales } from "../../app/api/sales/outstanding/route";
import { POST as voidSale } from "../../app/api/sales/[id]/void/route";
import { POST as recordCustomerEvent } from "../../app/api/quotations/[id]/customer-events/route";
import { PUT as editQuotation } from "../../app/api/quotations/[id]/route";
import { POST as archiveQuotation } from "../../app/api/quotations/[id]/archive/route";
import { POST as adjustStock } from "../../app/api/materials/[id]/stock-adjustments/route";
import { getAuditLog, listAuditLogs } from "@/lib/audit/service";
import { processSaleCheckout, uniqueConstraintIncludes } from "./process-checkout";
import { toPaymentReceiptFromCompletedSale } from "@/lib/pos/cart";
import { processSalePayment } from "./process-payment";
import { processSaleVoid } from "./process-void";

const { writeAuditEvent: actualWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
const ids = { OWNER: "a0000000-0000-4000-8000-000000000001", ADMIN: "a0000000-0000-4000-8000-000000000002",
  EMPLOYEE: "a0000000-0000-4000-8000-000000000003" };
let actorId: string = ids.ADMIN;
let previousLogIds: string[] = [];
let pool: pg.Pool;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const materialUnits = new Map<string, string>();
const quotationVersions = new Map<string, string>();
function reviewedBody(body: unknown): unknown {
  if (!body || typeof body !== "object") return body;
  const input = body as Record<string, unknown>;
  if (!Array.isArray(input.items)) return body;
  return { ...input, items: input.items.map((item) => ({ ...item, expectedUnitType: item.expectedUnitType ?? materialUnits.get(item.materialId) })) };
}
const request = (body?: unknown, method = "POST") => new Request("http://local/api/sales", {
  method, headers: { Origin: "http://local", "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(reviewedBody(body)) }),
});
async function baseline() { previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id); }
const logs = () => prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds }, group: "SALES" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const newLogs = () => prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds } } });
async function material(data: Partial<Prisma.MaterialCreateInput> = {}) {
  const result = await prisma.material.create({ data: { name: "Original hardware", sku: `SALE-${randomUUID()}`, category: "HARDWARE", unitType: "PIECE",
    pricePerMeter: 100, fulfillmentMode: "STOCKED", canSellDirectly: true, stockQuantity: 20, ...data } });
  materialUnits.set(result.id, result.unitType);
  return result;
}
const direct = (materialId: string, quantity = 2, extras: Record<string, unknown> = {}) => ({
  customerName: "Original customer", customerPhone: "09171234567", paymentMethod: "CASH", amountPaid: 1000, items: [{ materialId, quantity, expectedUnitType: materialUnits.get(materialId) }], ...extras,
});
async function quotation(materialIds?: string[], data: Partial<Prisma.QuotationCreateInput> = {}) {
  const materials = materialIds ?? [(await material()).id];
  let result = await prisma.quotation.create({ data: { clientName: "Quotation customer", status: "Approved", totalAmount: materials.length * 200,
    calculationSnapshot: { version: 1, marker: "Immutable calculation" }, items: { create: materials.map((materialId) => ({
      materialId, quantity: 2, subtotal: 200, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE" })) }, ...data }, include: { items: true } });
  if (result.status === "Approved") {
    const stamp = new Date();
    const event = await prisma.quotationCustomerEvent.create({data:{ quotationId: result.id, quotationVersion: result.updatedAt, type: "ACCEPTED", happenedAt: stamp, recordedAt: stamp, recordedByUserId: ids.ADMIN, staffName: "Sales fixture", staffRole: "ADMIN", customerName: result.clientName, method: "WRITTEN", reference: "Synthetic accepted sale fixture", requestId: randomUUID(), requestDigest: "a".repeat(64) }});
    result = await prisma.quotation.update({ where: { id: result.id }, data: { effectiveAcceptanceId: event.id, customerPresentedAt: stamp }, include: {items:true} });
  }
  quotationVersions.set(result.id, result.updatedAt.toISOString());
  return result;
}
const quotationBody = (quotationId: string, extras: Record<string, unknown> = {}) => ({ quotationId, expectedUpdatedAt: quotationVersions.get(quotationId), customerPhone: "09123456789", paymentMethod: "CASH", amountPaid: 50, ...extras });
async function saleFixture(quoted = true) {
  const item = await material();
  const quote = quoted ? await quotation([item.id]) : null;
  const response = await checkout(request(quote ? quotationBody(quote.id) : direct(item.id)));
  expect(response.status).toBe(201);
  const sale = await prisma.sale.findUniqueOrThrow({ where: { id: (await response.json()).id }, include: saleDetailInclude });
  await baseline();
  return { sale, item, quote };
}
async function rejectAudit(action = "ALL") {
  auditWrite.mockImplementation(async (tx, event) => {
    await tx.$queryRaw`SELECT set_config('roofing.sales_test_reject', ${action}, true)`;
    return actualWrite(tx, event);
  });
}
async function waitForLock(pattern: string) {
  await vi.waitFor(async () => {
    const result = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()
      AND pid <> pg_backend_pid() AND wait_event_type = 'Lock' AND query LIKE $1`, [pattern]);
    expect(result.rows[0].n).toBeGreaterThan(0);
  }, { timeout: 2500, interval: 20 });
}
function holdAtAudit(action: string) {
  let release = () => {};
  let entered = () => {};
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { entered = resolve; });
  auditWrite.mockImplementation(async (tx, event: AuditEvent) => {
    if (event.action === action) { entered(); await hold; }
    return actualWrite(tx, event);
  });
  return { release, ready };
}

describe.runIf(Boolean(process.env.SALES_AUDIT_TEST_DATABASE_URL))("sale auditing on isolated PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.SALES_AUDIT_TEST_DATABASE_URL, max: 8 });
    // CI retains preceding suites' accounts/history; release only their synthetic
    // Owner role before installing this suite's Owner fixture.
    await prisma.userProfile.updateMany({ where: { role: "OWNER", userId: { not: ids.OWNER } }, data: { role: "EMPLOYEE" } });
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION public.roofing_sales_test_reject() RETURNS trigger
      LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
        IF current_setting('roofing.sales_test_reject', true) IN ('ALL', NEW.action) THEN
          RAISE EXCEPTION 'Simulated sale audit failure.';
        END IF; RETURN NEW;
      END; $$`);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'roofing_sales_test_reject') THEN
      CREATE TRIGGER roofing_sales_test_reject BEFORE INSERT ON public."AccountChangeLog"
      FOR EACH ROW EXECUTE FUNCTION public.roofing_sales_test_reject(); END IF; END $$`);
    await prisma.$executeRawUnsafe("REVOKE ALL ON FUNCTION public.roofing_sales_test_reject() FROM PUBLIC");
  });
  beforeEach(async () => {
    vi.resetAllMocks();
    invoiceNumber.mockImplementation(() => `INV-TEST-${randomUUID()}`);
    actorId = ids.ADMIN;
    for (const [role, userId] of Object.entries(ids)) {
      const data = { role: role as "OWNER" | "ADMIN" | "EMPLOYEE", displayName: `Sales ${role}`, isActive: true, authSyncPending: false };
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    }
    authorize.mockImplementation(async () => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      return profile.isActive && !profile.authSyncPending ? { ...profile, id: actorId, email: "sales@example.invalid" }
        : NextResponse.json({ error: "Forbidden" }, { status: 403 });
    });
    loginState.mockResolvedValue({ status: "anonymous" });
    auditWrite.mockImplementation(actualWrite);
    await baseline();
  });
  afterAll(async () => { await prisma?.$disconnect(); await pool?.end(); });

  it("keeps installed SQL and TypeScript contracts identical", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_audit_contract() AS contract`;
    expect(row.contract).toEqual(auditSqlContract());
  });

  const panelCut = (panelCount: number, panelLengthM: number) => ({ panelCount, panelLengthM });
  const panelBody = (materialId: string, panelCuts = [panelCut(515, 0.6)], extras: Record<string, unknown> = {}) =>
    direct(materialId, 1, { paymentMethod: "GCASH", amountPaid: undefined,
      items: [{ materialId, panelCuts, expectedUnitType: "METER" }], ...extras });

  it.each((["SPANDREL", "DECKING", "MIXED"] as const).flatMap((basket) =>
    (["FULL", "DEPOSIT"] as const).map((paymentOption) => ({ basket, paymentOption }))))
    ("preserves a $basket / $paymentOption direct order through response loss, collection, replay and void", async ({ basket, paymentOption }) => {
      const panel = basket !== "DECKING" ? await material({ name: "Plain spandrel", category: "SPANDREL",
        unitType: "METER", pricePerMeter: 80, stockQuantity: 1000, allowedColors: ["White"] }) : null;
      const deck = basket !== "SPANDREL" ? await material({ name: "Webdeck", category: "STEEL_DECKING",
        unitType: "METER", pricePerMeter: 550, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 7 }) : null;
      const moulding = basket === "MIXED" ? await material({ name: "Manual moulding", category: "SPANDREL",
        unitType: "PIECE", pricePerMeter: 100, stockQuantity: 100 }) : null;
      const products = [panel, deck, moulding].filter((product) => product !== null);
      const productIds = products.map((product) => product.id);
      const total = (panel ? 24720 : 0) + (deck ? 44000 : 0) + (moulding ? 6500 : 0) + 100;
      const deposit = paymentOption === "DEPOSIT";
      const key = randomUUID();
      const body = { customerName: "Direct panel customer", customerPhone: "09171234567", paymentOption,
        paymentMethod: deposit ? "GCASH" : "CASH", amountPaid: deposit ? total * 0.25 : total + 50,
        fulfillment: "DELIVERY", deliveryFee: 100, idempotencyKey: key, items: [
          ...(panel ? [{ materialId: panel.id, selectedColor: "White", panelCuts: [panelCut(515, 0.6)] }] : []),
          ...(deck ? [{ materialId: deck.id, panelCuts: [panelCut(10, 6), panelCut(5, 4)] }] : []),
          ...(moulding ? [{ materialId: moulding.id, quantity: 65 }] : []),
        ] };
      const quotationCount = await prisma.quotation.count();
      const draftCount = await prisma.quotationDraft.count();
      const submittedBody = JSON.stringify(reviewedBody(body));
      const storageKey = pendingPosStorageKey(actorId, "direct-checkout");
      // Simulate a committed response lost before the browser can clear storage.
      // The new client restores the version-1 request, including its original key.
      const savedStorage = JSON.stringify({ idempotencyKey: key, body: submittedBody,
        summary: { customerName: body.customerName, paymentMethod: body.paymentMethod, amount: total } });
      const submit = (savedBody: string) => checkout(new Request("http://local/api/sales", { method: "POST",
        headers: { Origin: "http://local", "Content-Type": "application/json" }, body: savedBody }));
      const first = await submit(submittedBody);
      expect(first.status).toBe(201);
      const issued = await first.json() as SaleDetail;
      expect(issued).toMatchObject({ quotationId: null, totalAmount: total, deliveryFee: 100,
        amountPaid: deposit ? total * 0.25 : total, remainingBalance: deposit ? total * 0.75 : 0,
        changeDue: deposit ? 0 : 50, paymentDueAt: deposit ? expect.any(String) : null });
      expect(issued.items).toHaveLength(products.length);
      if (panel) expect(issued.items.find((item) => item.materialId === panel.id)).toMatchObject({ quantity: 309,
        selectedColor: "White", subtotal: 24720, commercialSourceSnapshot: null,
        panelRequirementSnapshot: { kind: "SPANDREL", totalPanelCount: 515, totalLinearMeters: 309 } });
      if (deck) expect(issued.items.find((item) => item.materialId === deck.id)).toMatchObject({ quantity: 80,
        subtotal: 44000, fulfillmentModeSnapshot: "MADE_TO_ORDER", commercialSourceSnapshot: null,
        panelRequirementSnapshot: { kind: "DECKING", totalPanelCount: 15, batches: [
          { panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }] } });
      if (moulding) expect(issued.items.find((item) => item.materialId === moulding.id)).toMatchObject({ quantity: 65,
        subtotal: 6500, panelRequirementSnapshot: null, commercialSourceSnapshot: null });
      const stocks = () => prisma.material.findMany({ where: { id: { in: productIds } }, orderBy: { id: "asc" } });
      const stockAfterCheckout = new Map((await stocks()).map((product) => [product.id, product.stockQuantity]));
      if (panel) expect(stockAfterCheckout.get(panel.id)).toBe(691);
      if (deck) expect(stockAfterCheckout.get(deck.id)).toBe(7);
      if (moulding) expect(stockAfterCheckout.get(moulding.id)).toBe(35);
      const checkoutEvent = (await logs())[0];
      expect(checkoutEvent.details).toMatchObject({ quotation: null, stockEffects: expect.arrayContaining(products
        .filter((product) => product.fulfillmentMode === "STOCKED")
        .map((product) => expect.objectContaining({ materialId: product.id,
          quantity: product.id === panel?.id ? 309 : 65, unitType: product.unitType }))) });
      expect((checkoutEvent.details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects).toHaveLength(panel ? (moulding ? 2 : 1) : 0);
      const issuedSnapshot = saleSnapshot(await prisma.sale.findUniqueOrThrow({ where: { id: issued.id }, include: saleDetailInclude }));
      expect(checkoutEvent.details).toMatchObject({ sale: { itemsDigest: issuedSnapshot.itemsDigest } });
      // Replay must resolve the committed invoice before today's catalog checks.
      for (const product of products) await prisma.material.update({ where: { id: product.id }, data: {
        name: "Changed catalog", category: "HARDWARE", pricePerMeter: 999,
        allowedColors: [], canSellDirectly: false, availability: "UNAVAILABLE",
        fulfillmentMode: product.fulfillmentMode === "STOCKED" ? "MADE_TO_ORDER" : "STOCKED" } });
      const frozenCatalog = await stocks();
      const restored = readPendingPosRequest({ getItem: (requestedKey) => requestedKey === storageKey ? savedStorage : null }, storageKey)!;
      expect(restored.body).toBe(submittedBody);
      const recovered = await submit(restored.body);
      expect(recovered.status).toBe(201);
      expect(await recovered.json()).toEqual(issued);
      expect(await prisma.sale.count({ where: { checkoutKey: key } })).toBe(1);
      expect(await logs()).toHaveLength(1);
      const openInvoices = async () => (await (await outstandingSales(new Request(
        `http://local/api/sales/outstanding?q=${encodeURIComponent(issued.invoiceNumber)}`))).json()).items;
      expect(await openInvoices()).toEqual(deposit ? [expect.objectContaining({ id: issued.id,
        quotationId: null, remainingBalance: total * 0.75 })] : []);
      if (deposit) {
        const paymentBody = { paymentMethod: "CASH", amount: total * 0.75, idempotencyKey: randomUUID() };
        const collected = await recordPayment(request(paymentBody), params(issued.id));
        expect(collected.status).toBe(201);
        const paid = await collected.json();
        expect(paid.sale).toMatchObject({ amountPaid: total, remainingBalance: 0, items: issued.items,
          paymentDueAt: issued.paymentDueAt, paymentTermsSnapshot: issued.paymentTermsSnapshot });
        expect(paid.payment).toMatchObject({ sequence: 2, amountApplied: total * 0.75 });
        const paymentReplay = await recordPayment(request(paymentBody), params(issued.id));
        expect(paymentReplay.status).toBe(201);
        expect((await paymentReplay.json()).payment.id).toBe(paid.payment.id);
        const checkoutReplay = await submit(restored.body);
        expect(checkoutReplay.status).toBe(201);
        const completed = saleDetailToCompletedSale(await checkoutReplay.json());
        expect(completed.items).toEqual(saleDetailToCompletedSale(issued).items);
        expect(toPaymentReceiptFromCompletedSale(completed)).toMatchObject({ amountApplied: total * 0.25,
          cumulativePaid: total, remainingBalance: 0 });
      }
      expect(await openInvoices()).toEqual([]);
      expect(await stocks()).toEqual(frozenCatalog);
      const settled = await (await getSale(new Request("http://local"), params(issued.id))).json() as SaleDetail;
      expect(settled.items).toEqual(issued.items);
      expect(settled.payments).toHaveLength(deposit ? 2 : 1);
      const markup = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(settled), itemNames: {} }));
      expect(markup).toContain(panel ? "Spandrel panels" : "Decking panels");
      if (deck) { expect(markup).toContain("Length group 1"); expect(markup).toContain("Length group 2"); }
      if (moulding) expect(markup).toContain("Manual moulding");
      const voidedResponse = await voidSale(request({ reason: "Cancelled direct panel order" }), params(issued.id));
      expect(voidedResponse.status).toBe(200);
      const voided = await voidedResponse.json() as SaleDetail;
      expect(voided).toMatchObject({ status: "VOIDED", amountPaid: total, items: issued.items, payments: settled.payments });
      const restoredStocks = new Map((await stocks()).map((product) => [product.id, product.stockQuantity]));
      for (const product of products) expect(restoredStocks.get(product.id)).toBe(product.stockQuantity);
      const afterVoid = await stocks();
      expect((await voidSale(request({ reason: "Repeated void" }), params(issued.id))).status).toBe(409);
      const finalReplay = await submit(restored.body);
      expect(finalReplay.status).toBe(201);
      expect(await finalReplay.json()).toEqual(voided);
      expect(await stocks()).toEqual(afterVoid);
      const events = await logs();
      expect(events.map((event) => event.action)).toEqual(deposit
        ? ["SALE_CHECKED_OUT", "SALE_PAYMENT_RECORDED", "SALE_VOIDED"] : ["SALE_CHECKED_OUT", "SALE_VOIDED"]);
      expect(events.at(-1)?.details).toMatchObject({ before: { itemsDigest: issuedSnapshot.itemsDigest },
        after: { itemsDigest: issuedSnapshot.itemsDigest }, stockEffects: expect.arrayContaining(products
          .filter((product) => product.fulfillmentMode === "STOCKED")
          .map((product) => expect.objectContaining({ materialId: product.id,
            quantity: product.id === panel?.id ? 309 : 65, unitType: product.unitType }))) });
      expect((events.at(-1)?.details as AuditDetails<"SALE_VOIDED">).stockEffects).toHaveLength(panel ? (moulding ? 2 : 1) : 0);
      expect(await prisma.sale.count({ where: { checkoutKey: key } })).toBe(1);
      expect(await prisma.salePayment.count({ where: { saleId: issued.id } })).toBe(deposit ? 2 : 1);
      expect(await prisma.quotation.count()).toBe(quotationCount);
      expect(await prisma.quotationDraft.count()).toBe(draftCount);
    });

  it.each([
    { category: "SPANDREL", rate: 80, cuts: [panelCut(515, 0.6)], meters: 309, count: 515, total: 24720 },
    { category: "STEEL_DECKING", rate: 550, cuts: [panelCut(10, 6), panelCut(5, 4)], meters: 80, count: 15, total: 44000 },
  ])("records authoritative direct $category panels with installed audit evidence", async (fixture) => {
    const product = await material({ category: fixture.category, unitType: "METER", pricePerMeter: fixture.rate, stockQuantity: 1000 });
    const beforeQuotes = await prisma.quotation.count();
    const response = await checkout(request(panelBody(product.id, fixture.cuts, { totalAmount: 1, kind: "FORGED" })));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    expect(sale).toMatchObject({ quotationId: null, totalAmount: fixture.total, amountPaid: fixture.total });
    expect(sale.items).toHaveLength(1);
    expect(sale.items[0]).toMatchObject({ quantity: fixture.meters, subtotal: fixture.total, priceSold: fixture.rate,
      nameSnapshot: product.name, skuSnapshot: product.sku, unitTypeSnapshot: "METER", fulfillmentModeSnapshot: "STOCKED",
      commercialSourceSnapshot: null, roofSheetSnapshot: null,
      panelRequirementSnapshot: { kind: fixture.category === "SPANDREL" ? "SPANDREL" : "DECKING", totalPanelCount: fixture.count,
        totalLinearMeters: fixture.meters, batches: fixture.cuts.map((cut, index) => ({ ...cut,
          sourceTakeoffId: `direct-panel-${index + 1}`, sourceTakeoffLabel: `Length group ${index + 1}` })) } });
    const full = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    expect(full.items[0].panelRequirementSnapshot).toEqual(sale.items[0].panelRequirementSnapshot);
    const event = readAuditEvent((await logs())[0]);
    expect(event?.action).toBe("SALE_CHECKED_OUT");
    expect(event?.details).toMatchObject({ sale: { itemsDigest: saleSnapshot(full).itemsDigest, itemsPreview: [{
      panels: { totalPanelCount: fixture.count, totalLinearMeters: fixture.meters, batchCount: fixture.cuts.length } }] },
      quotation: null, stockEffects: [{ quantity: fixture.meters, unitType: "METER", newQuantity: 1000 - fixture.meters }] });
    expect(await prisma.quotation.count()).toBe(beforeQuotes);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(1000 - fixture.meters);
  });

  it("merges direct panel colors once and freezes final-line rounding at the server rate", async () => {
    const product = await material({ category: "SPANDREL", unitType: "METER", pricePerMeter: 80.25, stockQuantity: 10, allowedColors: ["White", "Blue"] });
    const cuts = [panelCut(1, 0.375)];
    const body = panelBody(product.id, cuts, { items: [" white ", "WHITE", "Blue"].map((selectedColor) => ({
      materialId: product.id, panelCuts: cuts, selectedColor, expectedUnitPrice: 80.25, kind: "DECKING", subtotal: 1,
      totalLinearMeters: 1, panelRequirementSnapshot: { kind: "DECKING" }, commercialSourceSnapshot: { source: "SPANDREL_TAKEOFF" } })) });
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    expect(sale.totalAmount).toBe(90.28);
    expect(sale.items).toHaveLength(2);
    expect(sale.items.find((item) => item.selectedColor === "White")).toMatchObject({ quantity: 0.75, subtotal: 60.19,
      commercialSourceSnapshot: null, panelRequirementSnapshot: { kind: "SPANDREL", totalPanelCount: 2,
        batches: [{ sourceTakeoffId: "direct-panel-1" }, { sourceTakeoffId: "direct-panel-2" }] } });
    expect(sale.items.find((item) => item.selectedColor === "Blue")).toMatchObject({ quantity: 0.375, subtotal: 30.09 });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(8.875);
  });

  it.each(["mixed", "long", "rounded"] as const)("retains the persisted direct %s order through history, detail and reprint after catalog edits", async (name) => {
    const fixture = directSaleReceiptFixtures()[name];
    const products = new Map<string, Awaited<ReturnType<typeof material>>>();
    for (const item of fixture.items) {
      if (products.has(item.materialId)) continue;
      products.set(item.materialId, await material({ name: item.nameSnapshot, category: item.panelRequirementSnapshot?.kind === "DECKING"
        ? "STEEL_DECKING" : item.roofSheetSnapshot ? "ROOFING" : "SPANDREL", unitType: item.unitTypeSnapshot,
        pricePerMeter: item.priceSold, fulfillmentMode: item.fulfillmentModeSnapshot as "STOCKED" | "MADE_TO_ORDER",
        stockQuantity: 10000, allowedColors: item.selectedColor ? ["White", "Blue"] : [] }));
    }
    const body = panelBody(products.values().next().value!.id, [], { customerName: fixture.customerName,
      customerPhone: fixture.customerPhone, fulfillment: fixture.fulfillment, deliveryFee: fixture.deliveryFee,
      paymentOption: fixture.remainingBalance ? "DEPOSIT" : "FULL", amountPaid: fixture.amountPaid, idempotencyKey: randomUUID(),
      items: fixture.items.map((item) => ({ materialId: products.get(item.materialId)!.id, selectedColor: item.selectedColor,
        ...(item.panelRequirementSnapshot ? { panelCuts: item.panelRequirementSnapshot.batches.map(({ panelCount, panelLengthM }) => ({ panelCount, panelLengthM })) }
          : item.roofSheetSnapshot ? { roofingCuts: [{ sheetCount: 2, length: 12, lengthUnit: "FOOT" }] } : { quantity: item.quantity }) })) });
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    const stored = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    const digest = saleSnapshot(stored).itemsDigest;
    expect((await logs())[0].details).toMatchObject({ sale: { itemsDigest: digest } });
    for (const item of stored.items) {
      if (!item.panelRequirementSnapshot) continue;
      const panels = fixture.items.find((line) => products.get(line.materialId)!.id === item.materialId && line.selectedColor === item.selectedColor)!.panelRequirementSnapshot!;
      for (let index = 0; index < panels.batches.length; index++) {
        const changed = { ...panels, materialId: item.materialId, batches: panels.batches.map((batch, i) =>
          i === index ? { ...batch, panelLengthM: batch.panelLengthM + 0.001 } : batch) };
        expect(saleSnapshot({ ...stored, items: stored.items.map((line) => line.id === item.id
          ? { ...line, panelRequirementSnapshot: JSON.parse(JSON.stringify(changed)) } : line) }).itemsDigest).not.toBe(digest);
      }
    }
    for (const product of products.values()) await prisma.material.update({ where: { id: product.id },
      data: { name: "Later catalog name", category: "HARDWARE", unitType: "BOX", pricePerMeter: 999,
        allowedColors: ["Red"], canSellDirectly: false, fulfillmentMode: "MADE_TO_ORDER" } });
    const historical = await (await history(new Request(`http://local/api/sales?q=${encodeURIComponent(sale.invoiceNumber)}`))).json();
    expect(historical.items.find((item: { id: string }) => item.id === sale.id)).toMatchObject({ totalAmount: fixture.totalAmount,
      itemCount: fixture.items.length, quotationId: null, amountPaid: fixture.amountPaid });
    const reread = await (await getSale(request(undefined, "GET"), params(sale.id))).json() as SaleDetail;
    expect(reread.items).toEqual(sale.items);
    const receipt = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(reread), itemNames: {} }));
    expect(receipt).not.toMatch(/Later catalog name|takeoff|direct-panel-|itemsDigest|PANEL_COVERAGE/);
    for (const item of sale.items) {
      expect(receipt).toContain(item.nameSnapshot);
      for (const batch of item.panelRequirementSnapshot?.batches ?? []) expect(receipt).toContain(`${batch.sourceTakeoffLabel}: ${batch.panelCount} × ${batch.panelLengthM} m`);
    }
    expect((await (await checkout(request(body))).json()).items).toEqual(sale.items);
    expect(await logs()).toHaveLength(1);
    expect(saleSnapshot(await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude })).itemsDigest).toBe(digest);
    expect(buildSalesTransactionsCsv([reread])).toContain(fixture.totalAmount.toFixed(2));
    expect(receipt.match(/data-receipt-panel-group=""/g)).toHaveLength(fixture.items.reduce((count, item) => count + (item.panelRequirementSnapshot?.batches.length ?? 0), 0));
  });

  it("preserves stocked panels, supplier decking and manual mouldings through deposit, payment and catalog-changed void", async () => {
    const panel = await material({ category: "SPANDREL", unitType: "METER", pricePerMeter: 80, stockQuantity: 500 });
    const deck = await material({ category: "STEEL_DECKING", unitType: "METER", pricePerMeter: 550, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 7 });
    const moulding = await material({ category: "SPANDREL", unitType: "PIECE", pricePerMeter: 100, stockQuantity: 100 });
    const total = 24720 + 44000 + 6500 + 100;
    const body = panelBody(panel.id, [panelCut(515, 0.6)], { paymentOption: "DEPOSIT", amountPaid: total * 0.25,
      fulfillment: "DELIVERY", deliveryFee: 100, idempotencyKey: randomUUID(), items: [
        { materialId: panel.id, panelCuts: [panelCut(515, 0.6)] },
        { materialId: deck.id, panelCuts: [panelCut(10, 6), panelCut(5, 4)] }, { materialId: moulding.id, quantity: 65 }] });
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    expect(sale).toMatchObject({ totalAmount: total, amountPaid: total * 0.25, quotationId: null });
    expect(sale.paymentDueAt).toBeTruthy();
    const frozen = sale.items.find((item) => item.materialId === deck.id)!;
    expect(frozen).toMatchObject({ quantity: 80, subtotal: 44000, fulfillmentModeSnapshot: "MADE_TO_ORDER", commercialSourceSnapshot: null });
    expect(sale.items.find((item) => item.materialId === moulding.id)).toMatchObject({ quantity: 65, panelRequirementSnapshot: null, commercialSourceSnapshot: null });
    expect(((await logs())[0].details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects.map((effect) => [effect.materialId, effect.quantity]))
      .toEqual(expect.arrayContaining([[panel.id, 309], [moulding.id, 65]]));
    for (const product of [panel, deck]) await prisma.material.update({ where: { id: product.id }, data: {
      name: "Changed name", category: "HARDWARE", pricePerMeter: 999, allowedColors: ["Red"], canSellDirectly: false,
      fulfillmentMode: product.id === panel.id ? "MADE_TO_ORDER" : "STOCKED" } });
    const payment = await recordPayment(request({ paymentMethod: "GCASH", amount: total * 0.75 }), params(sale.id));
    expect(payment.status).toBe(201);
    expect((await payment.json()).sale.items.find((item: { materialId: string }) => item.materialId === deck.id)).toEqual(frozen);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(191);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: deck.id } })).stockQuantity).toBe(7);
    expect((await voidSale(request({ reason: "Cancelled direct panels" }), params(sale.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(500);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: deck.id } })).stockQuantity).toBe(7);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: moulding.id } })).stockQuantity).toBe(100);
    expect((await checkout(request(body))).status).toBe(201);
    expect(await logs()).toHaveLength(3);
    expect(await prisma.salePayment.count({ where: { saleId: sale.id } })).toBe(2);
  });

  it("deducts and restores exactly 0.3 m across panel colors at the stock boundary", async () => {
    const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 0.3, allowedColors: ["White", "Blue"] });
    const response = await checkout(request(panelBody(product.id, [], { items: [
      { materialId: product.id, selectedColor: "White", panelCuts: [panelCut(1, 0.1)] },
      { materialId: product.id, selectedColor: "Blue", panelCuts: [panelCut(1, 0.2)] }] })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0);
    expect((await logs())[0].details).toMatchObject({ stockEffects: [{ quantity: 0.3, newQuantity: 0 }] });
    expect((await voidSale(request({ reason: "Correction" }), params(sale.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0.3);
    expect((await logs())[1].details).toMatchObject({ stockEffects: [{ quantity: 0.3, newQuantity: 0.3 }] });
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("exhausts and restores %s stock across successive fractional sales and replay", async (category) => {
    const product = await material({ category, unitType: "METER", stockQuantity: 0.3, pricePerMeter: 80 });
    const firstBody = panelBody(product.id, [panelCut(1, 0.1)], { idempotencyKey: randomUUID() });
    const firstResponse = await checkout(request(firstBody));
    expect(firstResponse.status).toBe(201);
    const first = await firstResponse.json();
    const remainder = (await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity;
    expect(remainder).toBe(0.2);
    const secondBody = panelBody(product.id, [panelCut(1, 0.2)], { idempotencyKey: randomUUID() });
    const secondResponse = await checkout(request(secondBody));
    expect(secondResponse.status).toBe(201);
    const second = await secondResponse.json();
    expect(second.items[0]).toMatchObject({ quantity: 0.2, subtotal: 16,
      panelRequirementSnapshot: { totalLinearMeters: 0.2 } });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0);
    // The audit records the actual stored remainder consumed, while the invoice
    // retains the requested 0.2 m. Both installed audit validators stay exact.
    expect((await logs())[1].details).toMatchObject({ stockEffects: [{ oldQuantity: remainder,
      newQuantity: 0, quantity: remainder, quantityDelta: -remainder }] });
    expect((await (await checkout(request(secondBody))).json()).id).toBe(second.id);
    expect(await logs()).toHaveLength(2);
    expect((await checkout(request(panelBody(product.id, [panelCut(1, 0.001)])))).status).toBe(400);
    await prisma.material.update({ where: { id: product.id }, data: { category: "HARDWARE", fulfillmentMode: "MADE_TO_ORDER" } });
    expect((await voidSale(request({ reason: "Restore second fractional order" }), params(second.id))).status).toBe(200);
    expect((await voidSale(request({ reason: "Restore first fractional order" }), params(first.id))).status).toBe(200);
    const restored = (await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity;
    expect(restored).toBe(0.2 + 0.1);
    await prisma.material.update({ where: { id: product.id }, data: { category, fulfillmentMode: "STOCKED" } });
    const exhausted = await checkout(request(panelBody(product.id, [panelCut(1, 0.3)])));
    expect(exhausted.status).toBe(201);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0);
    expect((await logs())[4].details).toMatchObject({ stockEffects: [{ oldQuantity: restored,
      newQuantity: 0, quantity: restored, quantityDelta: -restored }] });
    expect(await prisma.salePayment.count({ where: { saleId: second.id } })).toBe(1);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("serializes competing fractional %s orders at the exact stock boundary", async (category) => {
    const product = await material({ category, unitType: "METER", stockQuantity: 0.3, pricePerMeter: 80 });
    const responses = await Promise.all([0.1, 0.2].map((length) => checkout(request(
      panelBody(product.id, [panelCut(1, length)], { idempotencyKey: randomUUID() })))));
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(0);
    expect(await prisma.saleItem.count({ where: { materialId: product.id } })).toBe(2);
    const effects = (await logs()).map((event) => (event.details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects[0])
      .sort((left, right) => right.oldQuantity - left.oldQuantity);
    expect(effects).toHaveLength(2);
    expect(effects[1].oldQuantity).toBe(effects[0].newQuantity);
    expect(effects[1].newQuantity).toBe(0);
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("rejects real sub-millimeter %s stock shortages without writes", async (category) => {
    for (const stockQuantity of [0.199, 0.1995, 0.1999999]) {
      const product = await material({ category, unitType: "METER", stockQuantity, pricePerMeter: 80 });
      const response = await checkout(request(panelBody(product.id, [panelCut(1, 0.2)], { idempotencyKey: randomUUID() })));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INSUFFICIENT_STOCK" });
      expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(stockQuantity);
      expect(await prisma.saleItem.count({ where: { materialId: product.id } })).toBe(0);
    }
    expect(await logs()).toHaveLength(0);
  });

  it.each(["scalar", "quantity", "roofing", "precision", "result", "category", "unit", "color", "disabled", "archived", "price", "staleUnit", "stock", "contact"])
    ("rejects invalid direct panel %s orders without business writes", async (conflict) => {
      const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 500, pricePerMeter: 80 });
      const item: Record<string, unknown> = { materialId: product.id, expectedUnitType: "METER", panelCuts: [panelCut(515, 0.6)] };
      const data: Prisma.MaterialUpdateInput = {};
      if (conflict === "scalar") { delete item.panelCuts; item.quantity = 309; }
      if (conflict === "quantity") item.quantity = 309;
      if (conflict === "roofing") item.roofingCuts = [{ sheetCount: 1, length: 1, lengthUnit: "METER" }];
      if (conflict === "precision") item.panelCuts = [panelCut(1, 0.1401)];
      if (conflict === "result") item.panelCuts = [{ ...panelCut(1, 1), totalLinearMeters: 1 }];
      if (conflict === "category") data.category = "HARDWARE";
      if (conflict === "unit") { data.unitType = "PIECE"; item.expectedUnitType = "PIECE"; }
      if (conflict === "color") item.selectedColor = "White";
      if (conflict === "disabled") data.canSellDirectly = false;
      if (conflict === "archived") data.availability = "UNAVAILABLE";
      if (conflict === "price") item.expectedUnitPrice = 1;
      if (conflict === "staleUnit") item.expectedUnitType = "BOX";
      if (conflict === "stock") data.stockQuantity = 308;
      if (conflict === "contact") data.fulfillmentMode = "MADE_TO_ORDER";
      await prisma.material.update({ where: { id: product.id }, data });
      const before = await prisma.material.findUniqueOrThrow({ where: { id: product.id } });
      const response = await checkout(request(panelBody(product.id, [], { items: [item],
        ...(conflict === "contact" ? { customerName: "Walk-in Customer", customerPhone: null } : {}) })));
      expect(response.status).toBe(["price", "staleUnit"].includes(conflict) ? 409 : 400);
      if (conflict === "scalar") expect(await response.json()).toMatchObject({ code: "PANEL_CUTS_REQUIRED" });
      expect(await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).toEqual(before);
      expect(await prisma.saleItem.count({ where: { materialId: product.id } })).toBe(0);
      expect(await logs()).toHaveLength(0);
    });

  it("records only one direct panel invoice, stock deduction, payment and audit under concurrent replay", async () => {
    const product = await material({ category: "STEEL_DECKING", unitType: "METER", stockQuantity: 100, pricePerMeter: 550 });
    const body = panelBody(product.id, [panelCut(10, 6), panelCut(5, 4)], { idempotencyKey: randomUUID() });
    const responses = await Promise.all([checkout(request(body)), checkout(request(body))]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const sales = await Promise.all(responses.map((response) => response.json()));
    expect(sales[0].id).toBe(sales[1].id);
    expect(await prisma.salePayment.count({ where: { saleId: sales[0].id } })).toBe(1);
    expect(await logs()).toHaveLength(1);
    // Same meters, different physical evidence still changes retry identity.
    const conflict = await checkout(request({ ...body, items: [{ materialId: product.id, panelCuts: [panelCut(20, 4)] }] }));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ code: "CHECKOUT_CONFLICT" });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
    expect(await logs()).toHaveLength(1);
  });

  it("rolls direct panel evidence, payment, retry identity and stock back on a real SQL audit failure", async () => {
    const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 500, pricePerMeter: 80 });
    const key = randomUUID();
    const body = panelBody(product.id, [panelCut(515, 0.6)], { idempotencyKey: key });
    await rejectAudit();
    expect((await checkout(request(body))).status).toBe(500);
    expect(await prisma.sale.count({ where: { checkoutKey: key } })).toBe(0);
    expect(await prisma.saleItem.count({ where: { materialId: product.id } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(500);
    expect(await logs()).toHaveLength(0);
    auditWrite.mockImplementation(actualWrite);
    expect((await checkout(request(body))).status).toBe(201);
    expect((await checkout(request(body))).status).toBe(201);
    expect(await logs()).toHaveLength(1);
  });

  it("recovers a pre-feature committed scalar spandrel fingerprint before catalog checks and rejects a fresh scalar", async () => {
    const product = await material({ category: "SPANDREL", unitType: "METER", pricePerMeter: 80, stockQuantity: 191 });
    const key = randomUUID();
    const legacy = { paymentMethod: "GCASH", idempotencyKey: key, items: [{ materialId: product.id, quantity: 309 }] };
    // Independent pre-feature parser shape/order, including absent unit metadata.
    const frozenInput = { mode: "DIRECT", customerName: "Walk-in Customer", customerPhone: null, paymentOption: "FULL",
      idempotencyKey: key, paymentMethod: "GCASH", amountPaid: undefined, fulfillment: "PICKUP", deliveryFee: 0,
      items: [{ materialId: product.id, quantity: 309, selectedColor: null }] };
    const fingerprint = createHash("sha256").update(JSON.stringify(frozenInput)).digest("hex");
    const existing = await prisma.sale.create({ data: { invoiceNumber: `INV-SCALAR-${randomUUID()}`, customerName: "Walk-in Customer",
      checkoutKey: key, checkoutFingerprint: fingerprint, createdByUserId: actorId, totalAmount: 24720, amountPaid: 24720,
      items: { create: { materialId: product.id, quantity: 309, priceSold: 80, subtotal: 24720,
        nameSnapshot: product.name, unitTypeSnapshot: "METER", fulfillmentModeSnapshot: "STOCKED" } },
      payments: { create: { sequence: 1, paymentNumber: `PAY-${randomUUID()}`, paymentMethod: "GCASH", amountApplied: 24720,
        amountTendered: 24720, changeDue: 0, paidAt: new Date() } } } });
    await prisma.material.update({ where: { id: product.id }, data: { canSellDirectly: false, availability: "UNAVAILABLE", pricePerMeter: 999, unitType: "PIECE" } });
    const raw = (body: unknown) => new Request("http://local/api/sales", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const replay = await checkout(raw(legacy));
    expect(replay.status).toBe(201);
    expect(await replay.json()).toMatchObject({ id: existing.id, items: [{ quantity: 309, panelRequirementSnapshot: null }] });
    expect((await checkout(raw({ ...legacy, items: [{ materialId: product.id, quantity: 308 }] }))).status).toBe(409);
    actorId = ids.EMPLOYEE;
    expect((await checkout(raw(legacy))).status).toBe(409);
    actorId = ids.ADMIN;
    await prisma.material.update({ where: { id: product.id }, data: { canSellDirectly: true, availability: "AVAILABLE", unitType: "METER", pricePerMeter: 80 } });
    const fresh = await checkout(request({ ...legacy, idempotencyKey: randomUUID() }));
    expect(fresh.status).toBe(400);
    expect(await fresh.json()).toMatchObject({ code: "PANEL_CUTS_REQUIRED" });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(191);
    expect(await logs()).toHaveLength(0);
  });

  it("bounds direct previews while fingerprinting every saved length group without takeoff metadata", async () => {
    const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 1000, pricePerMeter: 80 });
    const response = await checkout(request(panelBody(product.id, Array.from({ length: 32 }, (_, index) => panelCut(1, index + 1)))));
    expect(response.status).toBe(201);
    const sale = await response.json();
    const full = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    const saved = saleSnapshot(full);
    expect(saved.itemsPreview[0].panels).toMatchObject({ batchCount: 32, totalPanelCount: 32, totalLinearMeters: 528 });
    expect(saved.itemsPreview[0].panels?.batchesPreview).toHaveLength(3);
    expect(saved.itemsPreview[0]).not.toHaveProperty("commercialSource");
    const panel = sale.items[0].panelRequirementSnapshot;
    const changed = { ...full, items: full.items.map((item) => ({ ...item, panelRequirementSnapshot: {
      ...panel, batches: panel.batches.map((batch: Record<string, unknown>, index: number) => index === 31
        ? { ...batch, sourceTakeoffLabel: "Changed final group" } : batch) } })) };
    expect(saleSnapshot(changed).itemsPreview).toEqual(saved.itemsPreview);
    expect(saleSnapshot(changed).itemsDigest).not.toBe(saved.itemsDigest);
    expect((await logs())[0].details).toMatchObject({ sale: { itemsDigest: saved.itemsDigest,
      itemsPreview: [{ panels: { batchCount: 32 } }] } });
  });

  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("allows authorized %s direct panel checkout", async (role) => {
    actorId = ids[role];
    const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 500, pricePerMeter: 80 });
    expect((await checkout(request(panelBody(product.id)))).status).toBe(201);
    expect((await logs())[0]).toMatchObject({ actorId, actorRole: role });
  });

  it.each(["anonymous", "inactive", "pending"])("rejects %s direct panel writes before stock or financial changes", async (state) => {
    const product = await material({ category: "SPANDREL", unitType: "METER", stockQuantity: 500, pricePerMeter: 80 });
    const body = panelBody(product.id);
    if (state === "anonymous") {
      authorize.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
      expect((await checkout(request(body))).status).toBe(401);
    } else {
      await prisma.userProfile.update({ where: { userId: actorId }, data: state === "inactive" ? { isActive: false } : { authSyncPending: true } });
      await expect(processSaleCheckout(reviewedBody(body), { userId: actorId })).rejects.toThrow(/no longer has permission/);
    }
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(500);
    expect(await prisma.saleItem.count({ where: { materialId: product.id } })).toBe(0);
    expect(await logs()).toHaveLength(0);
  });

  // Business-reference values are independent acceptance expectations, not
  // derived from the implementation's catalog or ceiling helpers.
  it.each([
    { name: "Plain spandrel", kind: "SPANDREL", coverage: 0.14, rate: 80, width: 72, length: 0.6, count: 515, meters: 309, subtotal: 24720 },
    { name: "Woodseries spandrel", kind: "SPANDREL", coverage: 0.14, rate: 120, width: 72, length: 0.6, count: 515, meters: 309, subtotal: 37080 },
    { name: "Webdeck 48-inch 0.80 mm", kind: "DECKING", coverage: 1, rate: 550, width: 10, length: 6, count: 10, meters: 60, subtotal: 33000 },
    { name: "Webdeck 48-inch 1.00 mm", kind: "DECKING", coverage: 1, rate: 700, width: 10, length: 6, count: 10, meters: 60, subtotal: 42000 },
    { name: "Webdeck 48-inch 1.20 mm", kind: "DECKING", coverage: 1, rate: 900, width: 10, length: 6, count: 10, meters: 60, subtotal: 54000 },
    { name: "Flatdeck 24-inch 0.80 mm", kind: "DECKING", coverage: 0.46, rate: 350, width: 10, length: 6, count: 22, meters: 132, subtotal: 46200 },
    { name: "Flatdeck 24-inch 1.00 mm", kind: "DECKING", coverage: 0.46, rate: 450, width: 10, length: 6, count: 22, meters: 132, subtotal: 59400 },
    { name: "Flatdeck 16-inch 0.80 mm", kind: "DECKING", coverage: 0.25, rate: 300, width: 10, length: 6, count: 40, meters: 240, subtotal: 72000 },
    { name: "Flatdeck 16-inch 1.00 mm", kind: "DECKING", coverage: 0.25, rate: 400, width: 10, length: 6, count: 40, meters: 240, subtotal: 96000 },
  ] as const)("carries a $name-only draft through issuance, checkout and frozen reprint", async (fixture) => {
    const panel = await material({ name: fixture.name, category: fixture.kind === "SPANDREL" ? "SPANDREL" : "STEEL_DECKING",
      profile: fixture.kind === "SPANDREL" ? "SPANDREL_PANEL" : fixture.name.startsWith("Webdeck") ? "WEBDECK" : "FLATDECK",
      unitType: "METER", pricePerMeter: fixture.rate, effectiveCoverage: fixture.coverage,
      fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0, ffdEligible: false });
    const dimensions = { materialId: panel.id, widthM: String(fixture.width), panelLengthM: String(fixture.length) };
    const payload = createEstimatorDraft({ clientName: "Panel-only customer", clientPhone: "09123456789",
      roofTakeoffs: [], runs: [], addOns: [], contingencies: {}, nextRoofNumber: 1,
      spandrelTakeoffs: fixture.kind === "SPANDREL" ? [{ ...makeSpandrelDraft(1, "owner"), ...dimensions }] : [],
      deckingTakeoffs: fixture.kind === "DECKING" ? [{ ...makeDeckingDraft(1, "owner"), ...dimensions }] : [] });
    const draftResponse = await createDraft(request({ payload }));
    expect(draftResponse.status).toBe(201);
    const saved = await draftResponse.json();
    expect((await (await getDraft(request(undefined, "GET"), params(saved.id))).json()).payload).toEqual(payload);
    const issuedResponse = await issueDraft(request({ expectedUpdatedAt: saved.updatedAt }), params(saved.id));
    expect(issuedResponse.status).toBe(201);
    const issued = await issuedResponse.json() as Quotation;
    expect(issued.items).toHaveLength(1); // Omitted mouldings create no charge.
    expect(issued.totalAmount).toBe(fixture.subtotal);
    expect(issued.items[0]).toMatchObject({ quantity: fixture.meters, unitPriceSnapshot: fixture.rate,
      panelRequirementSnapshot: { kind: fixture.kind, totalPanelCount: fixture.count, totalLinearMeters: fixture.meters } });
    const customerRows = buildQuotationDocumentItems(issued);
    expect(customerRows.addOnItems).toEqual([]);
    expect(customerRows.calculatedItems[0]).toMatchObject({ materialName: fixture.name, quantityText: `${fixture.count} panels`,
      billingQuantityText: `${fixture.meters} linear meters billed`, unitPrice: fixture.rate, subtotal: fixture.subtotal });
    const approval = await recordCustomerEvent(request({ type: "ACCEPTED", requestId: randomUUID(), happenedAt: new Date().toISOString(), method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true, presentationMethod: "IN_PERSON", expectedUpdatedAt: issued.updatedAt }), params(issued.id));
    expect(approval.status).toBe(200);
    const approved = (await approval.json()).quotation as Quotation;
    quotationVersions.set(approved.id, approved.updatedAt);
    expect(quotationToCartItems(approved)[0].panelRequirementSnapshot).toEqual(issued.items[0].panelRequirementSnapshot);
    await prisma.material.update({ where: { id: panel.id }, data: { name: "Later catalog name", pricePerMeter: 999, effectiveCoverage: 2 } });
    const response = await checkout(request(quotationBody(approved.id, { amountPaid: fixture.subtotal })));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    const reread = await (await getSale(request(undefined, "GET"), params(sale.id))).json() as SaleDetail;
    expect(reread.items[0]).toMatchObject({ quantity: fixture.meters, priceSold: fixture.rate, subtotal: fixture.subtotal,
      nameSnapshot: fixture.name, panelRequirementSnapshot: issued.items[0].panelRequirementSnapshot,
      commercialSourceSnapshot: issued.items[0].commercialSourceSnapshot });
    expect(reread.totalAmount).toBe(fixture.subtotal);
    const receipt = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(reread), itemNames: {} }));
    expect(receipt).toContain(`${fixture.count} panels`);
    expect(receipt).toContain(`${fixture.meters} linear meters billed`);
    expect(receipt).toContain(fixture.name);
    expect(receipt).not.toContain("Later catalog name");
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(0);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id } })).status).toBe("Converted to Sale");
  });

  it.each([80.25, 80.23])("preserves the issued merged subtotal at a rate of %s through checkout, replay and receipts", async (rate) => {
    const panel = await material({ category: "SPANDREL", profile: "SPANDREL_PANEL", unitType: "METER",
      pricePerMeter: rate, effectiveCoverage: 0.14, stockQuantity: 10, ffdEligible: false });
    const payload = createEstimatorDraft({ clientName: "Merged subtotal customer", clientPhone: "09123456789",
      roofTakeoffs: [], runs: [], addOns: [], contingencies: {}, nextRoofNumber: 1,
      spandrelTakeoffs: ["first", "second"].map((id, i) => ({ ...makeSpandrelDraft(i + 1, id),
        materialId: panel.id, widthM: "0.14", panelLengthM: "0.375" })), deckingTakeoffs: [] });
    const draftResponse = await createDraft(request({ payload }));
    expect(draftResponse.status).toBe(201);
    const draft = await draftResponse.json();
    const issuedResponse = await issueDraft(request({ expectedUpdatedAt: draft.updatedAt }), params(draft.id));
    expect(issuedResponse.status).toBe(201);
    const issued = await issuedResponse.json() as Quotation;
    expect(issued).toMatchObject({ totalAmount: 60.18, items: [{ quantity: 0.75, subtotal: 60.18 }] });
    const approval = await recordCustomerEvent(request({ type: "ACCEPTED", requestId: randomUUID(), happenedAt: new Date().toISOString(), method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true, presentationMethod: "IN_PERSON", expectedUpdatedAt: issued.updatedAt }), params(issued.id));
    expect(approval.status).toBe(200);
    const approved = (await approval.json()).quotation as Quotation;
    quotationVersions.set(approved.id, approved.updatedAt);
    await prisma.material.update({ where: { id: panel.id }, data: { pricePerMeter: 999 } });
    const body = quotationBody(approved.id, { paymentOption: "FULL", amountPaid: 60.18, idempotencyKey: randomUUID(),
      totalAmount: 1, quotedTotalAmount: 1, subtotal: 1 });
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    const replay = await checkout(request(body));
    expect(replay.status).toBe(201);
    expect((await replay.json()).id).toBe(sale.id);
    const persisted = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: { items: true } });
    expect(persisted).toMatchObject({ totalAmount: 60.18, amountPaid: 60.18,
      items: [{ subtotal: 60.18, quantity: 0.75, priceSold: rate }] });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(9.25);
    const reread = await (await getSale(request(undefined, "GET"), params(sale.id))).json() as SaleDetail;
    expect(reread.items[0].panelRequirementSnapshot?.batches).toHaveLength(2);
    const receipt = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(reread), itemNames: {} }));
    expect(receipt).toContain("60.18");
    expect(receipt).not.toContain("60.19");
    expect(receipt).not.toContain("60.17");
  });

  it("preserves independent panel ceilings and moulding perimeters after commercial merging and sale conversion", async () => {
    const panel = await material({ category: "SPANDREL", profile: "SPANDREL_PANEL", unitType: "METER",
      pricePerMeter: 80, effectiveCoverage: 0.14, stockQuantity: 100, ffdEligible: false });
    const moulding = await material({ category: "SPANDREL", profile: "SPANDREL_MOULDING", pricePerMeter: 100,
      stockQuantity: 100, mouldingUsableLengthMm: 2250, ffdEligible: false });
    const response = await issueQuotation(request({ clientName: "Independent ceilings", clientPhone: "09123456789", status: "Pending",
      spandrelTakeoffs: ["first", "second"].map((id) => ({ kind: "SPANDREL", id, label: id, materialId: panel.id,
        widthM: 0.15, panelLengthM: 1, moulding: { materialId: moulding.id } })),
      manualAddOns: [{ id: "manual", materialId: moulding.id, quantity: 3 }] }));
    expect(response.status).toBe(201);
    const issued = await response.json() as Quotation;
    expect(issued.totalAmount).toBe(1020);
    expect(issued.items).toHaveLength(3);
    const panels = issued.items.find((item) => item.materialId === panel.id)!;
    expect(panels).toMatchObject({ quantity: 4, subtotal: 320, panelRequirementSnapshot: { totalPanelCount: 4,
      batches: [{ sourceTakeoffId: "first", panelCount: 2, totalLinearMeters: 2 }, { sourceTakeoffId: "second", panelCount: 2, totalLinearMeters: 2 }] } });
    expect(issued.items.find((item) => item.commercialSourceSnapshot?.source === "SPANDREL_MOULDING")).toMatchObject({ quantity: 4, subtotal: 400,
      commercialSourceSnapshot: { sourceTakeoffIds: ["first", "second"] } });
    expect(issued.items.find((item) => item.commercialSourceSnapshot?.source === "MANUAL_ADD_ON")).toMatchObject({ quantity: 3, subtotal: 300 });
    const approval = await recordCustomerEvent(request({ type: "ACCEPTED", requestId: randomUUID(), happenedAt: new Date().toISOString(), method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true, presentationMethod: "IN_PERSON", expectedUpdatedAt: issued.updatedAt }), params(issued.id));
    expect(approval.status).toBe(200);
    const approved = (await approval.json()).quotation as Quotation;
    quotationVersions.set(approved.id, approved.updatedAt);
    const checkedOut = await checkout(request(quotationBody(approved.id, { amountPaid: 1020 })));
    expect(checkedOut.status).toBe(201);
    const sale = await checkedOut.json() as SaleDetail;
    expect(sale.items.find((item) => item.materialId === panel.id)?.panelRequirementSnapshot).toEqual(panels.panelRequirementSnapshot);
    expect(sale.items.filter((item) => item.materialId === moulding.id).map((item) => [item.commercialSourceSnapshot?.source, item.quantity]))
      .toEqual(expect.arrayContaining([["SPANDREL_MOULDING", 4], ["MANUAL_ADD_ON", 3]]));
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(96);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: moulding.id } })).stockQuantity).toBe(93);
  });

  async function issuedPanelOrder() {
    const panel = await material({ name: "Frozen plain spandrel", category: "SPANDREL", profile: "SPANDREL_PANEL",
      unitType: "METER", pricePerMeter: 80, effectiveCoverage: 0.14, stockQuantity: 1000, allowedColors: ["White", "Blue"], ffdEligible: false });
    const moulding = await material({ name: "Frozen moulding", category: "SPANDREL", profile: "SPANDREL_MOULDING",
      pricePerMeter: 100, stockQuantity: 500, mouldingUsableLengthMm: 2250, allowedColors: ["White"], ffdEligible: false });
    const deck = await material({ name: "Frozen Webdeck", category: "STEEL_DECKING", profile: "WEBDECK",
      unitType: "METER", pricePerMeter: 550, effectiveCoverage: 1, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0, ffdEligible: false });
    const response = await issueQuotation(request({ clientName: "Panel customer", clientPhone: "09123456789", status: "Pending",
      spandrelTakeoffs: [
        { kind: "SPANDREL", id: "ceiling-owner", label: "Combined ceiling", materialId: panel.id, selectedColor: "White",
          widthM: 72, panelLengthM: 0.6, moulding: { materialId: moulding.id, selectedColor: "White" } },
        ...Array.from({ length: 4 }, (_, index) => ({ kind: "SPANDREL", id: `ceiling-${index}`, label: `Ceiling ${index}`,
          materialId: panel.id, selectedColor: "White", widthM: 0.7, panelLengthM: index + 1 })),
        { kind: "SPANDREL", id: "blue-ceiling", label: "Blue ceiling", materialId: panel.id, selectedColor: "Blue", widthM: 0.421, panelLengthM: 0.125 }],
      deckingTakeoffs: [{ kind: "DECKING", id: "deck-6", label: "Deck six", materialId: deck.id, widthM: 10, panelLengthM: 6 },
        { kind: "DECKING", id: "deck-4", label: "Deck four", materialId: deck.id, widthM: 5, panelLengthM: 4 }],
      manualAddOns: [{ id: "manual-moulding", materialId: moulding.id, selectedColor: "White", quantity: 2 }] }));
    expect(response.status).toBe(201);
    const issued = await response.json() as Quotation;
    const approval = await recordCustomerEvent(request({ type: "ACCEPTED", requestId: randomUUID(), happenedAt: new Date().toISOString(), method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true, presentationMethod: "IN_PERSON", expectedUpdatedAt: issued.updatedAt }), params(issued.id));
    expect(approval.status).toBe(200);
    const approved = (await approval.json()).quotation as Quotation;
    quotationVersions.set(approved.id, approved.updatedAt);
    return { panel, moulding, deck, approved };
  }

  it("preserves issued panel orders through approval, basket, checkout, payment, detail, void and replay", async () => {
    const { panel, moulding, deck, approved } = await issuedPanelOrder();
    const basket = quotationToCartItems(approved);
    expect(basket.map((item) => item.commercialSourceSnapshot?.source)).toEqual(approved.items.map((item) => item.commercialSourceSnapshot?.source));
    expect(basket.filter((item) => item.material.id === moulding.id).map((item) => item.quantity).sort((a, b) => a - b)).toEqual([2, 65]);
    for (const item of [panel, moulding, deck]) await prisma.material.update({ where: { id: item.id },
      data: { name: "Changed catalog", sku: `CHANGED-${item.id}`, pricePerMeter: 999, effectiveCoverage: 2, category: "HARDWARE",
        ...(item.id === moulding.id ? { mouldingUsableLengthMm: 2000 } : {}) } });
    await baseline();
    const body = quotationBody(approved.id, { amountPaid: approved.totalAmount / 2, idempotencyKey: randomUUID(),
      panelRequirementSnapshot: { totalPanelCount: 9999 }, commercialSourceSnapshot: { source: "MANUAL_ADD_ON" } });
    const forged = await checkout(request({ ...body, items: [{ materialId: panel.id, quantity: 9999 }] }));
    expect(forged.status).toBe(400);
    authorize.mockResolvedValueOnce(NextResponse.json({ error: "Forbidden" }, { status: 403 }));
    expect((await checkout(request(body))).status).toBe(403);
    expect(await logs()).toHaveLength(0);
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json() as SaleDetail;
    const assertOrder = (actual: SaleDetail) => {
      expect(actual.totalAmount).toBe(approved.totalAmount);
      const receipt = renderToStaticMarkup(createElement(SaleReceiptPaper, { sale: saleDetailToCompletedSale(actual), itemNames: {} }));
      expect(receipt).not.toContain("Changed catalog");
      expect(receipt).toContain("Spandrel moulding");
      expect(receipt).toContain("Manual add-on");
      for (const quoted of approved.items) {
        const item = actual.items.find((item) => item.materialId === quoted.materialId && item.selectedColor === (quoted.selectedColor ?? null) &&
          item.commercialSourceSnapshot?.source === quoted.commercialSourceSnapshot?.source)!;
        expect(item).toMatchObject({ quantity: quoted.quantity, priceSold: quoted.unitPriceSnapshot, subtotal: quoted.subtotal,
          panelRequirementSnapshot: quoted.panelRequirementSnapshot ?? null, commercialSourceSnapshot: quoted.commercialSourceSnapshot });
        expect(item.nameSnapshot).not.toBe("Changed catalog");
        for (const batch of quoted.panelRequirementSnapshot?.batches ?? []) expect(receipt).toContain(batch.sourceTakeoffLabel);
      }
    };
    assertOrder(sale);
    const stored = await prisma.saleItem.findMany({ where: { saleId: sale.id } });
    expect(stored.map((item) => item.commercialSourceSnapshot)).toEqual(expect.arrayContaining(approved.items.map((item) => item.commercialSourceSnapshot)));
    const [event] = await logs();
    const full = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    expect(event.details).toMatchObject({ sale: { itemsDigest: saleSnapshot(full).itemsDigest } });
    expect(JSON.stringify(event.details)).toContain('"panels"');
    expect(JSON.stringify(event.details)).toContain('"commercialSource"');
    const changed = full.items.map((item) => ({ ...item, panelRequirementSnapshot: null }));
    expect(saleSnapshot({ ...full, items: changed }).itemsDigest).not.toBe(saleSnapshot(full).itemsDigest);
    const billedPanelMeters = sale.items.filter((item) => item.materialId === panel.id).reduce((sum, item) => sum + item.quantity, 0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(1000 - billedPanelMeters);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: moulding.id } })).stockQuantity).toBe(433);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: deck.id } })).stockQuantity).toBe(0);
    expect(sale.items.find((item) => item.materialId === deck.id)?.fulfillmentModeSnapshot).toBe("MADE_TO_ORDER");
    assertOrder(await (await getSale(request(undefined, "GET"), params(sale.id))).json());
    expect((await checkout(request(quotationBody(approved.id, { amountPaid: approved.totalAmount })))).status).toBe(409);
    assertOrder(await (await checkout(request(body))).json());
    expect(await logs()).toHaveLength(1);
    const payment = await recordPayment(request({ paymentMethod: "CASH", amount: sale.remainingBalance }), params(sale.id));
    expect(payment.status).toBe(201);
    assertOrder((await payment.json()).sale);
    const voided = await voidSale(request({ reason: "Cancelled panel order" }), params(sale.id));
    expect(voided.status).toBe(200);
    assertOrder(await voided.json());
    assertOrder(await (await checkout(request(body))).json());
    expect(await logs()).toHaveLength(3);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(1000);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: moulding.id } })).stockQuantity).toBe(500);
  });

  it("rolls panel conversion, snapshots, payment and stock back when checkout audit fails", async () => {
    const { panel, approved } = await issuedPanelOrder();
    await baseline();
    await rejectAudit("SALE_CHECKED_OUT");
    expect((await checkout(request(quotationBody(approved.id, { amountPaid: approved.totalAmount })))).status).toBe(500);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("Approved");
    expect(await prisma.sale.count({ where: { quotationId: approved.id } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(1000);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["count", "source", "ids", "missing"])("rejects corrupt persisted %s evidence without converting or decrementing stock", async (conflict) => {
    const { panel, approved } = await issuedPanelOrder();
    const item = approved.items.find((item) => item.materialId === panel.id && item.selectedColor === "White")!;
    await prisma.quotationItem.update({ where: { id: item.id }, data: conflict === "count"
      ? { panelRequirementSnapshot: JSON.parse(JSON.stringify({ ...item.panelRequirementSnapshot!, totalPanelCount: 1 })) }
      : conflict === "missing" ? { panelRequirementSnapshot: Prisma.DbNull }
      : { commercialSourceSnapshot: JSON.parse(JSON.stringify({ ...item.commercialSourceSnapshot!,
          ...(conflict === "source" ? { source: "MANUAL_ADD_ON", sourceTakeoffIds: [] } : { sourceTakeoffIds: ["wrong"] }) })) } });
    await baseline();
    const response = await checkout(request(quotationBody(approved.id, { amountPaid: approved.totalAmount })));
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("INVALID_QUOTED_ORDER");
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: approved.id } })).status).toBe("Approved");
    expect(await prisma.sale.count({ where: { quotationId: approved.id } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: panel.id } })).stockQuantity).toBe(1000);
    expect(await logs()).toHaveLength(0);
  });

  it.each([false, true])("freezes roof batches through conversion, payment, void and replay (legacy=%s)", async (legacy) => {
    const roofMaterial = await material({ name: "Ribtype roof", category: "ROOFING", unitType: "METER", pricePerMeter: 350,
      effectiveCoverage: 1, fulfillmentMode: "STOCKED", stockQuantity: 1000 });
    const calculation = calculateEstimate({ materials: [estimatorMaterial({ ...roofMaterial, unitPrice: 350, ffdEligible: false })],
      roofTakeoffs: Array.from({ length: 5 }, (_, i) => ({ id: `roof-${i}`, label: `Roof ${i}`, materialId: roofMaterial.id,
        widthM: 3, lengthM: 10, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH" })) });
    const expected = calculation.commercialLines[0].roofSheetSnapshot!;
    const storedCalculation = legacy ? { ...calculation.snapshot, snapshotVersion: "1.3.0" } : calculation.snapshot;
    const quote = await quotation([roofMaterial.id], { totalAmount: 52500, calculationSnapshot: JSON.parse(JSON.stringify(storedCalculation)),
      items: { create: [{ materialId: roofMaterial.id, quantity: 150, subtotal: 52500, unitPriceSnapshot: 350, unitTypeSnapshot: "METER",
        ...(legacy ? {} : { roofSheetSnapshot: JSON.parse(JSON.stringify(expected)) }) }] } });
    quotationVersions.set(quote.id, quote.updatedAt.toISOString());
    const body = quotationBody(quote.id, { amountPaid: 15000, idempotencyKey: randomUUID(),
      roofSheetSnapshot: { totalSheetCount: 9999 } });
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect(sale.items[0]).toMatchObject({ quantity: 150, priceSold: 350, subtotal: 52500, roofSheetSnapshot: expected });
    const [event] = await logs();
    expect(event.details).toMatchObject({ sale: { itemsPreview: [{ roofSheets: { totalSheetCount: 15, totalLinearMeters: 150,
      batchCount: 5, batchesPreview: expected.batches.slice(0, 3) } }] } });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: roofMaterial.id } })).stockQuantity).toBe(850);
    await prisma.material.update({ where: { id: roofMaterial.id }, data: { name: "Changed catalog", pricePerMeter: 999, effectiveCoverage: 2 } });
    const payment = await recordPayment(request({ paymentMethod: "CASH", amount: 37500 }), params(sale.id));
    expect(payment.status).toBe(201);
    expect((await payment.json()).sale.items[0].roofSheetSnapshot).toEqual(expected);
    const voided = await voidSale(request({ reason: "Cancelled roof order" }), params(sale.id));
    expect(voided.status).toBe(200);
    expect((await voided.json()).items[0].roofSheetSnapshot).toEqual(expected);
    const replay = await checkout(request(body));
    expect(replay.status).toBe(201);
    expect((await replay.json()).items[0].roofSheetSnapshot).toEqual(expected);
    expect(await logs()).toHaveLength(3);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: roofMaterial.id } })).stockQuantity).toBe(1000);
    expect((await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: event.id } })).details).toEqual(event.details);
  });

  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("records one %s checkout with server identities, payment and stock", async (role) => {
    actorId = ids[role];
    const item = await material();
    const response = await checkout(request(direct(item.id, 2, { actorName: "Forged", role: "OWNER", password: "excluded-secret" })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect(sale).toMatchObject({ amountPaid: 200, changeDue: 800,
      createdBy: { userId: actorId, displayName: `Sales ${role}` }, items: [{ nameSnapshot: item.name, priceSold: 100 }] });
    expect(await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, select: { createdByUserId: true } }))
      .toEqual({ createdByUserId: actorId });
    const [event] = await logs();
    expect(event).toMatchObject({ action: "SALE_CHECKED_OUT", actorId, actorName: `Sales ${role}`, actorRole: role,
      targetId: sale.id, targetReference: sale.invoiceNumber, targetName: "Original customer", targetUserId: null, category: "BUSINESS", outcome: "SUCCESS", eventKey: `sale:checkout:${sale.id}` });
    expect(event.details).toMatchObject({ sale: { amountPaid: 200, totalAmount: 200, remainingBalance: 0, itemCount: 1, paymentCount: 1 }, quotation: null,
      initialPayment: { id: sale.payments[0].id, reference: sale.payments[0].paymentNumber, sequence: 1, method: "CASH", amountApplied: 200, amountTendered: 1000, changeDue: 800 },
      stockEffects: [{ materialId: item.id, materialName: item.name, unitType: "PIECE", oldQuantity: 20, newQuantity: 18, quantity: 2, quantityDelta: -2 }] });
    expect(await logs()).toHaveLength(1);
    expect(JSON.stringify(event)).not.toContain("excluded-secret");
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"])("preserves initial %s settlement and receipt snapshots", async (method) => {
    const item = await material();
    const response = await checkout(request(direct(item.id, 2, { paymentMethod: method, amountPaid: method === "CASH" ? 250 : 200 })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect(sale.payments[0]).toMatchObject({ paymentNumber: `PAY-${sale.invoiceNumber}-01`, amountApplied: 200, changeDue: method === "CASH" ? 50 : 0 });
    expect((await logs())[0].details).toMatchObject({ initialPayment: { method, amountApplied: 200, changeDue: method === "CASH" ? 50 : 0 } });
  });

  it("records one quotation conversion including its issued reference, due date and delivery", async () => {
    const quote = await quotation();
    const response = await checkout(request(quotationBody(quote.id, { amountPaid: 60, fulfillment: "DELIVERY", deliveryFee: 40 })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    const [event] = await logs();
    expect(event).toMatchObject({ eventKey: `quotation:checkout:${quote.id}` });
    expect(event.details).toMatchObject({ quotation: { id: quote.id, reference: expect.stringMatching(/^QT-/), statusBefore: "Approved", statusAfter: "Converted to Sale" },
      sale: { id: sale.id, totalAmount: 240, amountPaid: 60, remainingBalance: 180, paymentDueAt: expect.any(String), deliveryFee: 40, fulfillment: "DELIVERY" } });
    const converted = await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } });
    expect(converted.updatedAt.getTime()).toBeGreaterThan(quote.updatedAt.getTime());
    expect(converted.calculationSnapshot).toEqual(quote.calculationSnapshot);
    expect(await newLogs()).toHaveLength(1);
  });

  it("rejects mismatched saved and current units without stock or audit writes", async () => {
    const item = await material({ unitType: "BOX", pricePerMeter: 999 });
    const quote = await quotation([item.id]);
    const response = await checkout(request(quotationBody(quote.id)));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "QUOTATION_UNIT_MISMATCH" });
    expect(await logs()).toHaveLength(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(20);
  });

  it("combines duplicate and differently colored lines into one actual stock deduction/restoration", async () => {
    const item = await material({ allowedColors: ["Red", "Blue"] });
    const response = await checkout(request(direct(item.id, 2, { items: [
      { materialId: item.id, quantity: 2, selectedColor: "Red" }, { materialId: item.id, quantity: 3, selectedColor: "Blue" },
    ] })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect((await logs())[0].details).toMatchObject({ sale: { itemCount: 2 }, stockEffects: [{ quantity: 5, oldQuantity: 20, newQuantity: 15 }] });
    expect(((await logs())[0].details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects).toHaveLength(1);
    expect((await voidSale(request({ reason: "Wrong colors" }), params(sale.id))).status).toBe(200);
    expect((await logs())[1].details).toMatchObject({ stockEffects: [{ quantity: 5, oldQuantity: 15, newQuantity: 20 }] });
  });

  it("records fractional stored quantities exactly through checkout and void", async () => {
    const item = await material({ unitType: "METER", stockQuantity: 0.7 });
    const response = await checkout(request(direct(item.id, 0.2)));
    expect(response.status).toBe(201);
    const sale = await response.json();
    const quantity = (await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity;
    expect((await logs())[0].details).toMatchObject({ stockEffects: [{ oldQuantity: 0.7, newQuantity: quantity, quantityDelta: quantity - 0.7 }] });
    expect((await voidSale(request({ reason: "Correction" }), params(sale.id))).status).toBe(200);
    const restored = (await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity;
    expect((await logs())[1].details).toMatchObject({ stockEffects: [{ oldQuantity: quantity, newQuantity: restored, quantityDelta: restored - quantity }] });
  });

  it("keeps supplier-order stock out of checkout and void effects", async () => {
    const item = await material({ fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 12 });
    const response = await checkout(request(direct(item.id)));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect((await voidSale(request({ reason: "Cancelled" }), params(sale.id))).status).toBe(200);
    for (const event of await logs()) expect(event.details).toMatchObject({ stockEffects: [] });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(12);
  });

  it("restores originally stocked quantities after a catalog sourcing change", async () => {
    const { sale, item } = await saleFixture(false);
    await prisma.material.update({ where: { id: item.id }, data: { fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0 } });
    expect((await voidSale(request({ reason: "Cancelled" }), params(sale.id))).status).toBe(200);
    expect((await logs())[0].details).toMatchObject({ stockEffects: [{ oldQuantity: 0, newQuantity: 2 }] });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(2);
  });

  it("retains every stock effect beyond the commercial preview and old 16 KiB bound", async () => {
    const items = await Promise.all(Array.from({ length: 90 }, (_, index) => material({ name: `Material ${index} ${"界".repeat(65)}` })));
    const response = await checkout(request(direct(items[0].id, 1, { amountPaid: 9000, items: items.map(({ id }) => ({ materialId: id, quantity: 1 })) })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    const details = (await logs())[0].details as AuditDetails<"SALE_CHECKED_OUT">;
    expect(details.stockEffects).toHaveLength(90);
    expect(details.sale.itemsPreview).toHaveLength(3);
    expect(details.sale.itemCount).toBe(90);
    expect(Buffer.byteLength(JSON.stringify(details), "utf8")).toBeGreaterThan(16384);
    expect(details.stockEffects.every((effect) => effect.oldQuantity === 20 && effect.newQuantity === 19)).toBe(true);
    expect((await voidSale(request({ reason: "All items cancelled" }), params(sale.id))).status).toBe(200);
    expect(((await logs())[1].details as AuditDetails<"SALE_VOIDED">).stockEffects).toHaveLength(90);
  });

  it.each([false, true])("replays direct checkout without duplicate sale events (concurrent=%s)", async (concurrent) => {
    const item = await material();
    const body = direct(item.id, 1, { idempotencyKey: randomUUID() });
    const [first, second] = concurrent
      ? await Promise.all([checkout(request(body)), checkout(request(body))])
      : [await checkout(request(body)), await checkout(request(body))];
    expect([first.status, second.status]).toEqual([201, 201]);
    const saleId = (await first.json()).id;
    expect(saleId).toBe((await second.json()).id);
    expect(await prisma.salePayment.count({ where: { saleId } })).toBe(1);
    expect(await logs()).toHaveLength(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(19);
  });

  it.each([false, true])("suppresses sequential/concurrent quotation replay events (concurrent=%s)", async (concurrent) => {
    const quote = await quotation();
    const body = quotationBody(quote.id, { idempotencyKey: randomUUID() });
    const responses = concurrent ? await Promise.all([checkout(request(body)), checkout(request(body))]) :
      [await checkout(request(body)), await checkout(request(body))];
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect((await responses[0].json()).id).toBe((await responses[1].json()).id);
    expect(await logs()).toHaveLength(1);
    expect(await prisma.sale.count({ where: { quotationId: quote.id } })).toBe(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: quote.items[0].materialId } })).stockQuantity).toBe(18);
  });

  it("rejects simultaneous quotation conversions without an idempotency key", async () => {
    const quote = await quotation();
    const responses = await Promise.all([checkout(request(quotationBody(quote.id))), checkout(request(quotationBody(quote.id)))]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await logs()).toHaveLength(1);
  });

  it.each([false, true])("rolls back cross-quotation checkout-key reuse (concurrent=%s)", async (concurrent) => {
    const first = await quotation();
    const second = await quotation();
    const key = randomUUID();
    const checkouts = () => [checkout(request(quotationBody(first.id, { idempotencyKey: key }))), checkout(request(quotationBody(second.id, { idempotencyKey: key })))];
    const responses = concurrent ? await Promise.all(checkouts()) :
      [await checkout(request(quotationBody(first.id, { idempotencyKey: key }))), await checkout(request(quotationBody(second.id, { idempotencyKey: key })))];
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    const sold = responses[0].status === 201 ? first : second;
    const unsold = sold === first ? second : first;
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: unsold.id } })).status).toBe("Approved");
    expect((await prisma.material.findUniqueOrThrow({ where: { id: unsold.items[0].materialId } })).stockQuantity).toBe(20);
    expect(await logs()).toHaveLength(1);
    expect((await logs())[0].details).toMatchObject({ quotation: { id: sold.id } });
  });

  it("replays quotation checkout after a void without conversion or stock events", async () => {
    const quote = await quotation();
    const body = quotationBody(quote.id, { idempotencyKey: randomUUID() });
    const first = await checkout(request(body));
    const sale = await first.json();
    expect((await voidSale(request({ reason: "Cancelled" }), params(sale.id))).status).toBe(200);
    const response = await checkout(request({ ...body, amountPaid: 150, actorName: "Forged" }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: sale.id, status: "VOIDED", amountPaid: 50 });
    expect(await logs()).toHaveLength(2);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: quote.items[0].materialId } })).stockQuantity).toBe(20);
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"])("audits %s installments with exact balances and payment references", async (method) => {
    const { sale } = await saleFixture();
    actorId = ids.EMPLOYEE;
    const response = await recordPayment(request({ paymentMethod: method, amount: 75 }), params(sale.id));
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.payment).toMatchObject({ paymentNumber: `PAY-${sale.invoiceNumber}-02`, amountApplied: 75, amountTendered: 75, changeDue: 0 });
    expect(result.sale).toMatchObject({ amountPaid: 125, remainingBalance: 75 });
    const [event] = await logs();
    expect(event).toMatchObject({ action: "SALE_PAYMENT_RECORDED", actorRole: "EMPLOYEE", eventKey: `sale:payment:${result.payment.id}` });
    expect(event.details).toMatchObject({ invoice: { id: sale.id, reference: sale.invoiceNumber, totalAmount: 200 },
      payment: { id: result.payment.id, reference: result.payment.paymentNumber, sequence: 2, method, amountApplied: 75 },
      before: { amountPaid: 50, remainingBalance: 150 }, after: { amountPaid: 125, remainingBalance: 75 } });
    expect(await newLogs()).toHaveLength(1);
  });

  it("caps a cash installment at the balance and preserves change on its receipt", async () => {
    const { sale } = await saleFixture();
    const response = await recordPayment(request({ paymentMethod: "CASH", amount: 200 }), params(sale.id));
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result.payment).toMatchObject({ amountApplied: 150, amountTendered: 200, changeDue: 50 });
    expect(result.sale).toMatchObject({ remainingBalance: 0, collectionState: "PAID" });
    expect((await logs())[0].details).toMatchObject({ payment: { amountApplied: 150, amountTendered: 200, changeDue: 50 }, after: { amountPaid: 200, remainingBalance: 0 } });
  });

  it("keeps decimal installment balances consistent with the actual money convention", async () => {
    const quote = await quotation(undefined, { totalAmount: 20.34 });
    await prisma.quotationItem.update({ where: { id: quote.items[0].id }, data: { unitPriceSnapshot: 10.17, subtotal: 20.34 } });
    const response = await checkout(request(quotationBody(quote.id, { amountPaid: 9.81 })));
    expect(response.status).toBe(201);
    const sale = await response.json();
    expect((await recordPayment(request({ paymentMethod: "CASH", amount: 10.17 }), params(sale.id))).status).toBe(201);
    expect((await recordPayment(request({ paymentMethod: "GCASH", amount: 0.36 }), params(sale.id))).status).toBe(201);
    const events = (await logs()).filter((event) => event.action === "SALE_PAYMENT_RECORDED").map((event) => event.details as AuditDetails<"SALE_PAYMENT_RECORDED">);
    expect(events[0]).toMatchObject({ before: { amountPaid: 9.81, remainingBalance: 10.53 }, after: { amountPaid: 19.98, remainingBalance: 0.36 } });
    expect(events[1]).toMatchObject({ before: { amountPaid: 19.98, remainingBalance: 0.36 }, after: { amountPaid: 20.34, remainingBalance: 0 } });
  });

  it.each(["subtotal", "total"])("rejects an unreconciled saved quotation %s without sale, stock or audit writes", async (changedField) => {
    const product = await material();
    const quote = await quotation([product.id]);
    if (changedField === "subtotal") {
      await prisma.quotationItem.update({ where: { id: quote.items[0].id }, data: { subtotal: 199.99 } });
    } else {
      const changed = await prisma.quotation.update({ where: { id: quote.id }, data: { totalAmount: 199.99 } });
      quotationVersions.set(quote.id, changed.updatedAt.toISOString());
    }
    const countBefore = await prisma.sale.count();
    const response = await checkout(request(quotationBody(quote.id, { amountPaid: 200, paymentOption: "FULL" })));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "INVALID_QUOTED_AMOUNT" });
    expect(await prisma.sale.count()).toBe(countBefore);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).toEqual(product);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("Approved");
    expect(await logs()).toHaveLength(0);
  });

  it("retains the original installment event when its key is replayed after a void", async () => {
    const { sale } = await saleFixture();
    const body = { paymentMethod: "CASH", amount: 75, idempotencyKey: randomUUID() };
    const first = await recordPayment(request(body), params(sale.id));
    const original = await first.json();
    await voidSale(request({ reason: "Cancelled" }), params(sale.id));
    const response = await recordPayment(request({ ...body, paymentMethod: "GCASH", amount: 100 }), params(sale.id));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ payment: original.payment, sale: { status: "VOIDED", amountPaid: 125 } });
    expect(await logs()).toHaveLength(2);
    expect((await logs()).find((event) => event.action === "SALE_PAYMENT_RECORDED")!.details).toMatchObject({ payment: { method: "CASH", amountApplied: 75 } });
  });

  it.each([false, true])("reuses installments without another event (concurrent=%s)", async (concurrent) => {
    const { sale } = await saleFixture();
    const body = { paymentMethod: "CASH", amount: 75, idempotencyKey: randomUUID() };
    const responses = concurrent ? await Promise.all([recordPayment(request(body), params(sale.id)), recordPayment(request(body), params(sale.id))]) :
      [await recordPayment(request(body), params(sale.id)), await recordPayment(request(body), params(sale.id))];
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect((await responses[0].json()).payment.id).toBe((await responses[1].json()).payment.id);
    expect(await logs()).toHaveLength(1);
    expect(await prisma.salePayment.count({ where: { saleId: sale.id } })).toBe(2);
  });

  it("serializes different installments with consecutive balance snapshots", async () => {
    const { sale } = await saleFixture();
    const responses = await Promise.all([50, 75].map((amount) => recordPayment(request({ paymentMethod: "CASH", amount, idempotencyKey: randomUUID() }), params(sale.id))));
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const events = (await logs()).map((event) => event.details as AuditDetails<"SALE_PAYMENT_RECORDED">).sort((a, b) => a.payment.sequence - b.payment.sequence);
    expect(events.map((event) => event.payment.sequence)).toEqual([2, 3]);
    expect(events[0].before.amountPaid).toBe(50);
    expect(events[1].before).toEqual(events[0].after);
    expect(events[1].after).toEqual({ amountPaid: 175, remainingBalance: 25 });
  });

  it("allows only one competing electronic balance settlement", async () => {
    const { sale } = await saleFixture();
    const responses = await Promise.all([1, 2].map(() => recordPayment(request({ paymentMethod: "GCASH", amount: 150 }), params(sale.id))));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await logs()).toHaveLength(1);
  });

  it.each([false, true])("rejects cross-sale payment-key reuse (concurrent=%s)", async (concurrent) => {
    const first = await saleFixture();
    const second = await saleFixture();
    const body = { paymentMethod: "CASH", amount: 25, idempotencyKey: randomUUID() };
    const responses = concurrent ? await Promise.all([recordPayment(request(body), params(first.sale.id)), recordPayment(request(body), params(second.sale.id))]) :
      [await recordPayment(request(body), params(first.sale.id)), await recordPayment(request(body), params(second.sale.id))];
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await logs()).toHaveLength(1);
    const sales = await prisma.sale.findMany({ where: { id: { in: [first.sale.id, second.sale.id] } } });
    expect(sales.map((sale) => sale.amountPaid).sort()).toEqual([50, 75]);
  });

  it.each(["OWNER", "ADMIN"] as const)("records one %s void with reason, state and unchanged payment history", async (role) => {
    const { sale, item, quote } = await saleFixture();
    const beforePayments = await prisma.salePayment.findMany({ where: { saleId: sale.id }, orderBy: { sequence: "asc" } });
    actorId = ids[role];
    const response = await voidSale(request({ reason: "  Customer cancelled  " }), params(sale.id));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ status: "VOIDED", voidReason: "Customer cancelled", amountPaid: 50, voidedBy: { userId: actorId } });
    expect(await prisma.salePayment.findMany({ where: { saleId: sale.id }, orderBy: { sequence: "asc" } })).toEqual(beforePayments);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote!.id } })).status).toBe("Converted to Sale");
    const [event] = await logs();
    expect(event).toMatchObject({ action: "SALE_VOIDED", actorRole: role, eventKey: `sale:void:${sale.id}` });
    expect(event.details).toMatchObject({ reason: "Customer cancelled", before: { status: "COMPLETED", amountPaid: 50, paymentCount: 1 },
      after: { status: "VOIDED", amountPaid: 50, paymentCount: 1 }, stockEffects: [{ materialId: item.id, oldQuantity: 18, newQuantity: 20, quantityDelta: 2 }] });
    expect(await logs()).toHaveLength(1);
  });

  it("restores only once under concurrent and subsequent void attempts", async () => {
    const { sale, item } = await saleFixture(false);
    const responses = await Promise.all([voidSale(request({ reason: "Cancelled" }), params(sale.id)), voidSale(request({ reason: "Cancelled again" }), params(sale.id))]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await voidSale(request({ reason: "Retry" }), params(sale.id))).status).toBe(409);
    expect(await logs()).toHaveLength(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(20);
  });

  it("serializes payment and void so a void snapshot preserves all committed payments", async () => {
    const { sale } = await saleFixture();
    const [paid, voided] = await Promise.all([recordPayment(request({ paymentMethod: "CASH", amount: 75 }), params(sale.id)), voidSale(request({ reason: "Cancelled" }), params(sale.id))]);
    expect([201, 409]).toContain(paid.status);
    expect(voided.status).toBe(200);
    const events = await logs();
    const payment = events.find((event) => event.action === "SALE_PAYMENT_RECORDED");
    expect(events.find((event) => event.action === "SALE_VOIDED")!.details).toMatchObject({
      before: { amountPaid: payment ? 125 : 50, paymentCount: payment ? 2 : 1 }, after: { amountPaid: payment ? 125 : 50, paymentCount: payment ? 2 : 1 } });
    expect(await prisma.salePayment.count({ where: { saleId: sale.id } })).toBe(payment ? 2 : 1);
  });

  it.each(["payment", "void"])("waits for the %s transaction before a competing sale mutation", async (first) => {
    const { sale } = await saleFixture();
    const hold = holdAtAudit(first === "payment" ? "SALE_PAYMENT_RECORDED" : "SALE_VOIDED");
    const pay = () => recordPayment(request({ paymentMethod: "CASH", amount: 75 }), params(sale.id));
    const cancel = () => voidSale(request({ reason: "Cancelled" }), params(sale.id));
    const pending = first === "payment" ? pay() : cancel();
    await hold.ready;
    const competing = first === "payment" ? cancel() : pay();
    try {
      if (process.env.SALES_TEST_SINGLE_CONNECTION !== "true") await waitForLock("%Sale%FOR UPDATE%");
    } finally { hold.release(); }
    expect((await pending).status).toBe(first === "payment" ? 201 : 200);
    expect((await competing).status).toBe(first === "payment" ? 200 : 409);
    const voided = (await logs()).find((event) => event.action === "SALE_VOIDED")!;
    expect(voided.details).toMatchObject({ before: { amountPaid: first === "payment" ? 125 : 50, paymentCount: first === "payment" ? 2 : 1 } });
  });

  it("serializes overlapping opposite-order voids with every restoration recorded", async () => {
    const first = await material();
    const second = await material();
    const checkouts = await Promise.all([[first, second], [second, first]].map((items) => checkout(request(direct(first.id, 1, {
      items: items.map(({ id }) => ({ materialId: id, quantity: 1 })),
    })))));
    const sales = await Promise.all(checkouts.map((response) => response.json()));
    await baseline();
    const responses = await Promise.all(sales.map((sale) => voidSale(request({ reason: "Cancelled" }), params(sale.id))));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    for (const id of [first.id, second.id]) {
      const changes = (await logs()).flatMap((event) => (event.details as AuditDetails<"SALE_VOIDED">).stockEffects).filter((effect) => effect.materialId === id).sort((a, b) => a.oldQuantity - b.oldQuantity);
      expect(changes.map((effect) => [effect.oldQuantity, effect.newQuantity])).toEqual([[18, 19], [19, 20]]);
    }
  });

  it("serializes concurrent direct deductions without losing stock or events", async () => {
    const item = await material({ stockQuantity: 3 });
    const responses = await Promise.all([checkout(request(direct(item.id, 2))), checkout(request(direct(item.id, 2)))]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 400]);
    expect(await logs()).toHaveLength(1);
    expect((await logs())[0].details).toMatchObject({ stockEffects: [{ oldQuantity: 3, newQuantity: 1 }] });
  });

  it("serializes overlapping opposite-order baskets without deadlocks", async () => {
    const first = await material();
    const second = await material();
    const bodies = [[first, second], [second, first]].map((items) => direct(first.id, 1, { items: items.map(({ id }) => ({ materialId: id, quantity: 1 })) }));
    expect((await Promise.all(bodies.map((body) => checkout(request(body))))).map((response) => response.status)).toEqual([201, 201]);
    const effects = (await logs()).map((event) => (event.details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects);
    for (const id of [first.id, second.id]) {
      const changes = effects.flat().filter((effect) => effect.materialId === id).sort((a, b) => b.oldQuantity - a.oldQuantity);
      expect(changes.map((effect) => [effect.oldQuantity, effect.newQuantity])).toEqual([[20, 19], [19, 18]]);
    }
  });

  it("serializes overlapping checkout and void stock changes", async () => {
    const { sale, item } = await saleFixture(false);
    const responses = await Promise.all([checkout(request(direct(item.id, 1))), voidSale(request({ reason: "Cancelled" }), params(sale.id))]);
    expect(responses.map((response) => response.status)).toEqual([201, 200]);
    const changes = (await logs()).map((event) => (event.details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects[0]);
    expect(changes[0].oldQuantity).toBe(18);
    expect(changes[1].oldQuantity).toBe(changes[0].newQuantity);
    expect(changes[1].newQuantity).toBe(19);
  });

  it("serializes manual adjustments and automatic checkout with truthful effects", async () => {
    const item = await material();
    const responses = await Promise.all([checkout(request(direct(item.id))), adjustStock(request({ quantityDelta: 5, reasonCode: "STOCK_RECEIVED" }), params(item.id))]);
    expect(responses.map((response) => response.status)).toEqual([201, 200]);
    const automatic = ((await logs())[0].details as AuditDetails<"SALE_CHECKED_OUT">).stockEffects[0];
    const manual = (await newLogs()).find((event) => event.action === "STOCK_ADJUSTED")!.details as AuditDetails<"STOCK_ADJUSTED">;
    expect([automatic.oldQuantity, manual.oldQuantity].sort((a, b) => a - b)).toEqual(automatic.oldQuantity === 20 ? [18, 20] : [20, 25]);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity).toBe(23);
  });

  it.each(["checkout", "void"])("reloads stock/fulfillment after a concurrent SQL write before %s", async (path) => {
    const fixture = path === "void" ? await saleFixture(false) : { item: await material(), sale: null };
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Material" SET "stockQuantity" = 30, "pricePerMeter" = 150 WHERE id = $1', [fixture.item.id]);
      const pending = path === "checkout" ? checkout(request(direct(fixture.item.id))) : voidSale(request({ reason: "Cancelled" }), params(fixture.sale!.id));
      try { await waitForLock("%Material%FOR UPDATE%"); } finally { await connection.query("COMMIT"); }
      expect((await pending).status).toBe(path === "checkout" ? 201 : 200);
      expect((await logs())[0].details).toMatchObject({ stockEffects: [{ oldQuantity: 30, newQuantity: path === "checkout" ? 28 : 32 }] });
      if (path === "checkout") expect((await logs())[0].details).toMatchObject({ sale: { totalAmount: 300, itemsPreview: [{ priceSold: 150 }] } });
    } finally { await connection.query("ROLLBACK"); connection.release(); }
  });

  it("observes an archive committed while checkout waits for its quotation lock", async () => {
    const quote = await quotation();
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Quotation" SET "archivedAt" = NOW() WHERE id = $1', [quote.id]);
      const pending = checkout(request(quotationBody(quote.id)));
      try { await waitForLock("%Quotation%FOR UPDATE%"); } finally { await connection.query("COMMIT"); }
      expect((await pending).status).toBe(409);
      expect(await logs()).toHaveLength(0);
      expect(await prisma.sale.count({ where: { quotationId: quote.id } })).toBe(0);
    } finally { await connection.query("ROLLBACK"); connection.release(); }
  });

  it("prevents stale quotation decisions after a committed conversion", async () => {
    const quote = await quotation();
    expect((await checkout(request(quotationBody(quote.id)))).status).toBe(201);
    expect((await editQuotation(request({ status: "Pending", expectedUpdatedAt: quote.updatedAt.toISOString() }, "PUT"), params(quote.id))).status).toBe(409);
    expect(await logs()).toHaveLength(1);
  });

  it("has truthful conversion/archive outcomes when the two race", async () => {
    const quote = await quotation();
    const responses = await Promise.all([checkout(request(quotationBody(quote.id))), archiveQuotation(request({ expectedUpdatedAt: quote.updatedAt.toISOString() }), params(quote.id))]);
    expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([Math.min(responses[0].status, responses[1].status), 409]);
    const converted = responses[0].status === 201;
    expect(responses[converted ? 0 : 1].status).toBe(converted ? 201 : 200);
    expect(await logs()).toHaveLength(converted ? 1 : 0);
  });

  it.each(["direct", "quotation", "payment", "void"])("rolls back every %s mutation on a real SQL audit failure and permits retry", async (path) => {
    const fixture = path === "payment" || path === "void" ? await saleFixture() : null;
    const item = fixture?.item ?? await material();
    const quote = path === "quotation" ? await quotation([item.id]) : null;
    const beforeItem = await prisma.material.findUniqueOrThrow({ where: { id: item.id } });
    const beforeQuote = quote ?? fixture?.quote;
    const beforeQuoteRecord = beforeQuote ? await prisma.quotation.findUniqueOrThrow({ where: { id: beforeQuote.id } }) : null;
    const body = path === "quotation" ? quotationBody(quote!.id, { idempotencyKey: randomUUID() }) : direct(item.id);
    const paymentBody = { paymentMethod: "CASH", amount: 75, idempotencyKey: randomUUID() };
    const mutate = () => path === "direct" || path === "quotation" ? checkout(request(body)) : path === "payment" ?
      recordPayment(request(paymentBody), params(fixture!.sale.id)) : voidSale(request({ reason: "Correction" }), params(fixture!.sale.id));
    await rejectAudit();
    const response = await mutate();
    expect(response.status).toBe(500);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: item.id } })).toEqual(beforeItem);
    if (beforeQuoteRecord) expect(await prisma.quotation.findUniqueOrThrow({ where: { id: beforeQuoteRecord.id } })).toEqual(beforeQuoteRecord);
    if (fixture) expect(await prisma.sale.findUniqueOrThrow({ where: { id: fixture.sale.id }, include: saleDetailInclude })).toEqual(fixture.sale);
    else expect(await prisma.sale.count({ where: quote ? { quotationId: quote.id } : { items: { some: { materialId: item.id } } } })).toBe(0);
    expect(await logs()).toHaveLength(0);
    auditWrite.mockImplementation(actualWrite);
    expect((await mutate()).status).toBe(path === "void" ? 200 : 201);
    expect(await logs()).toHaveLength(1);
  });

  it("rolls back business writes even when the audit was inserted before an application error", async () => {
    const quote = await quotation();
    auditWrite.mockImplementationOnce(async (tx, event) => { await actualWrite(tx, event); throw new Error("after-insert fixture"); });
    expect((await checkout(request(quotationBody(quote.id)))).status).toBe(500);
    expect(await logs()).toHaveLength(0);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("Approved");
    expect((await prisma.material.findUniqueOrThrow({ where: { id: quote.items[0].materialId } })).stockQuantity).toBe(20);
  });

  it("rolls back all material restorations and retained payments when void auditing fails", async () => {
    const first = await material();
    const second = await material();
    const quoted = await quotation([first.id, second.id]);
    const response = await checkout(request(quotationBody(quoted.id, { amountPaid: 100 })));
    const saved = await response.json();
    await baseline();
    const before = await prisma.sale.findUniqueOrThrow({ where: { id: saved.id }, include: saleDetailInclude });
    await rejectAudit();
    expect((await voidSale(request({ reason: "Correction" }), params(saved.id))).status).toBe(500);
    for (const id of [first.id, second.id]) expect((await prisma.material.findUniqueOrThrow({ where: { id } })).stockQuantity).toBe(18);
    expect(await prisma.sale.findUniqueOrThrow({ where: { id: saved.id }, include: saleDetailInclude })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("rejects an insufficient second material before deducting any stock", async () => {
    const first = await material();
    const second = await material({ stockQuantity: 0 });
    expect((await checkout(request(direct(first.id, 1, { items: [{ materialId: first.id, quantity: 1 }, { materialId: second.id, quantity: 1 }] })))).status).toBe(400);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: first.id } })).stockQuantity).toBe(20);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["Pending", "Rejected", "Converted to Sale"])("does not record checkout of a %s quotation", async (status) => {
    const quote = await quotation(undefined, { status });
    expect((await checkout(request(quotationBody(quote.id)))).status).toBe(409);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["below-minimum", "missing-price", "unavailable", "archived"])("keeps failed %s quotation checkout quiet and unchanged", async (path) => {
    const quote = await quotation(undefined, path === "archived" ? { archivedAt: new Date() } : {});
    if (path === "missing-price") await prisma.quotationItem.update({ where: { id: quote.items[0].id }, data: { unitPriceSnapshot: null } });
    if (path === "unavailable") await prisma.material.update({ where: { id: quote.items[0].materialId }, data: { availability: "UNAVAILABLE" } });
    const response = await checkout(request(quotationBody(quote.id, path === "below-minimum" ? { amountPaid: 49 } : {})));
    expect([400, 409]).toContain(response.status);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("Approved");
    expect(await logs()).toHaveLength(0);
  });

  it.each(["direct", "voided", "full", "overpayment"])("does not record an invalid %s installment", async (path) => {
    const { sale } = await saleFixture(path !== "direct");
    if (path === "voided") await prisma.sale.update({ where: { id: sale.id }, data: { status: "VOIDED" } });
    if (path === "full") await prisma.sale.update({ where: { id: sale.id }, data: { amountPaid: 200 } });
    expect([400, 409]).toContain((await recordPayment(request({ paymentMethod: "GCASH", amount: path === "overpayment" ? 151 : 50 }), params(sale.id))).status);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["checkout", "payment", "void"])("rejects malformed/cross-origin %s requests without event noise", async (path) => {
    const mutate = (body: Request) => path === "checkout" ? checkout(body) : path === "payment" ? recordPayment(body, params("missing")) : voidSale(body, params("missing"));
    const malformed = new Request("http://local/api/sales", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: "{" });
    expect((await mutate(malformed)).status).toBe(400);
    const foreign = new Request("http://local/api/sales", { method: "POST", headers: { Origin: "http://foreign", "Content-Type": "application/json" }, body: "{}" });
    expect((await mutate(foreign)).status).toBe(403);
    expect(await newLogs()).toHaveLength(0);
  });

  it.each(["checkout", "payment", "void"])("records genuine unauthenticated %s denials", async (path) => {
    authorize.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
    const response = path === "checkout" ? await checkout(request({})) : path === "payment" ? await recordPayment(request({}), params("missing")) : await voidSale(request({}), params("missing"));
    expect(response.status).toBe(401);
    expect((await newLogs())[0]).toMatchObject({ action: "SECURITY_ACTION_DENIED", outcome: "BLOCKED", actorType: "UNAUTHENTICATED" });
    expect(await logs()).toHaveLength(0);
  });

  it("denies an Employee void before mutation, even if denial auditing is unavailable", async () => {
    const { sale } = await saleFixture();
    actorId = ids.EMPLOYEE;
    auditWrite.mockRejectedValue(new Error("denial-audit-unavailable"));
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await voidSale(request({ reason: "Forbidden" }), params(sale.id))).status).toBe(403);
      expect(await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude })).toEqual(sale);
      expect(diagnostic).toHaveBeenCalledWith("[audit] Security denial could not be recorded.");
    } finally { diagnostic.mockRestore(); }
  });

  it.each(["checkout", "payment", "void"])("rechecks locked disabled/pending actors for %s", async (path) => {
    const { sale, item } = await saleFixture();
    await prisma.userProfile.update({ where: { userId: actorId }, data: { isActive: false } });
    await baseline();
    const mutate = () => path === "checkout" ? processSaleCheckout(direct(item.id), { userId: actorId }) : path === "payment" ?
      processSalePayment(sale.id, { paymentMethod: "CASH", amount: 50, idempotencyKey: null }, { userId: actorId }) : processSaleVoid(sale.id, { userId: actorId }, "Denied");
    await expect(mutate()).rejects.toThrow("no longer has permission");
    expect(await logs()).toHaveLength(0);
    expect((await newLogs())[0]).toMatchObject({ action: "SECURITY_ACTION_DENIED", details: { reasonCode: "ACCOUNT_DISABLED" } });
    await prisma.userProfile.update({ where: { userId: actorId }, data: { isActive: true, authSyncPending: true } });
    await expect(mutate()).rejects.toThrow("no longer has permission");
  });

  it("rechecks the current role inside void rather than trusting route-time authorization", async () => {
    const { sale } = await saleFixture();
    await prisma.userProfile.update({ where: { userId: actorId }, data: { role: "EMPLOYEE" } });
    await expect(processSaleVoid(sale.id, { userId: actorId }, "Denied")).rejects.toThrow("no longer has permission");
    expect(await logs()).toHaveLength(0);
    expect((await newLogs()).some((event) => event.action === "SECURITY_ACTION_DENIED")).toBe(true);
  });

  it("holds event-time actor names/roles through a concurrent profile change", async () => {
    const item = await material();
    const hold = holdAtAudit("SALE_CHECKED_OUT");
    const pending = checkout(request(direct(item.id)));
    await hold.ready;
    const change = pool.query('UPDATE public."UserProfile" SET "displayName" = $1, role = \'EMPLOYEE\' WHERE "userId" = $2', ["Later name", actorId]);
    try { await waitForLock("%UPDATE%UserProfile%"); } finally { hold.release(); }
    expect((await pending).status).toBe(201);
    await change;
    expect((await logs())[0]).toMatchObject({ actorName: "Sales ADMIN", actorRole: "ADMIN" });
  });

  it("retains event and receipt snapshots after catalog, customer and actor edits", async () => {
    const { sale, item } = await saleFixture(false);
    const beforePayments = await prisma.salePayment.findMany({ where: { saleId: sale.id }, orderBy: { sequence: "asc" } });
    const row = await prisma.accountChangeLog.findUniqueOrThrow({ where: { eventKey: `sale:checkout:${sale.id}` } });
    const original = readAuditEvent(row);
    await prisma.material.update({ where: { id: item.id }, data: { name: "Changed product", sku: `CHANGED-${randomUUID()}`, unitType: "BOX", pricePerMeter: 900 } });
    await prisma.sale.update({ where: { id: sale.id }, data: { customerName: "Changed customer" } });
    await prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Changed actor", role: "EMPLOYEE" } });
    expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: row.id } }))).toEqual(original);
    const receipt = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    expect(receipt.items).toEqual(sale.items);
    expect(await prisma.salePayment.findMany({ where: { saleId: sale.id }, orderBy: { sequence: "asc" } })).toEqual(beforePayments);
    expect(saleSnapshot(receipt).itemsDigest).toBe((row.details as AuditDetails<"SALE_CHECKED_OUT">).sale.itemsDigest);
  });

  it("keeps payment and void snapshots immutable after live record changes and deletion", async () => {
    const { sale, quote, item } = await saleFixture();
    await recordPayment(request({ paymentMethod: "CASH", amount: 75 }), params(sale.id));
    await voidSale(request({ reason: "Original reason" }), params(sale.id));
    const events = await logs();
    const originals = events.map(readAuditEvent);
    await prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Changed actor", role: "EMPLOYEE" } });
    await prisma.salePayment.deleteMany({ where: { saleId: sale.id } });
    await prisma.sale.delete({ where: { id: sale.id } });
    await expect(prisma.quotation.delete({ where: { id: quote!.id } })).rejects.toThrow();
    await prisma.material.update({ where: { id: item.id }, data: { name: "Changed retained material" } });
    for (const original of originals) expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: original.id } }))).toEqual(original);
    expect(originals.find((event) => event.action === "SALE_VOIDED")!.details).toMatchObject({ reason: "Original reason", stockEffects: [{ materialName: "Original hardware" }] });
  });

  it("fingerprints commercial lines beyond the three-row preview", async () => {
    const item = await material();
    const response = await checkout(request(direct(item.id, 1, { items: Array.from({ length: 4 }, () => ({ materialId: item.id, quantity: 1 })) })));
    const saved = await response.json();
    const before = await prisma.sale.findUniqueOrThrow({ where: { id: saved.id }, include: saleDetailInclude });
    const original = saleSnapshot(before);
    await prisma.saleItem.update({ where: { id: before.items[3].id }, data: { subtotal: 150, priceSold: 150 } });
    const after = saleSnapshot(await prisma.sale.findUniqueOrThrow({ where: { id: saved.id }, include: saleDetailInclude }));
    expect(after.itemsPreview).toEqual(original.itemsPreview);
    expect(after.itemsDigest).not.toBe(original.itemsDigest);
    expect((await logs())[0].details).toMatchObject({ sale: { itemsDigest: original.itemsDigest, itemCount: 4 } });
  });

  it("keeps a deleted business target readable without live relation lookups", async () => {
    const { sale, item } = await saleFixture(false);
    const row = await prisma.accountChangeLog.findUniqueOrThrow({ where: { eventKey: `sale:checkout:${sale.id}` } });
    await prisma.salePayment.deleteMany({ where: { saleId: sale.id } });
    await prisma.sale.delete({ where: { id: sale.id } });
    await prisma.material.delete({ where: { id: item.id } });
    const detail = await getAuditLog(prisma, ids.ADMIN, row.id);
    expect(detail).toMatchObject({ event: { target: { id: sale.id, reference: sale.invoiceNumber, name: "Original customer" }, details: { stockEffects: [{ materialName: "Original hardware" }] } } });
  });

  it("makes all three business actions visible to Admin and excludes Employee readers", async () => {
    actorId = ids.OWNER;
    const { sale } = await saleFixture();
    await recordPayment(request({ paymentMethod: "CASH", amount: 75 }), params(sale.id));
    await voidSale(request({ reason: "Cancelled" }), params(sale.id));
    const events = await prisma.accountChangeLog.findMany({ where: { targetId: sale.id, group: "SALES" } });
    expect(events).toHaveLength(3);
    for (const event of events) expect((await getAuditLog(prisma, ids.ADMIN, event.id))?.event.action).toBe(event.action);
    const listing = await listAuditLogs(prisma, ids.ADMIN, parseAuditLogQuery(new URLSearchParams({ q: sale.invoiceNumber })));
    expect(listing.totalCount).toBe(3);
    await expect(getAuditLog(prisma, ids.EMPLOYEE, events[0].id)).rejects.toMatchObject({ status: 403 });
  });

  it.each(["target", "key", "direction", "quantity", "duplicate", "payment", "balance", "source", "secret"])("rejects inconsistent %s sale payloads in TypeScript and SQL", async (field) => {
    const { sale } = await saleFixture(false);
    const row = await prisma.accountChangeLog.findUniqueOrThrow({ where: { eventKey: `sale:checkout:${sale.id}` } });
    const event: Record<string, unknown> = { action: "SALE_CHECKED_OUT", actor: { type: "USER", id: row.actorId, name: row.actorName, role: row.actorRole },
      target: { type: "SALE", id: sale.id, reference: sale.invoiceNumber, name: "Original customer" }, source: "APP", outcome: "SUCCESS", eventKey: row.eventKey,
      details: structuredClone(row.details) };
    const details = event.details as AuditDetails<"SALE_CHECKED_OUT">;
    if (field === "target") event.target = { type: "SALE", id: "wrong", reference: sale.invoiceNumber, name: "Original customer" };
    if (field === "key") event.eventKey = "untrusted-key";
    if (field === "direction") details.stockEffects[0] = { ...details.stockEffects[0], quantityDelta: 2 };
    if (field === "quantity") details.stockEffects[0] = { ...details.stockEffects[0], newQuantity: 17 };
    if (field === "duplicate") details.stockEffects.push({ ...details.stockEffects[0] });
    if (field === "payment") Object.assign(details, { initialPayment: { ...details.initialPayment, changeDue: 0 } });
    if (field === "balance") Object.assign(details, { sale: { ...details.sale, remainingBalance: 1 } });
    if (field === "source") event.outcome = "UNKNOWN";
    if (field === "secret") event.details = { ...details, password: "excluded-secret" };
    expect(() => validateAuditEvent(event)).toThrow("Invalid audit event payload.");
    await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(event)}::jsonb)`).rejects.toThrow();
  });

  it("rejects oversized closed sale details at both persistence boundaries", async () => {
    const { sale } = await saleFixture(false);
    const row = await prisma.accountChangeLog.findUniqueOrThrow({ where: { eventKey: `sale:checkout:${sale.id}` } });
    const details = structuredClone(row.details) as AuditDetails<"SALE_CHECKED_OUT">;
    Object.assign(details, { stockEffects: Array.from({ length: 750 }, (_, index) => ({ ...details.stockEffects[0], materialId: `material-${index}`, materialName: "界".repeat(100) })) });
    const event = { action: "SALE_CHECKED_OUT", actor: { type: "USER", id: row.actorId, name: row.actorName, role: row.actorRole },
      target: { type: "SALE", id: sale.id, reference: sale.invoiceNumber, name: "Original customer" }, source: "APP", outcome: "SUCCESS", eventKey: row.eventKey, details };
    expect(Buffer.byteLength(JSON.stringify(details), "utf8")).toBeGreaterThan(262144);
    expect(() => validateAuditEvent(event)).toThrow("Invalid audit event payload.");
    await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(event)}::jsonb)`).rejects.toThrow();
  });

  it("keeps reads and harmless validation quiet and fixes audit diagnostics", async () => {
    await checkout(request({ items: [], paymentMethod: "CASH", amountPaid: 100 }));
    await recordPayment(request({ paymentMethod: "CASH", amount: -1 }), params("missing"));
    await voidSale(request({ reason: "\u0000" }), params("missing"));
    expect(await newLogs()).toHaveLength(0);
    expect((await history(new Request("http://local/api/sales"))).status).toBe(200);
    expect(await newLogs()).toHaveLength(0);
    const item = await material();
    await rejectAudit();
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await checkout(request(direct(item.id)));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "Failed to complete the sale." });
      expect(diagnostic).toHaveBeenCalledWith("[sales] Checkout transaction unavailable.");
    } finally { diagnostic.mockRestore(); }
  });
  it.each(["STOCKED", "MADE_TO_ORDER", "MIXED"])("collects direct deposits and concurrent balances without extra stock movements: %s", async (source) => {
    const stocked = await material();
    const supplier = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage: 1, fulfillmentMode: "MADE_TO_ORDER", pricePerMeter: 350, allowedColors: ["Red"] });
    const cuts = [{ sheetCount: 10, length: 4.5, lengthUnit: "METER" }, { sheetCount: 6, length: 3, lengthUnit: "METER" }];
    const items = [
      ...(source !== "MADE_TO_ORDER" ? [{ materialId: stocked.id, quantity: 2 }] : []),
      ...(source !== "STOCKED" ? [{ materialId: supplier.id, selectedColor: "Red", roofingCuts: cuts }] : []),
    ];
    const total = (source !== "MADE_TO_ORDER" ? 200 : 0) + (source !== "STOCKED" ? 22050 : 0);
    const body = direct(stocked.id, 2, { paymentOption: "DEPOSIT", paymentMethod: "GCASH", amountPaid: total * 0.25, items, idempotencyKey: randomUUID() });
    const responses = await Promise.all([checkout(request(body)), checkout(request(body))]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const [sale, replay] = await Promise.all(responses.map((response) => response.json()));
    expect(sale.id).toBe(replay.id);
    expect(sale.quotationId).toBeNull();
    const openInvoices = await (await outstandingSales(new Request(`http://local/api/sales/outstanding?q=${encodeURIComponent(sale.invoiceNumber)}`))).json();
    expect(openInvoices.items).toEqual([expect.objectContaining({ id: sale.id, quotationId: null, remainingBalance: total * 0.75 })]);
    expect(sale.paymentTermsSnapshot).toEqual({ initialPaymentPercent: 25, balanceDueDays: 30 });
    if (source !== "STOCKED") expect(sale.items.find((item: { materialId: string }) => item.materialId === supplier.id)).toMatchObject({ quantity: 63, subtotal: 22050, roofSheetSnapshot: { totalSheetCount: 16 } });
    expect(await logs()).toHaveLength(1);
    const beforeStock = await prisma.material.findMany({ where: { id: { in: [stocked.id, supplier.id] } } });
    expect(beforeStock.find((item) => item.id === stocked.id)?.stockQuantity).toBe(source === "MADE_TO_ORDER" ? 20 : 18);
    expect(beforeStock.find((item) => item.id === supplier.id)?.stockQuantity).toBe(20);
    const remaining = total * 0.75;
    const payments = await Promise.all([recordPayment(request({ paymentMethod: "CASH", amount: remaining / 3, idempotencyKey: randomUUID() }), params(sale.id)), recordPayment(request({ paymentMethod: "CASH", amount: remaining * 2 / 3, idempotencyKey: randomUUID() }), params(sale.id))]);
    expect(payments.map((response) => response.status)).toEqual([201, 201]);
    expect((await (await outstandingSales(new Request(`http://local/api/sales/outstanding?q=${encodeURIComponent(sale.invoiceNumber)}`))).json()).items).toEqual([]);
    const settled = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleDetailInclude });
    expect(settled.amountPaid).toBe(total);
    expect(settled.paymentDueAt?.toISOString()).toBe(sale.paymentDueAt);
    expect(settled.payments).toHaveLength(3);
    expect(await prisma.material.findMany({ where: { id: { in: [stocked.id, supplier.id] } } })).toEqual(beforeStock);
    expect(await logs()).toHaveLength(3);
  });

  it("rejects a changed direct checkout fingerprint without duplicate stock, payments or audits", async () => {
    const product = await material();
    const key = randomUUID();
    const body = direct(product.id, 2, { idempotencyKey: key, paymentOption: "DEPOSIT", amountPaid: 50 });
    const first = await checkout(request(body));
    const sale = await first.json();
    expect(first.status).toBe(201);
    expect((await checkout(request({ ...body, amountPaid: 100 }))).status).toBe(409);
    expect(await prisma.sale.count({ where: { checkoutKey: key } })).toBe(1);
    expect(await prisma.salePayment.count({ where: { saleId: sale.id } })).toBe(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(18);
    expect(await logs()).toHaveLength(1);
  });

  it("rolls back a failed direct checkout and safely retries the same key", async () => {
    const product = await material();
    const key = randomUUID();
    const body = direct(product.id, 2, { idempotencyKey: key, paymentOption: "DEPOSIT", amountPaid: 50 });
    await rejectAudit();
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
    try { expect((await checkout(request(body))).status).toBe(500); } finally { diagnostic.mockRestore(); }
    expect(await prisma.sale.count({ where: { checkoutKey: key } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
    expect(await logs()).toHaveLength(0);
    auditWrite.mockImplementation(actualWrite);
    expect((await checkout(request(body))).status).toBe(201);
    expect((await checkout(request(body))).status).toBe(201);
    expect(await logs()).toHaveLength(1);
  });

  it("collects a legacy direct invoice without retroactive customer contact or terms", async () => {
    const sale = await prisma.sale.create({ data: { invoiceNumber: `INV-LEGACY-${randomUUID()}`, customerName: "Walk-in Customer", totalAmount: 100, amountPaid: 25 } });
    await prisma.salePayment.create({ data: { saleId: sale.id, paymentNumber: `PAY-${sale.invoiceNumber}-01`, sequence: 1, paymentMethod: "CASH", amountApplied: 25, amountTendered: 25, changeDue: 0, paidAt: sale.createdAt } });
    await processSalePayment(sale.id, { paymentMethod: "GCASH", amount: 75, idempotencyKey: null }, { userId: actorId });
    const updated = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(updated.customerPhone).toBeNull();
    expect(updated.paymentDueAt).toBeNull();
    expect(updated.amountPaid).toBe(100);
  });

  it("keeps supplier sourcing after catalog edits and restores no supplier quantities on void", async () => {
    const product = await material({ fulfillmentMode: "MADE_TO_ORDER" });
    const response = await checkout(request(direct(product.id, 2, { paymentOption: "DEPOSIT", amountPaid: 50 })));
    const sale = await response.json();
    expect(response.status).toBe(201);
    await prisma.material.update({ where: { id: product.id }, data: { fulfillmentMode: "STOCKED" } });
    expect((await voidSale(request({ reason: "Cancelled" }), params(sale.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
    expect((await recordPayment(request({ paymentMethod: "GCASH", amount: 150 }), params(sale.id))).status).toBe(409);
  });

  it.each(["clientName", "items"])("requires revision for accepted quotation %s changes atomically", async (field) => {
    const product = await material();
    const quote = await quotation([product.id], { calculationSnapshot: Prisma.JsonNull });
    const body = quotationBody(quote.id, { amountPaid: 100, paymentOption: "FULL" });
    const edit = await editQuotation(request({ expectedUpdatedAt: quote.updatedAt.toISOString(),
      ...(field === "clientName" ? { clientName: "Updated buyer" } : { items: [{ materialId: product.id, quantity: 4 }] }) }, "PUT"), params(quote.id));
    expect(edit.status).toBe(400);
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } })).updatedAt).toEqual(quote.updatedAt);
    // A later lifecycle change still invalidates an in-flight checkout version.
    await prisma.quotation.update({ where: { id: quote.id }, data: { updatedAt: new Date(quote.updatedAt.getTime() + 1) } });
    await baseline();
    const response = await checkout(request(body));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "QUOTATION_CHANGED" });
    expect(await prisma.sale.count({ where: { quotationId: quote.id } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["direct", "quotation"])("replays older committed %s requests before new metadata requirements", async (mode) => {
    const product = await material();
    const quote = mode === "quotation" ? await quotation([product.id]) : null;
    const key = randomUUID();
    const body = quote ? quotationBody(quote.id, { idempotencyKey: key }) : direct(product.id, 1, { idempotencyKey: key });
    if (quote) {
      const { expectedUpdatedAt: _version, ...legacy } = body as Record<string, unknown>;
      void _version;
      // Seed the pre-release committed identity without invoking fresh checkout.
      const existing = await prisma.sale.create({ data: { quotationId: quote.id, invoiceNumber: `INV-OLD-${randomUUID()}`, customerName: "Legacy", totalAmount: 200, amountPaid: 50,
        payments: { create: { sequence: 1, paymentNumber: `PAY-${randomUUID()}`, paymentMethod: "CASH", changeDue: 0, amountApplied: 50, amountTendered: 50, paidAt: new Date(), idempotencyKey: key } } } });
      expect((await checkout(request(legacy))).status).toBe(201);
      expect(await prisma.sale.count({ where: { quotationId: quote.id } })).toBe(1);
      expect(existing.quotationId).toBe(quote.id);
    } else {
      const legacy = { ...body, items: [{ materialId: product.id, quantity: 1 }] };
      const { parseSaleCheckoutRequest } = await import("./checkout");
      const { createHash } = await import("node:crypto");
      const fingerprint = createHash("sha256").update(JSON.stringify(parseSaleCheckoutRequest(legacy))).digest("hex");
      await prisma.sale.create({ data: { invoiceNumber: `INV-OLD-${randomUUID()}`, customerName: "Legacy", totalAmount: 100,
        checkoutKey: key, checkoutFingerprint: fingerprint, createdByUserId: actorId } });
      const raw = new Request("http://local/api/sales", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: JSON.stringify(legacy) });
      expect((await checkout(raw)).status).toBe(201);
    }
    expect(await logs()).toHaveLength(0);
  });

  it("recovers the original checkout receipt after a later collection", async () => {
    const product = await material();
    const quote = await quotation([product.id]);
    const body = quotationBody(quote.id, { idempotencyKey: randomUUID(), amountPaid: 50 });
    const original = await (await checkout(request(body))).json();
    actorId = ids.EMPLOYEE;
    expect((await recordPayment(request({ paymentMethod: "GCASH", amount: 100 }), params(original.id))).status).toBe(201);
    actorId = ids.ADMIN;
    const recovered = await (await checkout(request(body))).json();
    expect(toPaymentReceiptFromCompletedSale(recovered)).toMatchObject({ paymentNumber: original.payments[0].paymentNumber,
      staffName: "Sales ADMIN", paidAt: original.payments[0].paidAt, paymentMethod: "CASH", amountApplied: 50, amountTendered: 50, changeDue: 0,
      cumulativePaid: 150, remainingBalance: 50 });
    expect(await prisma.salePayment.count({ where: { saleId: original.id } })).toBe(2);
    expect(await logs()).toHaveLength(2);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(18);
  });

  it.each(["direct", "quotation"])("rolls back invoice collisions and retries %s checkout with the same identity", async (mode) => {
    const occupied = `INV-COLLISION-${randomUUID()}`;
    await prisma.sale.create({ data: { invoiceNumber: occupied, customerName: "Occupied", totalAmount: 100 } });
    const product = await material();
    const quote = mode === "quotation" ? await quotation([product.id]) : null;
    const key = randomUUID();
    const body = quote ? quotationBody(quote.id, { idempotencyKey: key }) : direct(product.id, 2, { idempotencyKey: key });
    invoiceNumber.mockReturnValueOnce(occupied).mockReturnValueOnce(occupied).mockReturnValueOnce(`INV-RETRY-${randomUUID()}`);
    const response = await checkout(request(body));
    expect(response.status).toBe(201);
    expect(invoiceNumber).toHaveBeenCalledTimes(3);
    expect(new Set(invoiceNumber.mock.calls.map(([now]) => now.toISOString())).size).toBe(1);
    const sale = await response.json();
    expect((await checkout(request(body))).status).toBe(201);
    expect(invoiceNumber).toHaveBeenCalledTimes(3);
    expect(await prisma.salePayment.count({ where: { saleId: sale.id } })).toBe(1);
    expect(await logs()).toHaveLength(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(18);
  });

  it.each(["direct", "quotation"])("returns recoverable 503 after three %s invoice collisions", async (mode) => {
    const occupied = `INV-COLLISION-${randomUUID()}`;
    await prisma.sale.create({ data: { invoiceNumber: occupied, customerName: "Occupied", totalAmount: 100 } });
    const product = await material();
    const quote = mode === "quotation" ? await quotation([product.id]) : null;
    const body = quote ? quotationBody(quote.id, { idempotencyKey: randomUUID() }) : direct(product.id, 2, { idempotencyKey: randomUUID() });
    invoiceNumber.mockReturnValue(occupied);
    const response = await checkout(request(body));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "CHECKOUT_TEMPORARILY_UNAVAILABLE" });
    expect(invoiceNumber).toHaveBeenCalledTimes(3);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
    if (quote) expect((await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } })).status).toBe("Approved");
    expect(await logs()).toHaveLength(0);
    invoiceNumber.mockImplementation(() => `INV-RECOVER-${randomUUID()}`);
    expect((await checkout(request(body))).status).toBe(201);
    expect(await logs()).toHaveLength(1);
  });

  it("identifies unique constraints without guessing unrelated conflicts", () => {
    expect(uniqueConstraintIncludes({ code: "P2002", meta: { target: ["invoiceNumber"] } }, "invoiceNumber")).toBe(true);
    expect(uniqueConstraintIncludes({ code: "P2002", meta: { target: ["quotationId"] } }, "invoiceNumber")).toBe(false);
    expect(uniqueConstraintIncludes({ code: "P2002", meta: { target: ["idempotencyKey"] } }, "quotationId")).toBe(false);
  });

  it.each(["direct", "quotation"])("blocks fresh legacy %s requests while retaining pending-key replay compatibility", async (mode) => {
    const product = await material();
    const quote = mode === "quotation" ? await quotation([product.id]) : null;
    const body = quote ? { quotationId: quote.id, paymentMethod: "CASH", amountPaid: 200 } : { paymentMethod: "CASH", amountPaid: 100, items: [{ materialId: product.id, quantity: 1 }] };
    await expect(processSaleCheckout(body, { userId: actorId })).rejects.toMatchObject({ code: "CHECKOUT_RELOAD_REQUIRED", status: 409 });
    expect(await logs()).toHaveLength(0);
  });

  it("rejects fractional legacy piece repricing and saved piece conversion", async () => {
    const product = await material();
    const quote = await quotation([product.id], { calculationSnapshot: Prisma.JsonNull });
    const response = await editQuotation(request({ expectedUpdatedAt: quote.updatedAt.toISOString(), items: [{ materialId: product.id, quantity: 0.5 }] }, "PUT"), params(quote.id));
    expect(response.status).toBe(400);
    await prisma.quotationItem.update({ where: { id: quote.items[0].id }, data: { quantity: 0.5 } });
    const rejected = await checkout(request(quotationBody(quote.id, { amountPaid: 50 })));
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: "INVALID_QUOTED_QUANTITY" });
    expect(await logs()).toHaveLength(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity).toBe(20);
  });

});
