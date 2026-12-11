import { randomUUID } from "node:crypto";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { Prisma, PrismaClient, type Material, type UserRole } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, validateAuditEvent, type AuditEvent } from "./contract";
import { auditSqlContract } from "./sql-contract";
import { parseAuditLogQuery } from "./query";
import { materialAuditEvent } from "./test-fixtures";
import { manilaToday } from "@/lib/analytics-dates";
import { matchesInventoryExport, parseInventoryExportQuery } from "@/lib/catalog/export-query";

const { authorize, loginState, auditWrite } = vi.hoisted(() => ({ authorize: vi.fn(), loginState: vi.fn(), auditWrite: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: authorize, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: loginState }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/prisma", async () => {
  const connectionString = process.env.EXPORT_AUDIT_TEST_DATABASE_URL;
  if (!connectionString) return { prisma: {} };
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(/^\/roofing_export_review_[a-f0-9]{8}$/.test(url.pathname) || (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Export integration tests require an isolated loopback export or CI database.");
  }
  return { prisma: new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 1 })) }) };
});
import { prisma } from "@/lib/prisma";
import { GET as inventoryRoute } from "../../app/api/materials/export/route";
import { GET as salesRoute } from "../../app/api/sales/export/route";
import { GET as analyticsRoute } from "../../app/api/analytics/export/route";
import { GET as auditRoute } from "../../app/api/audit-logs/export/route";
import { GET as quotationsRoute } from "../../app/api/quotations/export/route";
import { formatQuotationNumber } from "@/lib/quotations/document";
import { listAuditLogs, getAuditLog } from "./service";
import { exportAuditCsv } from "./exports";
import { processSaleCheckout } from "@/lib/sales/process-checkout";
import { quotationAuditContext, quotationSnapshot } from "@/lib/quotations/audit";
import { quotationDetailInclude } from "@/lib/quotations/query";
import { quotationMatchesIssuedView } from "@/lib/quotation-types";
import { auditReadError } from "./http";
const { writeAuditEvent: actualWrite } = await vi.importActual<typeof import("./write")>("./write");

const ids = { OWNER: "b0000000-0000-4000-8000-000000000001", ADMIN: "b0000000-0000-4000-8000-000000000002", EMPLOYEE: "b0000000-0000-4000-8000-000000000003", PEER: "b0000000-0000-4000-8000-000000000004" };
let actorId: string = ids.ADMIN;
let baselineIds: string[] = [];
let prefix = "";
let pool: pg.Pool;
const today = manilaToday();
const request = (path: string, filters = "") => new Request(`http://local/api/${path}?${filters}`, { headers: { "User-Agent": "Mozilla Windows Chrome/123 raw-secret", "X-Forwarded-For": "203.0.113.1", Cookie: "private-cookie" } });
const auditFilters = (extra = "") => {
  const params = new URLSearchParams({ category: "ALL", from: today, to: today });
  for (const [key, value] of new URLSearchParams(extra)) params.set(key, value);
  return params.toString();
};
const inventoryRequest = (extra = "") => request("materials/export", `q=${prefix}&${extra}`);
const salesRequest = (extra = "") => request("sales/export", `from=${today}&to=${today}&q=${prefix}&${extra}`);
const analyticsRequest = () => request("analytics/export", "from=2001-02-01&to=2001-02-03");
const quotationsRequest = (extra = "") => request("quotations/export", `q=${prefix}&${extra}`);
const events = () => prisma.accountChangeLog.findMany({ where: { id: { notIn: baselineIds }, action: { in: ["INVENTORY_CSV_GENERATED", "SALES_CSV_GENERATED", "QUOTATIONS_CSV_GENERATED", "AUDIT_CSV_GENERATED"] } }, orderBy: { createdAt: "asc" } });
async function material(data: Partial<Material> = {}) {
  return prisma.material.create({ data: { canSellDirectly: true, name: `${prefix} bolt`, sku: `${prefix}-${randomUUID()}`, category: "HARDWARE", unitType: "PIECE", fulfillmentMode: "STOCKED", pricePerMeter: 10, stockQuantity: 20, ...data } });
}
async function sale(method = "CASH", extras: { status?: "COMPLETED" | "VOIDED"; fulfillment?: "PICKUP" | "DELIVERY"; quotationId?: string } = {}) {
  const invoiceNumber = `${prefix}-${randomUUID()}`;
  return prisma.sale.create({ data: { invoiceNumber, customerName: `${prefix} customer`, totalAmount: 100, amountPaid: 25, paymentMethod: method, createdByUserId: ids.EMPLOYEE, ...extras,
    payments: { create: { paymentNumber: `PAY-${invoiceNumber}`, sequence: 1, paymentMethod: method, amountApplied: 25, amountTendered: 25, changeDue: 0, paidAt: new Date() } } } });
}
// Parse quoted CSV including doubled quotes and embedded CR/LF for row counts.
function csvRows(csv: string) {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (char === '"') { if (quoted && csv[index + 1] === '"') { cell += '"'; index++; } else quoted = !quoted; }
    else if (char === "," && !quoted) { row.push(cell); cell = ""; }
    else if (char === "\n" && !quoted) { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += char;
  }
  row.push(cell); rows.push(row); return rows;
}
async function csv(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
  const text = await response.text();
  const rows = csvRows(text);
  expect(rows.length - 1).toBe(Number(response.headers.get("X-Export-Row-Count")));
  return { text, rows };
}
async function personal(role: keyof typeof ids, name: string) {
  const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: ids[role] } });
  return actualWrite(prisma, { action: "LOGIN_COMPLETED", actor: auditActorFromProfile(profile), subject: auditSubjectFromProfile(profile),
    target: { type: "AUTHENTICATION", id: profile.userId, reference: `${prefix}-${name}`, name: `${prefix}-${name}` }, outcome: "SUCCESS", source: "APP", details: { verificationRequired: profile.role !== "EMPLOYEE" } });
}

describe.skipIf(!process.env.EXPORT_AUDIT_TEST_DATABASE_URL)("audited server CSV exports on PostgreSQL", () => {
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.EXPORT_AUDIT_TEST_DATABASE_URL, max: 3 });
    await prisma.userProfile.updateMany({ where: { role: "OWNER", userId: { not: ids.OWNER } }, data: { role: "EMPLOYEE" } });
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION public.roofing_export_test_reject() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
      BEGIN IF current_setting('roofing.export_test_reject', true) = 'on' AND NEW.action IN ('INVENTORY_CSV_GENERATED','SALES_CSV_GENERATED','QUOTATIONS_CSV_GENERATED','AUDIT_CSV_GENERATED') THEN
        RAISE EXCEPTION 'synthetic-private-database-failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'roofing_export_test_reject') THEN
      CREATE TRIGGER roofing_export_test_reject BEFORE INSERT ON public."AccountChangeLog" FOR EACH ROW EXECUTE FUNCTION public.roofing_export_test_reject(); END IF; END $$`);
    await prisma.$executeRawUnsafe("REVOKE ALL ON FUNCTION public.roofing_export_test_reject() FROM PUBLIC");
  });
  beforeEach(async () => {
    vi.resetAllMocks(); prefix = `export-${randomUUID().slice(0, 8)}`; actorId = ids.ADMIN;
    await prisma.userProfile.updateMany({ where: { role: "OWNER", userId: { not: ids.OWNER } }, data: { role: "EMPLOYEE" } });
    for (const [key, userId] of Object.entries(ids)) {
      const data = { displayName: `Export ${key}`, role: (key === "PEER" ? "ADMIN" : key) as UserRole, isActive: true, authSyncPending: false };
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    }
    authorize.mockImplementation(async () => {
      const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: actorId } });
      return profile.isActive && !profile.authSyncPending ? { ...profile, id: actorId, email: "export@example.invalid" } : NextResponse.json({ error: "Forbidden" }, { status: 403 });
    });
    loginState.mockResolvedValue({ status: "anonymous" });
    auditWrite.mockImplementation(actualWrite);
    baselineIds = (await prisma.accountChangeLog.findMany({ select: { id: true } })).map((row) => row.id);
  });
  afterAll(async () => { await prisma?.$disconnect(); await pool?.end(); });

  it("keeps the installed SQL contract in parity", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_audit_contract() AS contract`;
    expect(row.contract).toEqual(auditSqlContract());
  });

  it("exports Steel decking through the shared filter and the upgraded SQL audit contract", async () => {
    await material({ category: "STEEL_DECKING", unitType: "METER", name: `${prefix} Flatdeck 24-inch`, effectiveCoverage: 0.46,
      pricePerMeter: 350, canSellDirectly: false, fulfillmentMode: "MADE_TO_ORDER" });
    await material({ category: "SPANDREL", name: `${prefix} other product` });
    const { rows, text } = await csv(await inventoryRoute(inventoryRequest("category=STEEL_DECKING&fulfillment=MADE_TO_ORDER")));
    expect(rows).toHaveLength(2);
    expect(text).toContain("Steel decking");
    const [event] = await events();
    expect(event.details).toMatchObject({ dataset: "INVENTORY", rowCount: 1, filters: { category: "STEEL_DECKING", fulfillment: "MADE_TO_ORDER" } });
  });
  it.each(["AVAILABLE", "UNAVAILABLE"] as const)("exports the configured moulding length and %s status in their named columns", async (availability) => {
    await material({ category: "SPANDREL", unitType: "PIECE", profile: "SPANDREL_MOULDING", ffdEligible: false,
      mouldingUsableLengthMm: 2123, fulfillmentMode: "MADE_TO_ORDER", availability });
    const { rows } = await csv(await inventoryRoute(inventoryRequest(`category=SPANDREL&availability=${availability}`)));
    expect(rows).toHaveLength(2);
    const lengthColumn = rows[0].indexOf("Usable moulding length (m)");
    const statusColumn = rows[0].indexOf("Status");
    expect(lengthColumn).toBeGreaterThanOrEqual(0);
    expect(statusColumn).toBeGreaterThanOrEqual(0);
    expect(rows[1][lengthColumn]).toBe("2.123");
    expect(rows[1][statusColumn]).toBe(availability === "AVAILABLE" ? "Active" : "Archived");
    const [event] = await events();
    expect(event.details).toMatchObject({ dataset: "INVENTORY", rowCount: 1, filters: { category: "SPANDREL", availability } });
  });
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("allows %s quotation export beyond the table page size and audits the summary", async (role) => {
    actorId = ids[role];
    await prisma.quotation.createMany({ data: Array.from({ length: 25 }, (_, i) => ({ clientName: `${prefix} client ${i}`, totalAmount: 66600, status: "Approved" })) });
    const response = await quotationsRoute(quotationsRequest("view=active"));
    expect(response.headers.get("X-Account-Id")).toBe(actorId);
    expect(response.headers.get("X-Account-Role")).toBe(role);
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const { rows } = await csv(response);
    expect(rows).toHaveLength(26);
    expect(rows[1][5]).toBe("66600.00");
    const [event] = await events();
    expect(event).toMatchObject({ action: "QUOTATIONS_CSV_GENERATED", actorId, actorRole: role, group: "QUOTATIONS" });
    expect(event.details).toMatchObject({ dataset: "QUOTATIONS", rowCount: 25, filters: { view: "active", q: prefix } });
    expect(JSON.stringify(event.details)).not.toMatch(/csvBody|private-cookie|raw-secret/);
  });
  it("exports line counts without customer phone numbers or calculation details", async () => {
    const item = await material();
    await prisma.quotation.create({ data: { clientName: `${prefix} summary`, clientPhone: "09123456789", totalAmount: 125,
      calculationSnapshot: { privateCalculation: "excluded-calculation" },
      items: { create: { materialId: item.id, quantity: 5, subtotal: 125 } } } });
    const { rows, text } = await csv(await quotationsRoute(quotationsRequest("view=active")));
    expect(rows[1][6]).toBe("1");
    expect(text).not.toMatch(/09123456789|excluded-calculation/);
  });
  it.each(["active", "sold", "rejected", "archived"] as const)("matches the %s lifecycle view and includes invoice references", async (view) => {
    const all = await Promise.all(["Pending", "Approved", "Rejected", "Converted to Sale", "Draft", "Pending", "Rejected"].map((status, i) =>
      prisma.quotation.create({ data: { clientName: `${prefix} ${i}`, status, totalAmount: 100,
        ...(i === 5 ? { archivedAt: new Date() } : {}) }, include: quotationDetailInclude })));
    const linked = await sale("CASH", { quotationId: all[6].id });
    const selected = await prisma.quotation.findMany({ where: { id: { in: all.map((quotation) => quotation.id) } }, include: quotationDetailInclude });
    const expected = selected.filter((quotation) => quotationMatchesIssuedView(quotation, view));
    const { rows } = await csv(await quotationsRoute(quotationsRequest(`view=${view}`)));
    expect(rows.slice(1).map((row) => row[0]).sort()).toEqual(expected.map((quotation) => formatQuotationNumber({ ...quotation, createdAt: quotation.createdAt.toISOString() })).sort());
    if (view === "sold") expect(rows.find((row) => row[9] === linked.invoiceNumber)).toBeDefined();
    if (view === "archived") { expect(rows[1][4]).toBe("Pending"); expect(rows[1][8]).not.toBe(""); }
  });
  it("searches by the displayed quotation reference without exporting other matching-view clients", async () => {
    const chosen = await prisma.quotation.create({ data: { clientName: `${prefix} chosen`, totalAmount: 100 } });
    await prisma.quotation.create({ data: { clientName: `${prefix} other` } });
    const reference = formatQuotationNumber({ ...chosen, createdAt: chosen.createdAt.toISOString() });
    const { rows } = await csv(await quotationsRoute(request("quotations/export", `view=active&q=${reference.toLowerCase()}`)));
    expect(rows).toHaveLength(2);
    expect(rows[1][0]).toBe(reference);
  });
  it.each(["view=drafts", "view=all", "view=active&view=sold", "role=OWNER", "page=2", "q=%00", `q=${"x".repeat(201)}`])("rejects invalid quotation export filter %s without an export event", async (query) => {
    expect((await quotationsRoute(request("quotations/export", query))).status).toBe(400);
    expect(await events()).toHaveLength(0);
  });
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("preserves %s inventory export access and immutable actor/filter snapshots", async (role) => {
    actorId = ids[role]; await material();
    const response = await inventoryRoute(inventoryRequest("category=HARDWARE&fulfillment=STOCKED"));
    const { rows } = await csv(response);
    expect(rows).toHaveLength(2);
    const [event] = await events();
    expect(event).toMatchObject({ action: "INVENTORY_CSV_GENERATED", actorId, actorName: `Export ${role}`, actorRole: role, outcome: "SUCCESS", category: "BUSINESS", targetType: "EXPORT" });
    expect(event.details).toMatchObject({ dataset: "INVENTORY", rowCount: 1, filters: { q: prefix, category: "HARDWARE", fulfillment: "STOCKED", availability: "AVAILABLE" } });
    expect(JSON.stringify(event)).not.toMatch(/private-cookie|raw-secret|203\.0\.113\.1|csvBody/);
    expect(event.details).toMatchObject({ request: { browser: "CHROME", platform: "WINDOWS" } });
    await prisma.userProfile.update({ where: { userId: actorId }, data: { displayName: "Later rename" } });
    expect((await getAuditLog(prisma, ids.OWNER, event.id))?.event.actor.name).toBe(`Export ${role}`);
  });
  it.each(["AVAILABLE", "UNAVAILABLE"])("exports the entire filtered %s inventory dataset, matching the page predicates", async (availability) => {
    const all = await Promise.all([material(), material({ category: "ROOFING" }), material({ availability: "UNAVAILABLE" }), material({ fulfillmentMode: "MADE_TO_ORDER" })]);
    const params = `availability=${availability}&category=HARDWARE&fulfillment=STOCKED`;
    const query = parseInventoryExportQuery(new URL(inventoryRequest(params).url).searchParams);
    const expected = all.filter((row) => row.availability === availability && matchesInventoryExport(row, query));
    const response = await inventoryRoute(inventoryRequest(params));
    const { rows } = await csv(response);
    expect(rows.slice(1).map((row) => row[0]).sort()).toEqual(expected.map((row) => row.sku).sort());
    const statusColumn = rows[0].indexOf("Status");
    expect(statusColumn).toBeGreaterThanOrEqual(0);
    for (const row of rows.slice(1)) expect(row[statusColumn]).toBe(availability === "AVAILABLE" ? "Active" : "Archived");
  });
  it.each(["OWNER", "ADMIN"] as const)("preserves %s sales export permission and exports all selected rows beyond pagination", async (role) => {
    actorId = ids[role]; await Promise.all([sale(), sale("GCASH"), sale("BANK_TRANSFER")]);
    const response = await salesRoute(salesRequest("page=99&pageSize=1"));
    expect((await csv(response)).rows).toHaveLength(4);
    const [event] = await events();
    expect(event.details).toMatchObject({ dataset: "SALES", rowCount: 3, filters: { from: today, to: today, q: prefix } });
    expect(JSON.stringify(event.details)).not.toContain("pageSize");
  });
  it.each(["paymentMethod=GCASH", "fulfillment=DELIVERY", "status=VOIDED", "source=DIRECT"])("retains sales history filter %s", async (filter) => {
    await sale(); const chosen = await sale("GCASH", { fulfillment: "DELIVERY", status: "VOIDED" });
    const { rows } = await csv(await salesRoute(salesRequest(filter)));
    expect(rows.slice(1).map((row) => row[0])).toContain(chosen.invoiceNumber);
    expect(rows.length).toBe(filter === "source=DIRECT" ? 3 : 2);
  });

  it("exports complete performance, historical unit groups, Manila boundaries and all-date direct/quotation balances", async () => {
    const products = await Promise.all(Array.from({ length: 12 }, () => material()));
    const makeSale = async (date: string, options: { status?: "COMPLETED" | "VOIDED"; quotationId?: string; lines?: boolean; paid?: number } = {}) => {
      const invoice = `${prefix}-${randomUUID()}`;
      const lines = options.lines === false ? [] : products.map((product) => ({ materialId: product.id,
        quantity: 2, priceSold: 10, subtotal: 20, nameSnapshot: product.name, unitTypeSnapshot: "PIECE" }));
      if (lines.length) lines.push({ ...lines[0], quantity: 1.125, subtotal: 11.25, unitTypeSnapshot: "METER" }, { ...lines[0], quantity: 1, subtotal: 10 });
      return prisma.sale.create({ data: { invoiceNumber: invoice, customerName: `${prefix} =customer`, createdAt: new Date(date),
        totalAmount: lines.reduce((sum, line) => sum + line.subtotal, 0) + 5, deliveryFee: 5, amountPaid: options.paid ?? 1,
        paymentMethod: "CASH", paymentDueAt: new Date("2001-03-01T00:00:00Z"), createdByUserId: ids.ADMIN,
        status: options.status, quotationId: options.quotationId, items: { create: lines } } });
    };
    const selected = await makeSale("2001-01-31T16:00:00.000Z"); // First millisecond in Manila range.
    const last = await makeSale("2001-02-03T15:59:59.999Z", { lines: false, paid: 5 });
    const before = await makeSale("2001-01-31T15:59:59.999Z", { paid: 2 });
    const after = await makeSale("2001-02-03T16:00:00.000Z", { paid: 3 });
    const voided = await makeSale("2001-02-02T00:00:00Z", { status: "VOIDED", paid: 4 });
    const outsideProduct = await material({ name: `${prefix} outside-only` });
    await prisma.saleItem.create({ data: { saleId: before.id, materialId: outsideProduct.id, quantity: 1, priceSold: 0,
      subtotal: 0, nameSnapshot: outsideProduct.name, unitTypeSnapshot: "PIECE" } });
    const quotation = await prisma.quotation.create({ data: { clientName: prefix, totalAmount: 5, status: "Converted to Sale" } });
    const oldQuotation = await makeSale("2000-12-01T00:00:00Z", { lines: false, quotationId: quotation.id });
    const olderInvoices = await Promise.all(Array.from({ length: 25 }, () => makeSale("2000-12-02T00:00:00Z", { lines: false })));
    await prisma.salePayment.createMany({ data: [
      { saleId: selected.id, paymentNumber: `PAY-${randomUUID()}`, sequence: 1, amountApplied: 1, amountTendered: 1, changeDue: 0, paymentMethod: "CASH", paidAt: new Date("2001-01-31T16:00:00Z") },
      { saleId: before.id, paymentNumber: `PAY-${randomUUID()}`, sequence: 2, amountApplied: 2, amountTendered: 2, changeDue: 0, paymentMethod: "GCASH", paidAt: new Date("2001-02-03T15:59:59.999Z") },
      { saleId: after.id, paymentNumber: `PAY-${randomUUID()}`, sequence: 1, amountApplied: 3, amountTendered: 3, changeDue: 0, paymentMethod: "CASH", paidAt: new Date("2001-02-03T16:00:00Z") },
      { saleId: voided.id, paymentNumber: `PAY-${randomUUID()}`, sequence: 1, amountApplied: 4, amountTendered: 4, changeDue: 0, paymentMethod: "CASH", paidAt: new Date("2001-02-02T00:00:00Z") },
    ] });
    auditWrite.mockImplementation(async (tx, event) => {
      const [isolation] = await tx.$queryRaw<Array<{ transaction_isolation: string }>>`SHOW transaction_isolation`;
      expect(isolation.transaction_isolation).toBe("repeatable read");
      return actualWrite(tx, event);
    });
    const response = await analyticsRoute(analyticsRequest());
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    expect(response.headers.get("Content-Disposition")).toContain("sales-performance-2001-02-01-to-2001-02-03.csv");
    const { rows } = await csv(response);
    expect(rows.every((row) => row.length === 24)).toBe(true);
    const values = rows.slice(1).map((row) => Object.fromEntries(rows[0].map((key, i) => [key, row[i]])));
    const selectedSummary = values.filter((row) => row.Section === "SUMMARY" && row.Scope === "SELECTED_PERIOD");
    expect(selectedSummary.find((row) => row.Metric === "Invoice sales PHP")!.Value).toBe((selected.totalAmount + last.totalAmount).toFixed(2));
    expect(selectedSummary.find((row) => row.Metric === "Non-voided sale count")!.Value).toBe("2");
    expect(selectedSummary.find((row) => row.Metric === "Collections PHP (actual payment dates)")!.Value).toBe("3.00");
    const exportedProducts = values.filter((row) => row.Section === "PRODUCT");
    expect(exportedProducts).toHaveLength(13);
    expect(exportedProducts.some((row) => row["Record ID"] === outsideProduct.id)).toBe(false);
    expect(exportedProducts.find((row) => row["Record ID"] === products[0].id && row.Unit === "PIECE")).toMatchObject({ "Quantity sold": "3", "Sales PHP": "30.00", "Transaction count": "1" });
    expect(exportedProducts.find((row) => row.Unit === "METER")).toMatchObject({ "Quantity sold": "1.125", "Sales PHP": "11.25" });
    expect(values.filter((row) => row.Section === "TREND").map((row) => row["Transaction count"])).toEqual(["1", "0", "1"]);
    const openInvoices = values.filter((row) => row.Section === "OUTSTANDING_INVOICE");
    for (const invoice of olderInvoices) expect(openInvoices.some((row) => row["Record ID"] === invoice.id)).toBe(true);
    expect(openInvoices.find((row) => row["Record ID"] === oldQuotation.id)).toMatchObject({ "Sale source": "Quotation", "Balance PHP": "4.00", Scope: "ALL_DATES_AS_OF_EXPORT", "Period start": "", "Period end": "" });
    expect(openInvoices.find((row) => row["Record ID"] === before.id)!["Sale source"]).toBe("Direct");
    expect(openInvoices.some((row) => row["Record ID"] === voided.id || row["Record ID"] === last.id)).toBe(false);
    const outstanding = values.find((row) => row.Metric === "Remaining balance PHP")!;
    expect(Number(outstanding.Value)).toBeCloseTo(openInvoices.reduce((sum, row) => sum + Number(row["Balance PHP"]), 0), 2);
    expect(new Set(values.map((row) => row["As of (Asia/Manila)"])).size).toBe(1);
    const [event] = await events();
    expect(event).toMatchObject({ action: "SALES_CSV_GENERATED", targetName: "Sales performance CSV" });
    expect(event.details).toMatchObject({ filename: "sales-performance-2001-02-01-to-2001-02-03.csv", rowCount: rows.length - 1 });

    actorId = ids.OWNER;
    const empty = await csv(await analyticsRoute(request("analytics/export", "from=2002-01-01&to=2002-01-01")));
    expect(empty.rows.filter((row) => row[0] === "PRODUCT")).toHaveLength(0);
    expect(empty.rows.filter((row) => row[0] === "TREND")).toHaveLength(24);
    expect(empty.rows.some((row) => row[0] === "OUTSTANDING_INVOICE" && row[5] === oldQuotation.id)).toBe(true);
  });

  it.each(["from=2026-02-30&to=2026-03-01", "from=2026-11-02&to=2026-11-01", "from=2025-01-01&to=2026-01-02", "from=2026-11-01&to=2026-11-02&limit=8", "from=2026-11-01&from=2026-11-02&to=2026-11-02"])("rejects analytics filters before generating or auditing: %s", async (filters) => {
    expect((await analyticsRoute(request("analytics/export", filters))).status).toBe(400);
    expect(await events()).toHaveLength(0);
  });
  it.each([["sales", salesRoute], ["analytics", analyticsRoute], ["audit", auditRoute]] as const)("denies Employee %s export and records only the denial", async (_, route) => {
    actorId = ids.EMPLOYEE;
    expect((await route(request("export"))).status).toBe(403);
    expect(await events()).toHaveLength(0);
    expect(await prisma.accountChangeLog.findFirst({ where: { id: { notIn: baselineIds }, action: "SECURITY_ACTION_DENIED" } })).toMatchObject({ outcome: "BLOCKED" });
  });
  it.each([401, 403, 503])("blocks every export before dataset selection after auth %s", async (status) => {
    authorize.mockResolvedValue(NextResponse.json({ error: "Denied" }, { status }));
    for (const route of [inventoryRoute, salesRoute, analyticsRoute, quotationsRoute, auditRoute]) {
      const response = await route(request("export")); expect(response.status).toBe(status); expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    expect(await events()).toHaveLength(0);
  });
  it.each([["inventory", inventoryRoute, inventoryRequest], ["sales", salesRoute, salesRequest], ["analytics", analyticsRoute, analyticsRequest], ["quotations", quotationsRoute, quotationsRequest], ["audit", auditRoute, () => request("audit-logs/export", auditFilters())]] as const)("blocks %s serving when real SQL audit persistence fails", async (_, route, makeRequest) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    auditWrite.mockImplementation(async (tx, event) => { await tx.$queryRaw`SELECT set_config('roofing.export_test_reject', 'on', true)`; return actualWrite(tx, event); });
    try {
      const response = await route(makeRequest()); expect(response.status).toBe(500);
      expect(response.headers.get("Content-Type")).not.toContain("csv");
      expect(await response.text()).not.toContain("synthetic-private");
      expect(await events()).toHaveLength(0);
      expect(log.mock.calls.flat().join(" ")).toBe("[audit] CSV generation or audit persistence failed.");
    } finally { log.mockRestore(); }
    auditWrite.mockImplementation(actualWrite);
    expect((await route(makeRequest())).status).toBe(200);
    expect(await events()).toHaveLength(1);
  });
  it("rolls the event back if generation's transaction fails after insertion", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    auditWrite.mockImplementation(async (tx, event) => { await actualWrite(tx, event); throw new Error("private failure"); });
    try { expect((await inventoryRoute(inventoryRequest())).status).toBe(500); expect(await events()).toHaveLength(0); }
    finally { log.mockRestore(); }
  });
  it.each(["actor=forged", "q=one&q=two", "q=%00", `q=${"x".repeat(81)}`])("rejects invalid inventory export %s quietly", async (filters) => {
    expect((await inventoryRoute(request("materials/export", filters))).status).toBe(400); expect(await events()).toHaveLength(0);
  });
  it.each(["category=SECRET", "group=INVENTORY", "actor=x&actor=y", "from=invalid", "page=0", `q=${"x".repeat(81)}`,
    "category=SECURITY&affectedAccount=invalid", "category=BUSINESS&affectedAccount=" + ids.EMPLOYEE,
    "category=SECURITY&affectedAccount=a&affectedAccount=b"])("reuses audit query validation for %s", async (filters) => {
    expect((await auditRoute(request("audit-logs/export", filters))).status).toBe(400); expect(await events()).toHaveLength(0);
  });
  it.each(["unknown=value", "q=one&q=two", "q=%0Atext", "status=other"])("rejects invalid sales export %s quietly", async (filters) => {
    expect((await salesRoute(request("sales/export", filters))).status).toBe(400); expect(await events()).toHaveLength(0);
  });
  it("audit CSV uses exactly the visible filtered dataset before its own event", async () => {
    const hidden = await personal("OWNER", "owner-private");
    const peer = await personal("PEER", "peer-private");
    await personal("ADMIN", "own"); await personal("EMPLOYEE", "employee");
    const business = materialAuditEvent(); business.actor = auditActorFromProfile(await prisma.userProfile.findUniqueOrThrow({ where: { userId: ids.OWNER } }));
    business.target.name = `${prefix}-business`; await actualWrite(prisma, business);
    const filter = auditFilters(`q=${prefix}&pageSize=1&page=99`);
    const query = parseAuditLogQuery(new URLSearchParams(filter));
    const list = await listAuditLogs(prisma, ids.ADMIN, { ...query, page: 1, pageSize: 50 });
    const { rows, text } = await csv(await auditRoute(request("audit-logs/export", filter)));
    expect(rows.slice(1).map((row) => row[0])).toEqual(list.items.map((row) => row.id));
    expect(rows).toHaveLength(4);
    expect(text).not.toContain(hidden.id); expect(text).not.toContain(peer.id); expect(text).not.toContain("owner-private");
    const [event] = await events(); expect(event.details).toMatchObject({ rowCount: 3 }); expect(text).not.toContain(event.id);
  });
  it.each(["group=SIGN_IN_VERIFICATION", "actor=" + ids.EMPLOYEE, "affectedAccount=" + ids.EMPLOYEE,
    `actor=${ids.EMPLOYEE}&affectedAccount=${ids.EMPLOYEE}`, `actor=${ids.ADMIN}&affectedAccount=${ids.EMPLOYEE}`,
    "action=LOGIN_COMPLETED", "outcome=SUCCESS", "category=SECURITY"])("keeps audit list/export parity for %s", async (filter) => {
    await personal("ADMIN", "own"); await personal("EMPLOYEE", "employee"); await personal("OWNER", "hidden");
    const params = new URLSearchParams(auditFilters(`q=${prefix}`)); for (const [key, value] of new URLSearchParams(filter)) params.set(key, value);
    const list = await listAuditLogs(prisma, ids.ADMIN, parseAuditLogQuery(params));
    const { rows } = await csv(await auditRoute(request("audit-logs/export", params.toString())));
    expect(rows.slice(1).map((row) => row[0])).toEqual(list.items.map((item) => item.id));
    const [event] = await events();
    expect(event.details).toMatchObject({ filters: { affectedAccount: params.get("affectedAccount") } });
    expect(rows[0][2]).toBe("Performed by");
    expect(rows[0].at(-1)).toBe("Affected account");
  });
  // Multiple real history reads/exports can exceed five seconds on retained
  // fixtures. This is a test execution budget, not an application latency limit.
  it("exports affected accounts across pagination with human/system events, and audits the complete selected filters", { timeout: 15_000 }, async () => {
    const employee = await prisma.userProfile.findUniqueOrThrow({ where: { userId: ids.EMPLOYEE } });
    const human = await personal("EMPLOYEE", "account-human");
    const system = await actualWrite(prisma, { action: "LOGIN_COMPLETED", actor: systemAuditActor("system:supabase", "System / Supabase"),
      subject: auditSubjectFromProfile(employee), target: { type: "AUTHENTICATION", id: employee.userId, name: `${prefix}-account-system`, reference: prefix },
      outcome: "SUCCESS", source: "APP", details: { verificationRequired: false } });
    await personal("OWNER", "hidden");
    const params = new URLSearchParams(auditFilters(`q=${prefix}&affectedAccount=${employee.userId}&pageSize=1&page=2`));
    const list = await listAuditLogs(prisma, ids.ADMIN, parseAuditLogQuery(params));
    expect(list.totalCount).toBe(2); expect(list.items).toHaveLength(1);
    const { rows } = await csv(await auditRoute(request("audit-logs/export", params.toString())));
    expect(new Set(rows.slice(1).map((row) => row[0]))).toEqual(new Set([human.id, system.id]));
    expect(rows.slice(1).every((row) => row.at(-1)?.includes(employee.userId))).toBe(true);
    expect((await events())[0].details).toMatchObject({ filters: { affectedAccount: employee.userId, actor: null }, rowCount: 2 });
    params.set("actor", "system:supabase");
    const combined = await csv(await auditRoute(request("audit-logs/export", params.toString())));
    expect(combined.rows.slice(1).map((row) => row[0])).toEqual([system.id]);
  });
  it("exports recorded missing and legacy accounts while excluding the export's own subject", async () => {
    actorId = ids.OWNER;
    const missing = randomUUID();
    const event = await actualWrite(prisma, { action: "PASSWORD_CHANGED", actor: systemAuditActor("system:supabase", "System / Supabase"),
      subject: { id: missing, name: "Removed employee", role: "EMPLOYEE" }, target: { type: "ACCOUNT", id: missing, name: `${prefix}-removed`, reference: prefix },
      outcome: "SUCCESS", source: "APP", details: { changed: true } });
    const legacyId = `${prefix}-legacy`;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      await tx.accountChangeLog.create({ data: { id: legacyId, actorId: ids.OWNER, targetUserId: missing,
        action: "ROLE_CHANGED", before: { role: "EMPLOYEE" }, after: { role: "ADMIN", displayName: "Older removed employee" } } });
    });
    const params = new URLSearchParams(auditFilters(`affectedAccount=${missing}`));
    const list = await listAuditLogs(prisma, actorId, parseAuditLogQuery(params));
    const { rows } = await csv(await auditRoute(request("audit-logs/export", params.toString())));
    expect(rows.slice(1).map((row) => row[0])).toEqual(list.items.map((item) => item.id));
    expect(new Set(rows.slice(1).map((row) => row[0]))).toEqual(new Set([legacyId, event.id]));
    params.set("action", "AUDIT_CSV_GENERATED"); params.set("affectedAccount", ids.OWNER);
    expect((await csv(await auditRoute(request("audit-logs/export", params.toString())))).rows).toHaveLength(1);
  });
  it("counts a selected prior export without including the new export itself", async () => {
    actorId = ids.OWNER;
    const params = new URLSearchParams(auditFilters("category=SECURITY&action=AUDIT_CSV_GENERATED"));
    const query = parseAuditLogQuery(params);
    const baseline = (await listAuditLogs(prisma, actorId, query)).totalCount;
    const first = await exportAuditCsv(prisma, actorId, query); const firstEvent = (await events())[0];
    expect(first.rowCount).toBe(baseline); expect(first.csv).not.toContain(firstEvent.id);
    const second = await exportAuditCsv(prisma, actorId, query);
    expect(second.rowCount).toBe(baseline + 1); expect(second.csv).toContain(firstEvent.id);
  });
  it("hides Owner/peer export filter details and keeps former-Owner history private after transfer", async () => {
    const params = new URLSearchParams(auditFilters(`q=${prefix}-private-filter`));
    actorId = ids.OWNER; await exportAuditCsv(prisma, actorId, parseAuditLogQuery(params));
    actorId = ids.PEER; await exportAuditCsv(prisma, actorId, parseAuditLogQuery(params));
    const rows = await events();
    for (const row of rows) { expect(await getAuditLog(prisma, ids.ADMIN, row.id)).toBeNull(); expect(await getAuditLog(prisma, ids.OWNER, row.id)).not.toBeNull(); }
    await prisma.userProfile.update({ where: { userId: ids.OWNER }, data: { role: "ADMIN" } });
    await prisma.userProfile.update({ where: { userId: ids.ADMIN }, data: { role: "OWNER" } });
    expect(await getAuditLog(prisma, ids.OWNER, rows[0].id)).toBeNull();
  });
  it("fails closed when serialization cannot produce a validated CSV", async () => {
    const event = materialAuditEvent(); event.target.name = `${prefix}-invalid`; const saved = await actualWrite(prisma, event);
    await prisma.$transaction(async (tx) => { await tx.$executeRaw`SET LOCAL session_replication_role = replica`; await tx.accountChangeLog.update({ where: { id: saved.id }, data: { details: { password: "private" } } }); });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try { const response = await auditRoute(request("audit-logs/export", auditFilters(`q=${prefix}`))); expect(response.status).toBe(500); expect(await events()).toHaveLength(0); }
    finally {
      log.mockRestore();
      // Superuser-only synthetic corruption on this guarded disposable target.
      // Restore the fixture so repeated/shared-suite runs retain valid history.
      await prisma.$transaction(async (tx) => { await tx.$executeRaw`SET LOCAL session_replication_role = replica`; await tx.accountChangeLog.update({ where: { id: saved.id }, data: { details: event.details } }); });
    }
  });
  it("CSV quoting/formula protection and counts survive multiline business labels", async () => {
    const sku = ` =HYPERLINK("${randomUUID()}")`;
    await material({ name: `${prefix} \"quoted\", line\nbreak`, sku });
    const { rows } = await csv(await inventoryRoute(inventoryRequest()));
    expect(rows).toHaveLength(2); expect(rows[1][0]).toBe(`'${sku.trim()}`); expect(rows[1][1]).toContain('"quoted", line\nbreak');
  });
  it("emits an audited header-only CSV for an empty filtered dataset", async () => {
    for (const [route, req] of [[inventoryRoute, inventoryRequest()], [salesRoute, salesRequest()], [quotationsRoute, quotationsRequest()], [auditRoute, request("audit-logs/export", auditFilters(`q=${prefix}`))]] as const) {
      expect((await csv(await route(req))).rows).toHaveLength(1);
    }
    expect(await events()).toHaveLength(4);
    for (const event of await events()) expect(event.details).toMatchObject({ rowCount: 0 });
  });
  it.each(["isActive", "authSyncPending", "role"])("rechecks locked authority after a stale successful guard: %s", async (field) => {
    authorize.mockResolvedValue({ id: ids.ADMIN, role: "ADMIN" });
    await prisma.userProfile.update({ where: { userId: ids.ADMIN }, data: field === "role" ? { role: "EMPLOYEE" } : { [field]: field !== "isActive" } });
    expect((await salesRoute(salesRequest())).status).toBe(403); expect(await events()).toHaveLength(0);
    expect((await analyticsRoute(analyticsRequest())).status).toBe(403); expect(await events()).toHaveLength(0);
    if (field !== "role") {
      expect((await quotationsRoute(quotationsRequest())).status).toBe(403); expect(await events()).toHaveLength(0);
    } else {
      expect((await quotationsRoute(quotationsRequest())).status).toBe(200);
      expect((await events())[0]).toMatchObject({ action: "QUOTATIONS_CSV_GENERATED", actorRole: "EMPLOYEE" });
    }
  });
  it("holds actor snapshots stable while generation is audited", async () => {
    let release = () => {}; let entered = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; }); const ready = new Promise<void>((resolve) => { entered = resolve; });
    auditWrite.mockImplementation(async (tx, event) => { entered(); await gate; return actualWrite(tx, event); });
    const exporting = inventoryRoute(inventoryRequest()); await ready;
    const renaming = pool.query('UPDATE public."UserProfile" SET "displayName" = $1 WHERE "userId" = $2', ["Concurrent rename", ids.ADMIN]);
    try {
      await vi.waitFor(async () => { const status = await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE public.%'"); expect(status.rows[0].n).toBeGreaterThan(0); });
    } finally { release(); }
    expect((await exporting).status).toBe(200); await renaming;
    expect((await events())[0].actorName).toBe("Export ADMIN");
  });
  it("returns only surviving, authorized links and retains snapshots after removal", async () => {
    const item = await material();
    const event = materialAuditEvent(item.id); event.target.name = item.name; event.target.reference = item.sku;
    const saved = await actualWrite(prisma, event);
    expect((await getAuditLog(prisma, ids.ADMIN, saved.id))?.links).toEqual([{ href: expect.stringContaining("/materials?"), label: "Open product in inventory" }]);
    await prisma.material.delete({ where: { id: item.id } });
    const removed = await getAuditLog(prisma, ids.ADMIN, saved.id);
    expect(removed?.links).toEqual([]); expect(removed?.event.target.name).toBe(item.name);
    const product = await material();
    const checkedOut = await processSaleCheckout({ customerName: `${prefix} customer`, paymentMethod: "CASH", amountPaid: 10, items: [{ materialId: product.id, quantity: 1, expectedUnitType: product.unitType }] }, { userId: ids.ADMIN });
    const saleEvent = await prisma.accountChangeLog.findFirstOrThrow({ where: { targetId: checkedOut.id, action: "SALE_CHECKED_OUT" } });
    expect((await getAuditLog(prisma, ids.ADMIN, saleEvent.id))?.links).toEqual([{ href: `/pos/history?saleId=${checkedOut.id}`, label: "Open invoice" }]);
    await prisma.sale.delete({ where: { id: checkedOut.id } });
    expect((await getAuditLog(prisma, ids.ADMIN, saleEvent.id))?.links).toEqual([]);
  });
  it.each([
    ["Pending", false, "active"], ["Approved", false, "active"],
    ["Rejected", false, "rejected"], ["rEjEcTeD", false, "rejected"],
    ["Converted to Sale", false, "sold"], ["converted to sale", false, "sold"],
    ["Rejected", true, "archived"],
  ] as const)("links surviving %s quotations (archived: %s) to their current view", async (status, archived, view) => {
    const quotation = await prisma.quotation.create({ data: {
      clientName: `${prefix} customer`, status, totalAmount: 100, roofLength: 3, roofWidth: 4,
      ...(archived ? { archivedAt: new Date(), archivedByUserId: ids.ADMIN } : {}),
    }, include: quotationDetailInclude });
    const snapshot = quotationSnapshot(quotation);
    const profile = await prisma.userProfile.findUniqueOrThrow({ where: { userId: ids.ADMIN } });
    const saved = await actualWrite(prisma, {
      ...quotationAuditContext(auditActorFromProfile(profile), snapshot),
      action: "QUOTATION_ISSUED", details: { after: { ...snapshot, status: "Pending", archive: null }, sourceDraft: null },
    });
    const result = await getAuditLog(prisma, ids.ADMIN, saved.id);
    const link = new URL(result!.links![0].href, "http://local");
    expect(link.searchParams.get("view")).toBe(view);
    expect(link.searchParams.get("q")).toBe(snapshot.reference);
    expect(quotationMatchesIssuedView(quotation, view)).toBe(true);
    expect(result?.event.details).toMatchObject({ after: { status: "Pending" } });
  });

  it.each([["inventory", inventoryRoute, inventoryRequest], ["sales", salesRoute, salesRequest], ["audit", auditRoute, () => request("audit-logs/export", auditFilters())]] as const)(
    "explains the missing audit writer for %s without serving CSV bytes", async (_, route, makeRequest) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      auditWrite.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("private writer SQL", {
        code: "P2010", clientVersion: "test", meta: { code: "42883", message: "private function and credentials" },
      }));
      try {
        const response = await route(makeRequest());
        expect(response.status).toBe(503);
        expect(response.headers.get("Cache-Control")).toBe("no-store");
        expect(response.headers.get("Content-Type")).toContain("application/json");
        expect(await response.json()).toEqual({
          error: "Audit logging is unavailable because the database needs an update. Contact the Owner.",
          code: "AUDIT_DATABASE_NOT_READY",
        });
        expect(await events()).toHaveLength(0);
        expect(log).toHaveBeenCalledExactlyOnceWith("[audit] Audit database schema is not ready.");
      } finally { log.mockRestore(); }
    },
  );

  it.each([
    Prisma.sql`SELECT "roofing_missing_audit_column" FROM public."AccountChangeLog" LIMIT 1`,
    Prisma.sql`SELECT * FROM public."roofing_missing_audit_table" LIMIT 1`,
    Prisma.sql`SELECT public.roofing_missing_audit_function()`,
  ])("classifies actual PostgreSQL schema errors from the installed Prisma adapter", async (query) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const error = await prisma.$queryRaw(query).then(() => null, (error: unknown) => error);
      expect(error).not.toBeNull();
      const response = auditReadError(error);
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toMatchObject({ code: "AUDIT_DATABASE_NOT_READY" });
      expect(log).toHaveBeenCalledExactlyOnceWith("[audit] Audit database schema is not ready.");
    } finally { log.mockRestore(); }
  });
  it("exports legacy recorded fields with no historical secrets or inferred identities", async () => {
    const legacyId = `${prefix}-legacy`;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      await tx.accountChangeLog.create({ data: { id: legacyId, actorId: ids.OWNER, targetUserId: ids.EMPLOYEE, action: "ROLE_CHANGED", before: { role: "EMPLOYEE" }, after: { role: "ADMIN", displayName: `${prefix}-legacy`, token: "old-private-secret" } } });
    });
    const { rows, text } = await csv(await auditRoute(request("audit-logs/export", auditFilters(`q=${prefix}&outcome=NOT_RECORDED`))));
    expect(rows).toHaveLength(2); expect(rows[1][0]).toBe(legacyId); expect(rows[1][2]).toBe("Not recorded");
    expect(rows[1][3]).toBe("Not recorded"); expect(rows[1][7]).toBe("Not recorded"); expect(text).not.toContain("old-private-secret");
  });
  // Two real history reads dominate this scenario; keep every row/order check.
  it("exports all 55 authorized rows in the same order as the paginated reader", { timeout: 15_000 }, async () => {
    for (let index = 0; index < 55; index++) { const event = materialAuditEvent(); event.target.name = `${prefix}-pages`; await actualWrite(prisma, event); }
    const query = parseAuditLogQuery(new URLSearchParams(auditFilters(`q=${prefix}&pageSize=20`)));
    const first = await listAuditLogs(prisma, ids.ADMIN, query); const second = await listAuditLogs(prisma, ids.ADMIN, { ...query, page: 2 });
    const { rows } = await csv(await auditRoute(request("audit-logs/export", auditFilters(`q=${prefix}&page=2&pageSize=20`))));
    expect(rows).toHaveLength(56); expect(rows.slice(1, 21).map((row) => row[0])).toEqual(first.items.map((item) => item.id));
    expect(rows.slice(21, 41).map((row) => row[0])).toEqual(second.items.map((item) => item.id));
  });
  it.each(["INVENTORY_CSV_GENERATED", "SALES_CSV_GENERATED", "QUOTATIONS_CSV_GENERATED", "AUDIT_CSV_GENERATED"] as const)("rejects %s CSV bodies and forged event identity in TypeScript and SQL", async (action) => {
    const response = action === "INVENTORY_CSV_GENERATED" ? await inventoryRoute(inventoryRequest()) : action === "SALES_CSV_GENERATED" ? await salesRoute(salesRequest()) : action === "QUOTATIONS_CSV_GENERATED" ? await quotationsRoute(quotationsRequest()) : await auditRoute(request("audit-logs/export", auditFilters()));
    expect(response.status).toBe(200);
    const valid = auditWrite.mock.calls.find((call) => call[1].action === action)![1] as AuditEvent;
    for (const invalid of [{ ...valid, details: { ...valid.details, csv: "private-body" } }, { ...valid, target: { ...valid.target, id: ids.EMPLOYEE } }, { ...valid, outcome: "FAILED" }]) {
      expect(() => validateAuditEvent(invalid)).toThrow();
      await expect(prisma.$queryRaw`SELECT public.roofing_append_audit_event(${JSON.stringify(invalid)}::jsonb)`).rejects.toThrow();
    }
  });
});
