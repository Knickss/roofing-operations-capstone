import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { hasRequiredRole, type Role } from "@/lib/auth/policy";

const { authorized } = vi.hoisted(() => ({ authorized: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorized, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/security-audit", () => ({ requireSecurityActor: authorized, recordSecurityDenied: vi.fn() }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.BUSINESS_SETTINGS_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !(/^\/roofing_(?:settings|quotation)_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Settings tests require an isolated local review or CI database.");
  }
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString })) }) };
});

import { prisma } from "@/lib/prisma";
import { GET, PUT } from "@/app/api/admin/business-settings/route";
import { POST as createMaterial } from "@/app/api/materials/route";
import { DEFAULT_BUSINESS_SETTINGS, resolveBusinessDocument, type BusinessSettingsDto } from "./types";
import { readBusinessSettings, saveBusinessSettings } from "./server";
import { DEFAULT_BUSINESS_RULES } from "./rules";
import { processSalePayment } from "@/lib/sales/process-payment";
import { createIssuedQuotation } from "@/lib/quotations/create-issued-quotation";
import { processSaleCheckout } from "@/lib/sales/process-checkout";
import { serializeSaleDetail } from "@/lib/sales/serialize";
import { toPaymentReceiptFromCompletedSale, toPaymentReceiptFromRecordedPayment } from "@/lib/pos/cart";
import { auditSqlContract } from "@/lib/audit/sql-contract";
import { auditActorFromProfile } from "@/lib/audit/contract";
import { recordCustomerEvent } from "@/lib/quotations/customer-events";
import { parseCustomerEvent } from "@/lib/quotations/customer-decision";

const ids: Record<Role, string> = { OWNER: randomUUID(), ADMIN: randomUUID(), EMPLOYEE: randomUUID() };
let actorRole: Role = "ADMIN";
let pool: pg.Pool;
let originalSettings: BusinessSettingsDto | undefined;
const request = (body: unknown, origin = "http://local") => new Request("http://local/api/admin/business-settings", { method: "PUT", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) });
const update = async (changes: Partial<typeof DEFAULT_BUSINESS_SETTINGS> = {}) => {
  const current = await readBusinessSettings();
  return saveBusinessSettings(ids.ADMIN, { ...DEFAULT_BUSINESS_SETTINGS, ...changes }, current.version);
};

describe.runIf(Boolean(process.env.BUSINESS_SETTINGS_TEST_DATABASE_URL))("business settings on isolated PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.BUSINESS_SETTINGS_TEST_DATABASE_URL });
    const existingOwner = await prisma.userProfile.findFirst({ where: { role: "OWNER" } });
    if (existingOwner) ids.OWNER = existingOwner.userId;
    for (const [role, userId] of Object.entries(ids)) {
      if (role === "OWNER" && existingOwner) continue;
      await pool.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [userId, `${userId}@example.test`]);
      await prisma.userProfile.create({ data: { userId, role: role as Role, displayName: `Settings ${role}` } });
    }
    authorized.mockImplementation(async (requiredRole?: Role) => hasRequiredRole(actorRole, requiredRole) ? {
      id: ids[actorRole], role: actorRole,
    } : Response.json({ error: "Administrator access required." }, { status: 403 }));
    originalSettings = await readBusinessSettings();
  });
  afterAll(async () => {
    try {
      if (originalSettings) {
        const current = await readBusinessSettings();
        await saveBusinessSettings(ids.ADMIN, originalSettings, current.version);
      }
    } finally {
      await prisma.$disconnect();
      await pool?.end();
    }
  });

  it("installs the new audit contract and enables RLS without browser policies", async () => {
    expect((await pool.query("SELECT public.roofing_audit_contract() AS contract")).rows[0].contract).toEqual(auditSqlContract());
    expect((await pool.query("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.\"BusinessSettings\"'::regclass")).rows[0].relrowsecurity).toBe(true);
    expect((await pool.query("SELECT has_table_privilege('authenticated', 'public.\"BusinessSettings\"', 'SELECT') AS allowed")).rows[0].allowed).toBe(false);
  });

  it("allows admins and owners, rejects employee access and cross-origin saves", async () => {
    actorRole = "EMPLOYEE";
    expect((await GET()).status).toBe(403);
    expect((await PUT(request({}))).status).toBe(403);
    await expect(saveBusinessSettings(ids.EMPLOYEE, DEFAULT_BUSINESS_SETTINGS, 0)).rejects.toMatchObject({ status: 403 });
    actorRole = "OWNER";
    expect((await GET()).status).toBe(200);
    actorRole = "ADMIN";
    expect((await PUT(request({}, "http://elsewhere"))).status).toBe(403);
    expect((await PUT(request({}))).status).toBe(400);
  });

  it("saves settings and their audit event atomically with optimistic concurrency", async () => {
    const before = await readBusinessSettings();
    const { version, updatedAt, ...values } = before;
    expect(updatedAt === null || typeof updatedAt === "string").toBe(true);
    const { legalName, tradeName, tagline, taxId, logoDataUrl, ...editable } = values;
    expect([legalName, tradeName, tagline, taxId, logoDataUrl]).toHaveLength(5);
    const response = await PUT(request({ ...editable, phone: `Settings ${randomUUID()}`, expectedVersion: version }));
    expect(response.status).toBe(200);
    const after = (await response.json()).settings;
    expect(after.version).toBe(version + 1);
    const event = await prisma.accountChangeLog.findFirstOrThrow({ where: { action: "BUSINESS_SETTINGS_UPDATED", actorId: ids.ADMIN }, orderBy: { createdAt: "desc" } });
    expect(event.details).toMatchObject({ before: { phone: before.phone || null }, after: { phone: after.phone } });
    expect((await PUT(request({ ...editable, expectedVersion: version }))).status).toBe(409);
  });

  it("rolls back settings when the audit insert fails", async () => {
    const before = await readBusinessSettings();
    await pool.query(`CREATE FUNCTION public.settings_test_reject() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'BUSINESS_SETTINGS_UPDATED' THEN RAISE EXCEPTION 'test audit unavailable'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER settings_test_reject BEFORE INSERT ON public."AccountChangeLog" FOR EACH ROW EXECUTE FUNCTION public.settings_test_reject()`);
    try {
      await expect(saveBusinessSettings(ids.ADMIN, { ...DEFAULT_BUSINESS_SETTINGS, phone: "Must roll back" }, before.version)).rejects.toThrow();
      expect(await readBusinessSettings()).toEqual(before);
    } finally { await pool.query('DROP TRIGGER settings_test_reject ON public."AccountChangeLog"; DROP FUNCTION public.settings_test_reject()'); }
  });
  it("preserves legacy workflow values while saving shared business rules", async () => {
    const before = await readBusinessSettings();
    const attempted = { ...DEFAULT_BUSINESS_RULES, defaultLowStockLevel: 23, estimatorRedirectToDrafts: true, quotationsDefaultTab: "drafts" as const, posQuotationsDefaultTab: "outstanding" as const };
    await update({ operatingDefaults: attempted });
    const operatingDefaults = { ...attempted, estimatorPitchDegrees: before.operatingDefaults.estimatorPitchDegrees,
      estimatorLengthMode: before.operatingDefaults.estimatorLengthMode, estimatorRedirectToDrafts: before.operatingDefaults.estimatorRedirectToDrafts,
      quotationsDefaultTab: before.operatingDefaults.quotationsDefaultTab, posQuotationsDefaultTab: before.operatingDefaults.posQuotationsDefaultTab };
    expect((await readBusinessSettings()).operatingDefaults).toEqual(operatingDefaults);
    const response = await GET();
    expect((await response.json()).settings.operatingDefaults).toEqual(operatingDefaults);
    const event = await prisma.accountChangeLog.findFirstOrThrow({ where: { action: "BUSINESS_SETTINGS_UPDATED", actorId: ids.ADMIN }, orderBy: { createdAt: "desc" } });
    expect(event.details).toMatchObject({ after: { operatingDefaults } });
  });

  it("serializes concurrent saves so only one matching version commits", async () => {
    const before = await readBusinessSettings();
    const results = await Promise.allSettled([
      saveBusinessSettings(ids.ADMIN, { ...DEFAULT_BUSINESS_SETTINGS, phone: "Concurrent A" }, before.version),
      saveBusinessSettings(ids.OWNER, { ...DEFAULT_BUSINESS_SETTINGS, phone: "Concurrent B" }, before.version),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason.status).toBe(409);
  });

  it("uses the current low-stock default for new products and preserves existing thresholds and overrides", async () => {
    const prior = await prisma.material.create({ data: { canSellDirectly: true, name: "Existing threshold", pricePerMeter: 10, reorderLevel: 3 } });
    await update({ operatingDefaults: { ...DEFAULT_BUSINESS_RULES, defaultLowStockLevel: 22 } });
    const add = (changes: Record<string, unknown>) => createMaterial(new Request("http://local/api/materials", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: JSON.stringify({ name: `Policy ${randomUUID()}`, pricePerMeter: 10, category: "HARDWARE", unitType: "PIECE", fulfillmentMode: "STOCKED", ...changes }) }));
    const defaulted = await add({});
    expect(defaulted.status).toBe(201);
    expect((await defaulted.json()).reorderLevel).toBe(22);
    const overridden = await add({ reorderLevel: 0 });
    expect(overridden.status).toBe(201);
    expect((await overridden.json()).reorderLevel).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: prior.id } })).reorderLevel).toBe(3);
  });

  it("freezes settings at quotation issue and sale checkout, including payment receipt reprints", async () => {
    await update({ phone: "First contact", quotationTerms: ["Original term"], receiptFooter: "Original footer" });
    const roof = await prisma.material.create({ data: { canSellDirectly: true, name: "Settings test roof", category: "ROOFING", unitType: "METER", pricePerMeter: 100, effectiveCoverage: 1, stockQuantity: 100, fulfillmentMode: "STOCKED" } });
    const quotation = await prisma.$transaction((tx) => createIssuedQuotation({ mode: "ESTIMATOR", clientName: "Snapshot client", clientPhone: "09123456789", status: "Pending", estimator: { roofTakeoffs: [{ id: "roof", label: "Roof", materialId: roof.id, widthM: 2, lengthM: 3, pitchDegrees: 15, lengthMode: "HORIZONTAL_RUN" }] } }, tx));
    await update({ phone: "Second contact", receiptFooter: "Second footer" });
    const item = await prisma.material.create({ data: { canSellDirectly: true, name: "Settings hardware", category: "HARDWARE", unitType: "PIECE", pricePerMeter: 100, stockQuantity: 20, fulfillmentMode: "STOCKED" } });
    const sale = await processSaleCheckout({ customerName: "Snapshot buyer", paymentMethod: "CASH", amountPaid: 100, items: [{ materialId: item.id, quantity: 1, expectedUnitType: "PIECE" }], fulfillment: "PICKUP", deliveryFee: 0 }, { userId: ids.ADMIN });
    await update({ phone: "Third contact", receiptFooter: "Third footer" });
    const oldQuote = await prisma.quotation.findUniqueOrThrow({ where: { id: quotation.id } });
    expect(resolveBusinessDocument(oldQuote.documentSnapshot)).toMatchObject({ phone: "First contact", quotationTerms: ["Original term"] });
    expect(resolveBusinessDocument(sale.documentSnapshot)).toMatchObject({ phone: "Second contact", receiptFooter: "Second footer" });
    const detail = serializeSaleDetail({ ...sale, voidedBy: null });
    expect(toPaymentReceiptFromCompletedSale(detail)?.documentSnapshot?.phone).toBe("Second contact");
    expect(toPaymentReceiptFromRecordedPayment(detail.payments[0], detail).documentSnapshot?.receiptFooter).toBe("Second footer");
    await expect(prisma.quotation.update({ where: { id: quotation.id }, data: { documentSnapshot: { version: 1 } } })).rejects.toThrow();
    await expect(prisma.sale.update({ where: { id: sale.id }, data: { documentSnapshot: { version: 1 } } })).rejects.toThrow();
    expect(resolveBusinessDocument(null).tradeName).toBe(DEFAULT_BUSINESS_SETTINGS.tradeName);
  });

  it("preserves quoted payment rules and expiry, blocks disabled methods, and still collects overdue invoices", async () => {
    await update({ operatingDefaults: { ...DEFAULT_BUSINESS_RULES, initialPaymentPercent: 40, balanceDueDays: 7, quotationValidityDays: 14 } });
    const material = await prisma.material.create({ data: { canSellDirectly: true, name: "Policy hardware", category: "HARDWARE", unitType: "PIECE", pricePerMeter: 1000, stockQuantity: 100 } });
    const quote = await prisma.$transaction((tx) => createIssuedQuotation({ mode: "ESTIMATOR", clientName: "Policy customer", clientPhone: "09123456789", status: "Pending", estimator: { manualAddOns: [{ id: "policy", materialId: material.id, quantity: 1 }] } }, tx));
    const actor = auditActorFromProfile(await prisma.userProfile.findUniqueOrThrow({ where: { userId: ids.ADMIN } }));
    const accepted = await prisma.$transaction((tx) => recordCustomerEvent(tx, actor, quote.id, parseCustomerEvent({
      type: "ACCEPTED", requestId: randomUUID(), happenedAt: new Date().toISOString(), method: "SIGNED", signedCopyFormat: "PAPER",
      confirmed: true, presentationMethod: "IN_PERSON",
    }), quote.updatedAt));
    expect(accepted.status).toBe(200);
    const approved = await prisma.quotation.findUniqueOrThrow({ where: { id: quote.id } });
    expect(quote.validUntil!.getTime() - quote.createdAt.getTime()).toBe(14 * 86400000);
    expect(quote.paymentTermsSnapshot).toMatchObject({ initialPaymentPercent: 40, balanceDueDays: 7 });
    await update({ operatingDefaults: { ...DEFAULT_BUSINESS_RULES, initialPaymentPercent: 80, balanceDueDays: 60, acceptedPaymentMethods: ["CASH"] } });
    await expect(processSaleCheckout({ quotationId: quote.id, expectedUpdatedAt: approved.updatedAt.toISOString(), paymentMethod: "GCASH", amountPaid: 400 }, { userId: ids.ADMIN })).rejects.toMatchObject({ code: "PAYMENT_METHOD_DISABLED" });
    await expect(processSaleCheckout({ quotationId: quote.id, expectedUpdatedAt: approved.updatedAt.toISOString(), paymentMethod: "CASH", amountPaid: 399 }, { userId: ids.ADMIN })).rejects.toMatchObject({ code: "INITIAL_PAYMENT_BELOW_MINIMUM" });
    const sale = await processSaleCheckout({ quotationId: quote.id, expectedUpdatedAt: approved.updatedAt.toISOString(), customerPhone: "09123456789", paymentMethod: "CASH", amountPaid: 400, fulfillment: "PICKUP" }, { userId: ids.ADMIN });
    expect(sale.deliveryFee).toBe(0);
    expect(sale.paymentDueAt!.getTime() - sale.payments[0].paidAt.getTime()).toBe(7 * 86400000);
    await expect(prisma.quotation.update({ where: { id: quote.id }, data: { validUntil: null } })).rejects.toThrow();
    await expect(prisma.quotation.update({ where: { id: quote.id }, data: { paymentTermsSnapshot: { version: 1 } } })).rejects.toThrow();
    const due = sale.paymentDueAt!.getTime();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(due + 86400000));
    try {
      const detail = serializeSaleDetail({ ...sale, voidedBy: null });
      expect(detail.collectionState).toBe("OVERDUE");
      await expect(processSalePayment(sale.id, { paymentMethod: "GCASH", amount: 100, idempotencyKey: null }, { userId: ids.ADMIN })).rejects.toMatchObject({ code: "PAYMENT_METHOD_DISABLED" });
      const paid = await processSalePayment(sale.id, { paymentMethod: "CASH", amount: 100, idempotencyKey: randomUUID() }, { userId: ids.ADMIN });
      expect(paid.sale.collectionState).toBe("OVERDUE");
      expect(new Date(paid.sale.paymentDueAt!).getTime()).toBe(due);
    } finally { vi.useRealTimers(); }
    const expired = await prisma.quotation.create({ data: { clientName: "Expired customer", status: "Approved", totalAmount: 1000, validUntil: new Date(Date.now() - 1), items: { create: { materialId: material.id, quantity: 1, subtotal: 1000, unitPriceSnapshot: 1000 } } } });
    await expect(processSaleCheckout({ quotationId: expired.id, expectedUpdatedAt: expired.updatedAt.toISOString(), paymentMethod: "CASH", amountPaid: 1000 }, { userId: ids.ADMIN })).rejects.toMatchObject({ code: "QUOTATION_EXPIRED" });
    expect((await prisma.quotation.findUniqueOrThrow({ where: { id: expired.id } })).status).toBe("Approved");
  });
});
