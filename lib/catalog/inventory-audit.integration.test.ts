import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { PrismaClient, type Material } from "@/lib/generated/prisma/client";
import { hasRequiredRole } from "@/lib/auth/policy";
import { STOCK_REASONS } from "./stock-adjustment";
import { materialAuditContext, materialSnapshot, stockChangeSnapshot } from "./audit";
import { auditActorFromProfile, validateAuditEvent, type AuditEvent } from "@/lib/audit/contract";
import { parseAuditLogQuery } from "@/lib/audit/query";
import type { CatalogVariant } from "./pricelist";
import { importCatalog } from "../../scripts/catalog-import";
import { createIssuedQuotation } from "@/lib/quotations/create-issued-quotation";
import { ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M } from "./coverage";
import { STEEL_DECKING_VARIANTS } from "./panel-catalog";
import { getCartLineSubtotal, upsertPanelCartLine } from "@/lib/pos/cart";
import { parseSaleCheckoutRequest, prepareDirectSale } from "@/lib/sales/checkout";

const { authorize, loginState, auditWrite } = vi.hoisted(() => ({ authorize: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.INVENTORY_AUDIT_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(/^\/roofing_inventory_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Inventory integration tests require an isolated loopback inventory or CI database.");
  }
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 8 })) }) };
});

import { prisma } from "@/lib/prisma";
import { POST as createMaterial, GET as listMaterials } from "../../app/api/materials/route";
import { PUT as editMaterial, PATCH as availability, DELETE as deleteMaterial } from "../../app/api/materials/[id]/route";
import { POST as adjustStock } from "../../app/api/materials/[id]/stock-adjustments/route";
import { getAuditLog, listAuditLogs } from "@/lib/audit/service";
import { readAuditEvent } from "@/lib/audit/read";

const { writeAuditEvent: actualWrite } = await vi.importActual<typeof import("@/lib/audit/write")>("@/lib/audit/write");
const ids = {
  OWNER: "80000000-0000-4000-8000-000000000001", ADMIN: "80000000-0000-4000-8000-000000000002",
  EMPLOYEE: "80000000-0000-4000-8000-000000000003",
};
let actorId: string = ids.ADMIN;
let previousLogIds: string[] = [];
let pool: pg.Pool;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (method: string, body?: unknown) => new Request("http://local/api/materials", {
  method, headers: { Origin: "http://local", "Content-Type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const createBody = () => ({ name: "Inventory fixture", sku: `INV-${randomUUID()}`, pricePerMeter: 100,
  category: "HARDWARE", unitType: "PIECE", fulfillmentMode: "STOCKED", stockQuantity: 10 });
async function material(data: Partial<Material> = {}) {
  return prisma.material.create({ data: { ...createBody(), ...data, fulfillmentMode: data.fulfillmentMode ?? "STOCKED" } });
}
async function logs() {
  return prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds }, group: "INVENTORY" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}
async function allNewLogs() {
  return prisma.accountChangeLog.findMany({ where: { id: { notIn: previousLogIds } } });
}
function variant(overrides: Partial<CatalogVariant> = {}): CatalogVariant {
  return { name: "Imported fixture", sku: `IMPORT-${randomUUID()}`, unitType: "PIECE", category: "HARDWARE", unitPrice: 100,
    fulfillmentMode: "STOCKED", allowedColors: [], effectiveCoverage: null, availability: "AVAILABLE", profile: null,
    widthMm: null, thicknessMm: null, materialType: null, finish: null, stockLengthMm: null, overlapMm: null,
    minimumReusableOffcutMm: null, ffdEligible: false, ...overrides };
}
async function rejectAudit(action = "ALL") {
  auditWrite.mockImplementation(async (tx, event) => {
    await tx.$queryRaw`SELECT set_config('roofing.inventory_test_reject', ${action}, true)`;
    return actualWrite(tx, event);
  });
}

describe.runIf(Boolean(process.env.INVENTORY_AUDIT_TEST_DATABASE_URL))("inventory auditing on isolated PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.INVENTORY_AUDIT_TEST_DATABASE_URL, max: 8 });
    // CI runs the preceding suites against this same guarded disposable DB.
    // Release their synthetic Owner role without deleting accounts or history.
    await prisma.userProfile.updateMany({
      where: { role: "OWNER", userId: { not: ids.OWNER } }, data: { role: "EMPLOYEE" },
    });
    // An inert, test-only trigger supplies genuine SQL audit failures without
    // changing the installed contract, permissions or append-only protection.
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION public.roofing_inventory_test_reject() RETURNS trigger
      LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
        IF current_setting('roofing.inventory_test_reject', true) IN ('ALL', NEW.action) THEN
          RAISE EXCEPTION 'Simulated inventory audit failure.';
        END IF; RETURN NEW;
      END; $$`);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'roofing_inventory_test_reject') THEN
      CREATE TRIGGER roofing_inventory_test_reject BEFORE INSERT ON public."AccountChangeLog"
      FOR EACH ROW EXECUTE FUNCTION public.roofing_inventory_test_reject(); END IF; END $$`);
    await prisma.$executeRawUnsafe("REVOKE ALL ON FUNCTION public.roofing_inventory_test_reject() FROM PUBLIC");
  });
  beforeEach(async () => {
    vi.resetAllMocks();
    actorId = ids.ADMIN;
    for (const [role, userId] of Object.entries(ids)) {
      const data = { role: role as "OWNER" | "ADMIN" | "EMPLOYEE", displayName: `Inventory ${role}`, isActive: true, authSyncPending: false };
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    }
    authorize.mockImplementation(async (requiredRole) => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      return profile.isActive && !profile.authSyncPending && hasRequiredRole(profile.role, requiredRole)
        ? { ...profile, id: profile.userId, email: "inventory@example.com" }
        : NextResponse.json({ error: "Forbidden" }, { status: 403 });
    });
    loginState.mockResolvedValue({ status: "anonymous" });
    auditWrite.mockImplementation(actualWrite);
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
  });
  afterAll(async () => { await prisma?.$disconnect(); await pool?.end(); });

  it.each([
    { name: "Plain spandrel", category: "SPANDREL", unitType: "METER", profile: "SPANDREL_PANEL", effectiveCoverage: 0.14, pricePerMeter: 120, widthMm: 152.4, thicknessMm: 0.4, allowedColors: ["White"] },
    { name: "Woodseries spandrel", category: "SPANDREL", unitType: "METER", profile: "SPANDREL_PANEL", effectiveCoverage: 0.14, pricePerMeter: 140, widthMm: 152.4, thicknessMm: 0.4, allowedColors: ["Woodgrain"] },
    { name: "Spandrel moulding", category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2250, effectiveCoverage: null, pricePerMeter: 90, widthMm: 152.4, thicknessMm: 0.4, allowedColors: ["White"] },
    ...STEEL_DECKING_VARIANTS.map((variant) => ({ ...variant, pricePerMeter: variant.unitPrice })),
  ])("creates, edits and reloads $name with frozen catalog identities", async (fields) => {
    const sku = `PANEL-${randomUUID()}`;
    const response = await createMaterial(request("POST", { ...createBody(), ...fields, sku, fulfillmentMode: "MADE_TO_ORDER" }));
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created).toMatchObject({ category: fields.category, unitType: fields.unitType, profile: fields.profile,
      effectiveCoverage: fields.effectiveCoverage, widthMm: fields.widthMm, thicknessMm: fields.thicknessMm,
      pricePerMeter: fields.pricePerMeter, allowedColors: fields.allowedColors, ffdEligible: false, wasteFactor: 1, canSellDirectly: true });
    const edited = await editMaterial(request("PUT", { ...fields, sku, pricePerMeter: fields.pricePerMeter + 1 }), params(created.id));
    expect(edited.status).toBe(200);
    const list = await listMaterials(request("GET"));
    expect((await list.json()).find((row: Material) => row.id === created.id)).toMatchObject({
      category: fields.category, unitType: fields.unitType, profile: fields.profile, effectiveCoverage: fields.effectiveCoverage,
      pricePerMeter: fields.pricePerMeter + 1, allowedColors: fields.allowedColors, fulfillmentMode: "MADE_TO_ORDER", ffdEligible: false,
    });
    expect((await logs()).map((log) => log.action)).toEqual(["MATERIAL_CREATED", "MATERIAL_UPDATED"]);
  });

  it.each(["ROOFING", "SPANDREL", "STEEL_DECKING"])("rejects missing/invalid %s panel coverage on create and edit", async (category) => {
    const before = await material({ category, unitType: "METER", effectiveCoverage: 0.46 });
    for (const effectiveCoverage of [undefined, null, "", " ", 0, -1, "NaN", "Infinity", "-Infinity", "0.14m"]) {
      expect((await createMaterial(request("POST", { ...createBody(), category, unitType: "METER", effectiveCoverage }))).status).toBe(400);
      if (effectiveCoverage !== undefined) {
        expect((await editMaterial(request("PUT", { pricePerMeter: 105, effectiveCoverage }), params(before.id))).status).toBe(400);
      }
    }
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
    expect((await editMaterial(request("PUT", { pricePerMeter: 105 }), params(before.id))).status).toBe(200);
  });

  it("requires and audits configured moulding lengths while issued quotations retain their divisor", async () => {
    const fields = { ...createBody(), category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", mouldingUsableLengthMm: 2250 };
    const created = await createMaterial(request("POST", fields));
    expect(created.status).toBe(201);
    const moulding = await created.json();
    const panel = await material({ category: "SPANDREL", unitType: "METER", effectiveCoverage: 0.14 });
    const input = { mode: "ESTIMATOR" as const, clientName: "Length customer", clientPhone: "09123456789", status: "Pending" as const,
      estimator: { spandrelTakeoffs: [{ kind: "SPANDREL" as const, id: "ceiling", label: "Ceiling", materialId: panel.id,
        widthM: 72, panelLengthM: 0.6, moulding: { materialId: moulding.id } }] } };
    const issued = await prisma.$transaction((tx) => createIssuedQuotation(input, tx));
    const frozen = await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id }, include: { items: true } });
    const countBefore = await prisma.material.count();
    for (const value of [undefined, null, 0, -1, 2250.1, 100001]) {
      expect((await createMaterial(request("POST", { ...fields, sku: `INVALID-${randomUUID()}`, mouldingUsableLengthMm: value }))).status).toBe(400);
      if (value !== undefined) expect((await editMaterial(request("PUT", { pricePerMeter: 100, mouldingUsableLengthMm: value }), params(moulding.id))).status).toBe(400);
    }
    expect(await prisma.material.count()).toBe(countBefore);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, mouldingUsableLengthMm: 2000 }), params(moulding.id))).status).toBe(200);
    expect(await prisma.quotation.findUniqueOrThrow({ where: { id: issued.id }, include: { items: true } })).toEqual(frozen);
    expect(frozen.items.find((item) => item.materialId === moulding.id)?.quantity).toBe(65);
    const fresh = await prisma.$transaction((tx) => createIssuedQuotation(input, tx));
    expect((await prisma.quotationItem.findMany({ where: { quotationId: fresh.id, materialId: moulding.id } }))[0].quantity).toBe(73);
    const events = await logs();
    const updated = events.find((event) => event.action === "MATERIAL_UPDATED")!;
    expect(readAuditEvent(updated)?.details).toMatchObject({ before: { mouldingUsableLengthMm: 2250 }, after: { mouldingUsableLengthMm: 2000 } });
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("rejects unsupported %s coverage on create and edit without writes", async (category) => {
    const before = await material({ category, unitType: "METER", effectiveCoverage: 0.14 });
    const countBefore = await prisma.material.count();
    for (const effectiveCoverage of [0.1401, 0.0001, 10.001]) {
      const created = await createMaterial(request("POST", { ...createBody(), category, unitType: "METER", effectiveCoverage }));
      expect(created.status).toBe(400);
      expect(await created.json()).toMatchObject({ error: expect.stringContaining("at most three decimal places") });
      expect((await editMaterial(request("PUT", { pricePerMeter: 105, effectiveCoverage }), params(before.id))).status).toBe(400);
    }
    expect(await prisma.material.count()).toBe(countBefore);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("requires confirmed coverage for full legacy panel edits but permits archival/restoration", async () => {
    const before = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage: null });
    expect((await editMaterial(request("PUT", { pricePerMeter: 105 }), params(before.id))).status).toBe(400);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect((await availability(request("PATCH", { availability: "UNAVAILABLE" }), params(before.id))).status).toBe(200);
    expect((await availability(request("PATCH", { availability: "AVAILABLE" }), params(before.id))).status).toBe(200);
    expect((await editMaterial(request("PUT", { pricePerMeter: 105, effectiveCoverage: 0.762 }), params(before.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).effectiveCoverage).toBe(0.762);
  });

  it.each([
    { category: "SPANDREL", unitType: "METER", profile: "SPANDREL_MOULDING" },
    { category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_PANEL" },
    { category: "HARDWARE", unitType: "METER", profile: "WEBDECK" },
    { category: "STEEL_DECKING", unitType: "PIECE", profile: "FLATDECK" },
    { category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", ffdEligible: true },
  ])("rejects incompatible panel/moulding settings without writes: %j", async (fields) => {
    expect((await createMaterial(request("POST", { ...createBody(), ...fields, effectiveCoverage: 0.14 }))).status).toBe(400);
    const before = await material({ stockQuantity: 0 });
    expect((await editMaterial(request("PUT", { pricePerMeter: 105, ...fields, effectiveCoverage: 0.14 }), params(before.id))).status).toBe(400);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it.each([
    ["OWNER", "SPANDREL"], ["ADMIN", "SPANDREL"],
    ["OWNER", "STEEL_DECKING"], ["ADMIN", "STEEL_DECKING"],
  ] as const)("audits %s %s eligibility overrides and preserves them on unrelated catalog edits", async (role, category) => {
    actorId = ids[role];
    const response = await createMaterial(request("POST", { ...createBody(), category, unitType: "METER", effectiveCoverage: 0.14, canSellDirectly: false }));
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.canSellDirectly).toBe(false);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, canSellDirectly: true }), params(created.id))).status).toBe(200);
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, canSellDirectly: false }), params(created.id))).status).toBe(200);
    expect((await logs())[0].details).toMatchObject({ before: { canSellDirectly: true }, after: { canSellDirectly: false } });
    expect((await editMaterial(request("PUT", { pricePerMeter: 125 }), params(created.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: created.id } })).canSellDirectly).toBe(false);
    actorId = ids.EMPLOYEE;
    expect((await createMaterial(request("POST", { ...createBody(), category, unitType: "METER", effectiveCoverage: 0.14, canSellDirectly: true }))).status).toBe(403);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, canSellDirectly: true }), params(created.id))).status).toBe(403);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: created.id } })).canSellDirectly).toBe(false);
    actorId = ids[role];
    expect((await editMaterial(request("PUT", { pricePerMeter: 125, canSellDirectly: true }), params(created.id))).status).toBe(200);
    expect((await editMaterial(request("PUT", { pricePerMeter: 130 }), params(created.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: created.id } })).canSellDirectly).toBe(true);
  });

  it.each([
    ["ROOFING", "METER", true], ["ACCESSORIES", "PIECE", true],
    ["ACCESSORIES", "METER", false], ["HARDWARE", "BOX", true],
    ["SPANDREL", "METER", true], ["STEEL_DECKING", "METER", true],
    ["SPANDREL", "PIECE", true], ["SPANDREL", "BOX", true],
  ] as const)("defaults new %s/%s eligibility to %s", async (category, unitType, enabled) => {
    const response = await createMaterial(request("POST", { ...createBody(), category, unitType, effectiveCoverage: unitType === "METER" ? 1 : null }));
    expect(response.status).toBe(201);
    expect((await response.json()).canSellDirectly).toBe(enabled);
  });

  it.each(["OWNER", "ADMIN"] as const)("records %s material creation with starting stock and every supplied catalog field", async (role) => {
    actorId = ids[role];
    const response = await createMaterial(request("POST", { ...createBody(), category: "ACCESSORIES", allowedColors: ["Gray"],
      effectiveCoverage: 0.8, wasteFactor: 1.2, profile: "GUTTER", widthMm: 200, thicknessMm: 0.5,
      materialType: "STEEL", finish: "SMOKE", stockLengthMm: 2440, overlapMm: 190, minimumReusableOffcutMm: 500, ffdEligible: true }));
    expect(response.status).toBe(201);
    const created = await response.json();
    const [event] = await logs();
    expect(event).toMatchObject({ action: "MATERIAL_CREATED", actorId, actorName: `Inventory ${role}`, actorRole: role,
      targetId: created.id, targetReference: created.sku, targetName: created.name, targetUserId: null, outcome: "SUCCESS" });
    expect(event.details).toEqual({ after: materialSnapshot(await prisma.material.findUniqueOrThrow({ where: { id: created.id } })) });
    expect((event.details as { after: { stockQuantity: number } }).after.stockQuantity).toBe(10);
  });

  it.each([
    { name: "" }, { name: "n".repeat(201) }, { sku: "s".repeat(129) }, { name: "bad\nname" },
    { stockQuantity: -1 }, { stockQuantity: true }, { reorderLevel: null }, { wasteFactor: -1 },
    { pricePerMeter: 0 }, { allowedColors: ["x".repeat(101)] }, { unitType: "UNKNOWN" }, { canSellDirectly: "true" },
  ])("rejects invalid creation values without mutations or success/denial noise: %j", async (invalid) => {
    const body = { ...createBody(), ...invalid };
    expect((await createMaterial(request("POST", body))).status).toBe(400);
    expect(await prisma.material.count({ where: { sku: body.sku } })).toBe(0);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it("keeps made-to-order creation at zero stock and reorder level", async () => {
    const response = await createMaterial(request("POST", { ...createBody(), fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 999, reorderLevel: 99 }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ stockQuantity: 0, reorderLevel: 0 });
    expect((await logs())[0].details).toMatchObject({ after: { stockQuantity: 0, fulfillmentMode: "MADE_TO_ORDER" } });
  });

  it("records edits to specs outside the original minimal audit snapshot", async () => {
    const before = await material();
    const response = await editMaterial(request("PUT", { name: "Renamed", pricePerMeter: 125, sku: null,
      category: "ACCESSORIES", allowedColors: ["Blue"], reorderLevel: 4, widthMm: 152.4, thicknessMm: 0.4,
      stockLengthMm: 2440, overlapMm: 100, minimumReusableOffcutMm: 400, ffdEligible: true,
      profile: "FLASHING", materialType: "GI", finish: "COLORED" }), params(before.id));
    expect(response.status).toBe(200);
    const after = await prisma.material.findUniqueOrThrow({ where: { id: before.id } });
    const [event] = await logs();
    expect(event).toMatchObject({ action: "MATERIAL_UPDATED", targetName: "Renamed", targetReference: null });
    expect(event.details).toEqual({ before: materialSnapshot(before), after: materialSnapshot(after) });
    expect(after.stockQuantity).toBe(10);
  });

  it("leaves timestamps and audit history untouched for identical edits and archive/restore saves", async () => {
    const before = await material();
    expect((await editMaterial(request("PUT", { pricePerMeter: 100 }), params(before.id))).status).toBe(200);
    expect((await availability(request("PATCH", { availability: "AVAILABLE" }), params(before.id))).status).toBe(200);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).updatedAt).toEqual(before.updatedAt);
    expect(await logs()).toHaveLength(0);
  });

  it("records archive and restore separately, retaining stock and suppressing repeated archive events", async () => {
    const before = await material();
    const archive = () => availability(request("PATCH", { availability: "UNAVAILABLE" }), params(before.id));
    expect((await archive()).status).toBe(200);
    expect((await archive()).status).toBe(200);
    expect((await availability(request("PATCH", { availability: "AVAILABLE" }), params(before.id))).status).toBe(200);
    const events = await logs();
    expect(events.map((event) => event.action)).toEqual(["MATERIAL_ARCHIVED", "MATERIAL_RESTORED"]);
    expect(events[0].details).toMatchObject({ before: { availability: "AVAILABLE", stockQuantity: 10 }, after: { availability: "UNAVAILABLE", stockQuantity: 10 } });
    expect(events[1].details).toMatchObject({ before: { availability: "UNAVAILABLE" }, after: { availability: "AVAILABLE" } });
  });

  it("requires reasons for direct stock replacement and snapshots a trimmed Other with the prior unit", async () => {
    const before = await material();
    expect((await editMaterial(request("PUT", { pricePerMeter: 125, stockQuantity: 0 }), params(before.id))).status).toBe(400);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).pricePerMeter).toBe(100);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, stockQuantity: 8, reasonCode: "OTHER", otherReason: "  Corrected count  " }), params(before.id))).status).toBe(200);
    const [event] = await logs();
    expect(event.action).toBe("MATERIAL_UPDATED");
    expect(event.details).toMatchObject({ stockChange: { oldQuantity: 10, newQuantity: 8, quantityDelta: -2, unitType: "PIECE", reasonCode: "OTHER", reasonLabel: "Other", otherReason: "Corrected count" } });
  });

  it.each([
    { stockQuantity: 8, reasonCode: "STOCK_RECEIVED" }, { stockQuantity: 12, reasonCode: "DAMAGED" },
    { stockQuantity: 8, reasonCode: "OTHER", otherReason: " " }, { stockQuantity: 8, reasonCode: "OTHER", otherReason: "x".repeat(501) },
    { stockQuantity: 8, reasonCode: "RECOUNT", otherReason: "Hidden comment" }, { stockQuantity: -1, reasonCode: "RECOUNT" },
    { stockQuantity: true, reasonCode: "RECOUNT" },
  ])("rejects invalid stock replacements atomically: %j", async (change) => {
    const before = await material();
    expect((await editMaterial(request("PUT", { pricePerMeter: 125, ...change }), params(before.id))).status).toBe(400);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("records automatic zeroing with the fulfillment cause and no manual reason", async () => {
    const before = await material();
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, fulfillmentMode: "MADE_TO_ORDER" }), params(before.id))).status).toBe(200);
    const [event] = await logs();
    expect(event.details).toMatchObject({ before: { fulfillmentMode: "STOCKED", stockQuantity: 10 }, after: { fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0, reorderLevel: 0 },
      stockChange: { oldQuantity: 10, newQuantity: 0, quantityDelta: -10, unitType: "PIECE", reasonCode: "FULFILLMENT_CHANGED" } });
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, fulfillmentMode: "MADE_TO_ORDER" }), params(before.id))).status).toBe(200);
    expect(await logs()).toHaveLength(1);
  });

  it("describes automatic clearing of import-retained supplier stock without claiming a mode change", async () => {
    const before = await material({ fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 7, reorderLevel: 3 });
    expect((await editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id))).status).toBe(200);
    expect((await logs())[0].details).toMatchObject({ before: { fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 7 },
      after: { fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0 },
      stockChange: { reasonCode: "FULFILLMENT_CHANGED", reasonLabel: "Stock cleared for supplier-order fulfillment", quantityDelta: -7 } });
  });

  it.each(Object.entries(STOCK_REASONS))("records the readable %s stock reason with an Employee actor", async (reasonCode, { direction, label }) => {
    actorId = ids.EMPLOYEE;
    const before = await material();
    const quantityDelta = direction === "INCREASE" ? 0.5 : -0.5;
    const response = await adjustStock(request("POST", { quantityDelta, reasonCode, ...(reasonCode === "OTHER" ? { otherReason: "  Inspected shelf  " } : {}) }), params(before.id));
    expect(response.status).toBe(200);
    const [event] = await logs();
    expect(event).toMatchObject({ action: "STOCK_ADJUSTED", actorRole: "EMPLOYEE", targetName: before.name, targetReference: before.sku });
    expect(event.details).toEqual({ oldQuantity: 10, newQuantity: 10 + quantityDelta, quantityDelta, unitType: "PIECE", reasonCode, reasonLabel: label,
      ...(reasonCode === "OTHER" ? { otherReason: "Inspected shelf" } : {}) });
  });

  it("accepts floating stock increments using the exact stored before/after delta", async () => {
    const before = await material({ stockQuantity: 0.1, unitType: "METER" });
    expect((await adjustStock(request("POST", { quantityDelta: 0.2, reasonCode: "STOCK_RECEIVED" }), params(before.id))).status).toBe(200);
    const [event] = await logs();
    expect(event.details).toEqual({ oldQuantity: 0.1, newQuantity: 0.1 + 0.2, quantityDelta: (0.1 + 0.2) - 0.1, unitType: "METER", reasonCode: "STOCK_RECEIVED", reasonLabel: "Stock received" });
  });

  it.each([
    { quantityDelta: 1 }, { quantityDelta: 1, reasonCode: "UNKNOWN" }, { quantityDelta: -1, reasonCode: "STOCK_RECEIVED" },
    { quantityDelta: 1, reasonCode: "DAMAGED" }, { quantityDelta: 0, reasonCode: "RECOUNT" },
    { quantityDelta: 1, reasonCode: "OTHER", otherReason: " " }, { quantityDelta: 1, reasonCode: "RECOUNT", token: "excluded-secret" },
  ])("rejects invalid stock reasons/deltas without audit noise: %j", async (body) => {
    const before = await material();
    expect((await adjustStock(request("POST", body), params(before.id))).status).toBe(400);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it.each([{ availability: "UNAVAILABLE" as const }, { fulfillmentMode: "MADE_TO_ORDER" as const }, { stockQuantity: 0 }])("preserves stock protections: %j", async (data) => {
    const before = await material(data);
    expect((await adjustStock(request("POST", { quantityDelta: -1, reasonCode: "DAMAGED" }), params(before.id))).status).toBe(409);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("records exact snapshots for concurrent increments and only one successful insufficient-stock decrement", async () => {
    const before = await material();
    const responses = await Promise.all([1, 2].map((quantityDelta) => adjustStock(request("POST", { quantityDelta, reasonCode: "STOCK_RECEIVED" }), params(before.id))));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const events = (await logs()).map((event) => event.details as { oldQuantity: number; newQuantity: number });
    expect(events[0].oldQuantity).toBe(10);
    expect(events[1].oldQuantity).toBe(events[0].newQuantity);
    expect(events[1].newQuantity).toBe(13);
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
    const decreases = await Promise.all([1, 2].map(() => adjustStock(request("POST", { quantityDelta: -8, reasonCode: "DAMAGED" }), params(before.id))));
    expect(decreases.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await logs())[0].details).toMatchObject({ oldQuantity: 13, newQuantity: 5, quantityDelta: -8 });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).stockQuantity).toBe(5);
  });

  it("serializes stock replacement against an adjustment with truthful previous values", async () => {
    const before = await material();
    const responses = await Promise.all([
      editMaterial(request("PUT", { pricePerMeter: 100, stockQuantity: 20, reasonCode: "RECOUNT" }), params(before.id)),
      adjustStock(request("POST", { quantityDelta: 5, reasonCode: "STOCK_RECEIVED" }), params(before.id)),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const events = (await logs()).map((event) => event.action === "MATERIAL_UPDATED" ? (event.details as { stockChange: { oldQuantity: number; newQuantity: number } }).stockChange : event.details as { oldQuantity: number; newQuantity: number });
    expect(events[0].oldQuantity).toBe(10);
    expect(events[1].oldQuantity).toBe(events[0].newQuantity);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).stockQuantity).toBe(events[1].newQuantity);
  });

  it("preserves a concurrent adjustment during a details-only material edit", async () => {
    const before = await material();
    expect((await adjustStock(request("POST", { quantityDelta: 5, reasonCode: "STOCK_RECEIVED" }), params(before.id))).status).toBe(200);
    expect((await editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id))).status).toBe(200);
    const event = (await logs()).find((row) => row.action === "MATERIAL_UPDATED")!;
    expect(event.details).toMatchObject({ before: { stockQuantity: 15 }, after: { stockQuantity: 15, pricePerMeter: 125 } });
    expect(event.details).not.toHaveProperty("stockChange");
  });

  it("serializes archive and adjustment without a stock event after archival", async () => {
    const before = await material();
    const [archived, adjusted] = await Promise.all([
      availability(request("PATCH", { availability: "UNAVAILABLE" }), params(before.id)),
      adjustStock(request("POST", { quantityDelta: 1, reasonCode: "STOCK_RECEIVED" }), params(before.id)),
    ]);
    expect(archived.status).toBe(200);
    expect([200, 409]).toContain(adjusted.status);
    const events = await logs();
    const archive = events.find((event) => event.action === "MATERIAL_ARCHIVED")!;
    const stock = events.find((event) => event.action === "STOCK_ADJUSTED");
    expect(archive.details).toMatchObject({ before: { stockQuantity: stock ? 11 : 10 }, after: { availability: "UNAVAILABLE" } });
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).stockQuantity).toBe(stock ? 11 : 10);
  });

  it("holds the actor snapshot stable until mutation and audit commit", async () => {
    const before = await material();
    let release: () => void = () => {};
    let entered: () => void = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    auditWrite.mockImplementationOnce(async (tx, event) => { entered(); await hold; return actualWrite(tx, event); });
    const editing = editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id));
    await ready;
    const renaming = prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Renamed concurrently" } }).then((profile) => profile);
    try {
      await vi.waitFor(async () => {
        const waiting = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND query ILIKE '%UPDATE%UserProfile%'`);
        expect(waiting.rows[0].count).toBe(1);
      }, { timeout: 2000, interval: 20 });
    } finally { release(); }
    expect((await editing).status).toBe(200);
    await renaming;
    expect((await logs())[0].actorName).toBe("Inventory ADMIN");
  });

  it("waits for a concurrently created quotation dependency before permanent deletion", async () => {
    const before = await material();
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      const quotationId = `q${randomUUID()}`;
      await connection.query('INSERT INTO public."Quotation" (id, "clientName", "updatedAt") VALUES ($1, $2, NOW())', [quotationId, "Concurrent fixture"]);
      await connection.query('INSERT INTO public."QuotationItem" (id, "quotationId", "materialId", quantity, subtotal) VALUES ($1, $2, $3, 1, 100)', [randomUUID(), quotationId, before.id]);
      const deleting = deleteMaterial(request("DELETE"), params(before.id));
      try {
        await vi.waitFor(async () => {
          const waiting = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query ILIKE '%Material%FOR UPDATE%'`);
          expect(waiting.rows[0].count).toBe(1);
        }, { timeout: 2000, interval: 20 });
      } finally { await connection.query("COMMIT"); }
      expect((await deleting).status).toBe(409);
      expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
      expect(await logs()).toHaveLength(0);
    } finally { connection.release(); }
  });

  it("snapshots a stock update from another transaction before applying a waiting adjustment", async () => {
    const before = await material();
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query('UPDATE public."Material" SET "stockQuantity" = "stockQuantity" - 3 WHERE id = $1', [before.id]);
      const adjusting = adjustStock(request("POST", { quantityDelta: 2, reasonCode: "STOCK_RECEIVED" }), params(before.id));
      try {
        await vi.waitFor(async () => {
          const waiting = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database()
            AND wait_event_type = 'Lock' AND query ILIKE '%Material%FOR UPDATE%'`);
          expect(waiting.rows[0].count).toBe(1);
        }, { timeout: 2000, interval: 20 });
      } finally { await connection.query("COMMIT"); }
      expect((await adjusting).status).toBe(200);
      expect((await logs())[0].details).toMatchObject({ oldQuantity: 7, newQuantity: 9, quantityDelta: 2 });
    } finally { connection.release(); }
  });

  it.each(["create", "edit", "archive", "restore", "delete", "stock"])("rolls back %s on a genuine SQL audit persistence failure", async (path) => {
    const before = await material({ availability: path === "restore" ? "UNAVAILABLE" : "AVAILABLE" });
    const body = createBody();
    await rejectAudit();
    const response = path === "create" ? await createMaterial(request("POST", body)) :
      path === "edit" ? await editMaterial(request("PUT", { pricePerMeter: 125, stockQuantity: 12, reasonCode: "STOCK_RECEIVED" }), params(before.id)) :
      path === "archive" || path === "restore" ? await availability(request("PATCH", { availability: path === "archive" ? "UNAVAILABLE" : "AVAILABLE" }), params(before.id)) :
      path === "delete" ? await deleteMaterial(request("DELETE"), params(before.id)) :
      await adjustStock(request("POST", { quantityDelta: 1, reasonCode: "STOCK_RECEIVED" }), params(before.id));
    expect(response.status).toBe(500);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await prisma.material.count({ where: { sku: body.sku } })).toBe(0);
    expect(await logs()).toHaveLength(0);
  });

  it("keeps deletion snapshots after the material and recorded actor names change", async () => {
    const before = await material();
    expect((await deleteMaterial(request("DELETE"), params(before.id))).status).toBe(200);
    expect(await prisma.material.findUnique({ where: { id: before.id } })).toBeNull();
    await prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Later name" } });
    const [event] = await logs();
    expect(readAuditEvent(event)).toMatchObject({ action: "MATERIAL_DELETED", actor: { name: "Inventory ADMIN", role: "ADMIN" },
      target: { id: before.id, name: before.name, reference: before.sku }, details: { before: materialSnapshot(before) } });
    expect((await getAuditLog(prisma, ids.ADMIN, event.id))?.event.details).toEqual({ before: materialSnapshot(before) });
  });

  it.each(["quotation", "sale"])("retains the permanent-delete dependency guard for a saved %s", async (reference) => {
    const before = await material();
    if (reference === "quotation") {
      await prisma.quotation.create({ data: { clientName: "Fixture", items: { create: { materialId: before.id, quantity: 1, subtotal: 100 } } } });
    } else {
      await prisma.sale.create({ data: { invoiceNumber: `INV-${randomUUID()}`, totalAmount: 100, amountPaid: 100,
        items: { create: { materialId: before.id, quantity: 1, priceSold: 100, subtotal: 100, nameSnapshot: before.name, unitTypeSnapshot: before.unitType } } } });
    }
    const response = await deleteMaterial(request("DELETE"), params(before.id));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "MATERIAL_IN_USE" });
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect(await logs()).toHaveLength(0);
  });

  it("records sensitive permission denials and excludes ordinary list requests", async () => {
    actorId = ids.EMPLOYEE;
    const employeeProfile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
    loginState.mockResolvedValue({ status: "complete", profile: employeeProfile });
    const before = await material();
    const responses = await Promise.all([
      createMaterial(request("POST", createBody())), editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id)),
      availability(request("PATCH", { availability: "UNAVAILABLE" }), params(before.id)), deleteMaterial(request("DELETE"), params(before.id)),
    ]);
    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
    const denied = await allNewLogs();
    expect(denied).toHaveLength(4);
    expect(denied.every((event) => event.action === "SECURITY_ACTION_DENIED" && event.outcome === "BLOCKED" && (event.details as { requestedAction: string }).requestedAction === "MANAGE_CATALOG")).toBe(true);
    expect((await listMaterials(new Request("http://local/api/materials"))).status).toBe(200);
    expect(await allNewLogs()).toHaveLength(4);
  });

  it.each(["role", "disabled", "sync"])("rechecks the locked actor after authorization for %s changes", async (change) => {
    const before = await material();
    const old = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
    authorize.mockImplementationOnce(async () => {
      await prisma.userProfile.update({ where: { userId: actorId }, data: change === "role" ? { role: "EMPLOYEE" } : change === "disabled" ? { isActive: false } : { authSyncPending: true } });
      return { ...old, id: old.userId, email: "inventory@example.com" };
    });
    expect((await editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id))).status).toBe(403);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).toEqual(before);
    expect((await allNewLogs()).some((event) => event.action === "SECURITY_ACTION_DENIED")).toBe(true);
    expect(await logs()).toHaveLength(0);
  });

  it("keeps denials effective when their audit cannot be stored", async () => {
    actorId = ids.EMPLOYEE;
    auditWrite.mockRejectedValue(new Error("private-database-error"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await createMaterial(request("POST", createBody()))).status).toBe(403);
      expect(spy.mock.calls.flat().join(" ")).not.toContain("private-database-error");
    } finally { spy.mockRestore(); }
  });

  it("rejects cross-origin writes and malformed JSON before any inventory change", async () => {
    const crossOrigin = new Request("http://local/api/materials", { method: "POST", headers: { Origin: "http://other", "Content-Type": "application/json" }, body: "{}" });
    expect((await createMaterial(crossOrigin)).status).toBe(403);
    const malformed = new Request("http://local/api/materials", { method: "POST", headers: { Origin: "http://local", "Content-Type": "application/json" }, body: "{" });
    expect((await createMaterial(malformed)).status).toBe(400);
    expect(await allNewLogs()).toHaveLength(0);
  });

  it("makes every new business action visible to Admins, including Owner actions and system import runs", async () => {
    actorId = ids.OWNER;
    const response = await createMaterial(request("POST", createBody()));
    const before = await response.json();
    await availability(request("PATCH", { availability: "UNAVAILABLE" }), params(before.id));
    await availability(request("PATCH", { availability: "AVAILABLE" }), params(before.id));
    await adjustStock(request("POST", { quantityDelta: -1, reasonCode: "DAMAGED" }), params(before.id));
    await editMaterial(request("PUT", { pricePerMeter: 125 }), params(before.id));
    await deleteMaterial(request("DELETE"), params(before.id));
    await importCatalog(pool, [variant()], true);
    const parsed = parseAuditLogQuery(new URLSearchParams({ category: "BUSINESS", pageSize: "50" }));
    const list = await listAuditLogs(prisma, ids.ADMIN, parsed);
    for (const event of await logs()) {
      expect(list.filterOptions.actions.map((option) => option.value)).toContain(event.action);
      expect((await getAuditLog(prisma, ids.ADMIN, event.id))?.event.action).toBe(event.action);
    }
  });

  it("imports actual changes with one system actor, shared run correlation and complete counts", async () => {
    const imported = variant();
    const result = await importCatalog(pool, [imported]);
    expect(result).toMatchObject({ selected: 1, inserted: 1, updated: 0, unchanged: 0, coverageBackfilled: 0 });
    const events = await logs();
    expect(events.map((event) => event.action)).toEqual(["MATERIAL_CREATED", "CATALOG_IMPORTED"]);
    expect(events.every((event) => event.actorId === "system:catalog-import" && event.actorName === "System / Catalog import" && event.source === "CLI" && event.correlationId === result.correlationId && event.targetUserId === null)).toBe(true);
    expect(events.at(-1)?.details).toMatchObject({ selected: 1, inserted: 1, updated: 0, unchanged: 0, unavailableOnly: false, coverageBackfilled: 0 });
  });

  it("preserves existing import stock/reorder/archive values even when fulfillment and specs change", async () => {
    const imported = variant();
    const before = await material({ sku: imported.sku, stockQuantity: 7, reorderLevel: 3, availability: "UNAVAILABLE", canSellDirectly: false });
    const result = await importCatalog(pool, [{ ...imported, unitPrice: 125, fulfillmentMode: "MADE_TO_ORDER" }]);
    expect(result).toMatchObject({ inserted: 0, updated: 1, unchanged: 0 });
    const after = await prisma.material.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toMatchObject({ stockQuantity: 7, reorderLevel: 3, availability: "UNAVAILABLE", fulfillmentMode: "MADE_TO_ORDER", pricePerMeter: 125, canSellDirectly: false });
    expect((await logs())[0].details).toEqual({ before: materialSnapshot(before), after: materialSnapshot(after) });
  });

  it.each([
    ["SPANDREL", "METER", true], ["STEEL_DECKING", "METER", true],
    ["SPANDREL", "PIECE", true], ["SPANDREL", "BOX", true],
    ["ROOFING", "METER", true], ["ACCESSORIES", "PIECE", true], ["ACCESSORIES", "METER", false],
  ] as const)("imports new %s/%s with eligibility %s and preserves both stored overrides", async (category, unitType, enabled) => {
    const imported = variant({ category, unitType, effectiveCoverage: unitType === "METER" ? 1 : null });
    expect((await importCatalog(pool, [imported])).inserted).toBe(1);
    const created = await prisma.material.findUniqueOrThrow({ where: { sku: imported.sku } });
    expect(created.canSellDirectly).toBe(enabled);
    for (const canSellDirectly of [false, true]) {
      const before = await prisma.material.update({ where: { id: created.id }, data: { canSellDirectly } });
      const changed = { ...imported, unitPrice: before.pricePerMeter + 5 };
      expect((await importCatalog(pool, [changed])).updated).toBe(1);
      const after = await prisma.material.findUniqueOrThrow({ where: { id: created.id } });
      expect(after).toEqual({ ...before, pricePerMeter: changed.unitPrice, updatedAt: after.updatedAt });
      expect((await importCatalog(pool, [changed])).unchanged).toBe(1);
      expect(await prisma.material.findUniqueOrThrow({ where: { id: created.id } })).toEqual(after);
    }
  });

  it("offers all seven previously disabled decking variants after individual authorized fixture edits at current server rates", async () => {
    const unrelated = await material({ canSellDirectly: false });
    const othersBefore = await prisma.material.findMany({ orderBy: { id: "asc" } });
    for (const [index, variant] of STEEL_DECKING_VARIANTS.entries()) {
      const { unitPrice, ...fields } = variant;
      const panelCount = variant.profile === "WEBDECK" ? 10 : variant.widthMm === 609.6 ? 22 : 40;
      const panelCuts = [{ panelCount, panelLengthM: 6 }];
      const billableMeters = panelCount * 6;
      // Prisma's unchanged false default models the original catalog setup.
      const before = await material({ ...fields, sku: `PHASE6-${randomUUID()}-${variant.sku}`, pricePerMeter: unitPrice, stockQuantity: 0, reorderLevel: 0 });
      expect(before.canSellDirectly).toBe(false);
      expect(() => upsertPanelCartLine([], before, panelCuts, null)).toThrow(/disabled/);
      actorId = index % 2 ? ids.OWNER : ids.ADMIN;
      const edited = await editMaterial(request("PUT", { pricePerMeter: before.pricePerMeter, canSellDirectly: true }), params(before.id));
      expect(edited.status).toBe(200);
      const saved = await prisma.material.findUniqueOrThrow({ where: { id: before.id } });
      expect(saved).toEqual({ ...before, canSellDirectly: true, updatedAt: saved.updatedAt });
      const catalog = await (await listMaterials(request("GET"))).json() as Material[];
      const product = catalog.find(({ id }) => id === saved.id)!;
      const cart = upsertPanelCartLine([], product, panelCuts, null);
      expect(cart[0]).toMatchObject({ quantity: billableMeters, customPrice: unitPrice, panelCuts });
      expect(getCartLineSubtotal(cart[0])).toBe(billableMeters * unitPrice);
      const input = parseSaleCheckoutRequest({ paymentMethod: "GCASH", customerName: "Fixture buyer", customerPhone: "09123456789", items: [
        { materialId: saved.id, expectedUnitType: "METER", expectedUnitPrice: unitPrice, panelCuts },
      ] });
      if (input.mode !== "DIRECT") throw new Error("Expected direct fixture input.");
      expect(prepareDirectSale({ ...input, materials: [product] })).toMatchObject({ totalAmount: billableMeters * unitPrice,
        items: [{ quantity: billableMeters, priceSold: unitPrice, subtotal: billableMeters * unitPrice,
          panelRequirementSnapshot: { kind: "DECKING", totalPanelCount: panelCount } }] });
      await availability(request("PATCH", { availability: "UNAVAILABLE" }), params(saved.id));
      const archived = await prisma.material.findUniqueOrThrow({ where: { id: saved.id } });
      expect(archived.canSellDirectly).toBe(true);
      expect(() => upsertPanelCartLine([], archived, panelCuts, null)).toThrow(/archived/);
      expect(() => prepareDirectSale({ ...input, materials: [archived] })).toThrow(/unavailable/);
      expect((await (await listMaterials(request("GET"))).json() as Material[]).some(({ id }) => id === saved.id)).toBe(false);
    }
    expect(await prisma.material.findMany({ where: { id: { in: othersBefore.map(({ id }) => id) } }, orderBy: { id: "asc" } })).toEqual(othersBefore);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: unrelated.id } })).toEqual(unrelated);
  });

  it("creates no material-change events or timestamp updates on identical import reruns", async () => {
    const variants = [variant(), variant({ category: "ROOFING", unitType: "METER", effectiveCoverage: null, profile: "RIBTYPE" })];
    await importCatalog(pool, variants);
    const before = await prisma.material.findMany({ where: { sku: { in: variants.map((row) => row.sku) } }, orderBy: { sku: "asc" } });
    previousLogIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map(({ id }) => id);
    const rerun = await importCatalog(pool, variants);
    expect(rerun).toMatchObject({ selected: 2, inserted: 0, updated: 0, unchanged: 2, coverageBackfilled: 0 });
    expect((await logs()).map((event) => event.action)).toEqual(["CATALOG_IMPORTED"]);
    expect(await prisma.material.findMany({ where: { sku: { in: variants.map((row) => row.sku) } }, orderBy: { sku: "asc" } })).toEqual(before);
  });

  it.each([null, 0, -1])("keeps unselected roof coverage unchanged for %j", async (effectiveCoverage) => {
    const before = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage });
    const result = await importCatalog(pool, []);
    expect(result.coverageBackfilled).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: before.id } })).effectiveCoverage).toBe(effectiveCoverage);
    expect((await logs()).map(({ action }) => action)).toEqual(["CATALOG_IMPORTED"]);
  });

  it.each(["RIBTYPE", "CORRUGATED"])("backfills only a selected confirmed %s roof and preserves other products", async (profile) => {
    const selected = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage: null });
    const other = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage: 0.762, profile: "CUSTOM" });
    const result = await importCatalog(pool, [variant({ sku: selected.sku!, category: "ROOFING", unitType: "METER", profile, effectiveCoverage: null })]);
    expect(result.coverageBackfilled).toBe(1);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: selected.id } })).effectiveCoverage).toBe(ROOFING_RIBTYPE_EFFECTIVE_COVERAGE_M);
    expect(await prisma.material.findUniqueOrThrow({ where: { id: other.id } })).toEqual(other);
  });

  it("accepts decking create/edit/list requests with direct-sale defaults on and existing authorization", async () => {
    const response = await createMaterial(request("POST", { ...createBody(), category: "STEEL_DECKING", unitType: "METER",
      profile: "WEBDECK", widthMm: 1219.2, thicknessMm: 0.8, effectiveCoverage: 1, fulfillmentMode: "MADE_TO_ORDER" }));
    expect(response.status).toBe(201);
    const deck = await response.json();
    expect(deck).toMatchObject({ category: "STEEL_DECKING", canSellDirectly: true, effectiveCoverage: 1, stockQuantity: 0 });
    expect((await editMaterial(request("PUT", { pricePerMeter: 555, category: "STEEL_DECKING" }), params(deck.id))).status).toBe(200);
    expect((await (await listMaterials(request("GET"))).json()).some((row: Material) => row.id === deck.id)).toBe(true);
    actorId = ids.EMPLOYEE;
    expect((await editMaterial(request("PUT", { pricePerMeter: 550 }), params(deck.id))).status).toBe(403);
  });

  it("limits unavailable-only imports and skips the global coverage backfill", async () => {
    const roof = await material({ category: "ROOFING", unitType: "METER", effectiveCoverage: null });
    const active = variant();
    const archived = variant({ availability: "UNAVAILABLE" });
    const result = await importCatalog(pool, [active, archived], true);
    expect(result).toMatchObject({ selected: 1, inserted: 1, coverageBackfilled: 0, unavailableOnly: true });
    expect(await prisma.material.count({ where: { sku: active.sku } })).toBe(0);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: roof.id } })).effectiveCoverage).toBeNull();
    expect((await prisma.material.findUniqueOrThrow({ where: { sku: archived.sku } })).availability).toBe("UNAVAILABLE");
  });

  it("serializes overlapping import runs and suppresses duplicate material events", async () => {
    const imported = variant();
    const results = await Promise.all([importCatalog(pool, [imported]), importCatalog(pool, [imported])]);
    expect(results.map((result) => result.inserted).sort()).toEqual([0, 1]);
    expect(results.map((result) => result.unchanged).sort()).toEqual([0, 1]);
    expect((await logs()).filter((event) => event.action === "MATERIAL_CREATED")).toHaveLength(1);
    expect((await logs()).filter((event) => event.action === "CATALOG_IMPORTED")).toHaveLength(2);
  });

  it.each(["ALL", "CATALOG_IMPORTED"])("rolls back the entire import if SQL rejects %s, including previously recorded rows", async (rejectedAction) => {
    const imported = variant({ availability: "UNAVAILABLE" });
    const failingPool = new pg.Pool({ connectionString: process.env.INVENTORY_AUDIT_TEST_DATABASE_URL, options: `-c roofing.inventory_test_reject=${rejectedAction}`, max: 1 });
    try { await expect(importCatalog(failingPool, [imported], true)).rejects.toThrow("Simulated inventory audit failure"); }
    finally { await failingPool.end(); }
    expect(await prisma.material.count({ where: { sku: imported.sku } })).toBe(0);
    expect(await logs()).toHaveLength(0);
  });

  it("rejects secret-bearing or inconsistent stock payloads in both TypeScript and SQL", async () => {
    const before = await material();
    const after = { ...before, stockQuantity: 12 };
    const event: AuditEvent<"STOCK_ADJUSTED"> = { ...materialAuditContext(auditActorFromProfile(await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } })), before),
      action: "STOCK_ADJUSTED", details: stockChangeSnapshot(before, after, { reasonCode: "STOCK_RECEIVED" }) };
    for (const details of [
      { ...event.details, token: "excluded-secret" }, { ...event.details, quantityDelta: 5 },
      { ...event.details, reasonCode: "DAMAGED", reasonLabel: "Damaged stock" },
      { ...event.details, otherReason: "Hidden comment" }, { ...event.details, reasonLabel: "Invented label" },
      { ...event.details, reasonCode: "OTHER", reasonLabel: "Other" },
      { ...event.details, reasonCode: "OTHER", reasonLabel: "Other", otherReason: "\u00a0Untrimmed\u00a0" },
    ]) {
      const unsafe = { ...event, details };
      expect(() => validateAuditEvent(unsafe)).toThrow("Invalid audit event payload");
      await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(unsafe)}::jsonb)`).rejects.toThrow("Invalid audit event payload");
    }
    expect(await logs()).toHaveLength(0);
  });
  it("locks units based on existing stock even when the edit would clear it", async () => {
    const product = await material();
    const response = await editMaterial(request("PUT", { pricePerMeter: 100, stockQuantity: 0, unitType: "BOX", reasonCode: "RECOUNT" }), params(product.id));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "MATERIAL_UNIT_LOCKED" });
    expect(await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).toEqual(product);
    expect(await logs()).toHaveLength(0);
  });

  it.each(["archived quotation", "voided sale"])("keeps units locked for %s references with zero stock", async (source) => {
    const product = await material({ stockQuantity: 0 });
    if (source === "archived quotation") await prisma.quotation.create({ data: { clientName: "Archived", status: "Pending", archivedAt: new Date(), totalAmount: 100,
      items: { create: { materialId: product.id, quantity: 1, subtotal: 100, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE" } } } });
    else await prisma.sale.create({ data: { invoiceNumber: `INV-VOID-${randomUUID()}`, customerName: "Voided", status: "VOIDED", totalAmount: 100,
      items: { create: { materialId: product.id, quantity: 1, priceSold: 100, subtotal: 100, nameSnapshot: product.name, unitTypeSnapshot: product.unitType } } } });
    const response = await editMaterial(request("PUT", { pricePerMeter: 100, unitType: "BOX" }), params(product.id));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "MATERIAL_UNIT_LOCKED" });
    expect(await logs()).toHaveLength(0);
  });

  it("allows unit edits for unused zero-stock products and rolls back a prohibited import", async () => {
    const unused = await material({ stockQuantity: 0 });
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, unitType: "BOX" }), params(unused.id))).status).toBe(200);
    const locked = await material();
    const newProduct = variant({ sku: `AAA-${randomUUID()}` });
    await expect(importCatalog(pool, [newProduct, variant({ sku: locked.sku!, unitType: "BOX" })])).rejects.toMatchObject({ code: "MATERIAL_UNIT_LOCKED", status: 409 });
    expect(await prisma.material.findUnique({ where: { sku: newProduct.sku } })).toBeNull();
    expect(await prisma.material.findUniqueOrThrow({ where: { id: locked.id } })).toEqual(locked);
  });

  it("serializes quotation issuance against unit edits", async () => {
    const product = await material({ stockQuantity: 0 });
    let release: () => void = () => {};
    let entered: () => void = () => {};
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const issuing = prisma.$transaction(async (tx) => {
      const quote = await createIssuedQuotation({ mode: "ESTIMATOR", clientName: "Race buyer", clientPhone: "09123456789", status: "Pending",
        estimator: { manualAddOns: [{ id: "race", materialId: product.id, quantity: 1 }] } }, tx);
      entered(); await hold; return quote;
    });
    await ready;
    const editing = editMaterial(request("PUT", { pricePerMeter: 100, unitType: "BOX" }), params(product.id));
    try {
      await vi.waitFor(async () => {
        const waiting = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND query ILIKE '%Material%FOR UPDATE%'`);
        expect(waiting.rows[0].count).toBe(1);
      }, { timeout: 2000, interval: 20 });
    } finally { release(); }
    const quote = await issuing;
    expect(quote.items[0].unitTypeSnapshot).toBe("PIECE");
    expect((await editing).status).toBe(409);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: product.id } })).unitType).toBe("PIECE");
  });

  it("validates and audits maximums, retains omitted limits and clears them on meter transitions", async () => {
    const response = await createMaterial(request("POST", { ...createBody(), stockQuantity: 0, minimumSaleQuantity: 75, maximumSaleQuantity: 5000 }));
    const created = await response.json(); expect(response.status).toBe(201);
    expect(created).toMatchObject({ minimumSaleQuantity: 75, maximumSaleQuantity: 5000 });
    const omitted = await editMaterial(request("PUT", { pricePerMeter: 100 }), params(created.id));
    expect((await omitted.json()).maximumSaleQuantity).toBe(5000);
    const invalid = await editMaterial(request("PUT", { pricePerMeter: 100, minimumSaleQuantity: 5001 }), params(created.id));
    expect(invalid.status).toBe(400);
    expect((await prisma.material.findUniqueOrThrow({ where: { id: created.id } })).minimumSaleQuantity).toBe(75);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, maximumSaleQuantity: 100 }), params(created.id))).status).toBe(200);
    expect((await logs()).some((entry) => JSON.stringify(entry.details).includes('"maximumSaleQuantity":100'))).toBe(true);
    const cleared = await editMaterial(request("PUT", { pricePerMeter: 100, maximumSaleQuantity: null }), params(created.id));
    expect((await cleared.json()).maximumSaleQuantity).toBeNull();
    const meter = await editMaterial(request("PUT", { pricePerMeter: 100, unitType: "METER", minimumSaleQuantity: 100, maximumSaleQuantity: 1 }), params(created.id));
    expect(meter.status).toBe(200); expect(await meter.json()).toMatchObject({ minimumSaleQuantity: null, maximumSaleQuantity: null });
  });
  it.each([0, -1, 1.5, 2147483648, "Infinity", 74])("rejects invalid or inverted catalog maximum %s", async (maximumSaleQuantity) => {
    const response = await createMaterial(request("POST", { ...createBody(), minimumSaleQuantity: 75, maximumSaleQuantity }));
    expect(response.status).toBe(400);
  });
  it("validates and audits configured minima, preserves omitted settings and clears an allowed meter transition", async () => {
    const response = await createMaterial(request("POST", { ...createBody(), stockQuantity: 0, minimumSaleQuantity: 75 }));
    const created = await response.json(); expect(response.status).toBe(201); expect(created.minimumSaleQuantity).toBe(75);
    const omitted = await editMaterial(request("PUT", { pricePerMeter: 100 }), params(created.id));
    expect((await omitted.json()).minimumSaleQuantity).toBe(75);
    expect((await editMaterial(request("PUT", { pricePerMeter: 100, minimumSaleQuantity: 25 }), params(created.id))).status).toBe(200);
    const updatedLogs = await logs(); expect(updatedLogs.some((entry) => JSON.stringify(entry.details).includes('"minimumSaleQuantity":25'))).toBe(true);
    const meter = await editMaterial(request("PUT", { pricePerMeter: 100, unitType: "METER", minimumSaleQuantity: 100 }), params(created.id));
    expect(meter.status).toBe(200); expect((await meter.json()).minimumSaleQuantity).toBeNull();
  });
  it.each([0, -1, 1.5, 2147483648, "Infinity"])("rejects directly submitted invalid catalog minimum %s", async (minimumSaleQuantity) => {
    const response = await createMaterial(request("POST", { ...createBody(), minimumSaleQuantity }));
    expect(response.status).toBe(400); expect(await response.json()).toHaveProperty("error");
  });

});
