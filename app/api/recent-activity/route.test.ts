import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma, type AccountChangeLog } from "@/lib/generated/prisma/client";

const { auth, transaction, profile, accounts, raw, sale, draft, quotation, material } = vi.hoisted(() => ({
  auth: vi.fn(), transaction: vi.fn(), profile: vi.fn(), accounts: vi.fn(),
  raw: vi.fn<(query: Prisma.Sql) => Promise<AccountChangeLog[]>>(),
  sale: vi.fn(), draft: vi.fn(), quotation: vi.fn(), material: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: auth, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: transaction } }));

import { GET } from "./route";
import { listRecentActivity } from "@/lib/recent-activity/service";
import { prisma } from "@/lib/prisma";
import { auditActorFromProfile, type AuditEvent } from "@/lib/audit/contract";
import { AUDIT_ACTIONS, type AuditDetails } from "@/lib/audit/registry";
import { auditActorProfile, legacyAuditRecord, materialAuditEvent } from "@/lib/audit/test-fixtures";
import type { RecentActivityResponse } from "@/lib/recent-activity/types";

const request = (query = "") => new Request(`http://local/api/recent-activity?${query}`);
const tx = { userProfile: { findUnique: profile, findMany: accounts }, $queryRaw: raw,
  sale: { findMany: sale }, quotationDraft: { findMany: draft },
  quotation: { findMany: quotation }, material: { findMany: material } };

function recorded(event: AuditEvent): AccountChangeLog {
  return legacyAuditRecord({ id: event.target.id || "event", eventVersion: 1, action: event.action, before: null, after: null,
    category: AUDIT_ACTIONS[event.action].category, group: AUDIT_ACTIONS[event.action].group, outcome: event.outcome,
    actorId: event.actor.id, actorType: event.actor.type, actorName: event.actor.name, actorRole: event.actor.role,
    subjectId: event.subject?.id ?? null, subjectName: event.subject?.name ?? null, subjectRole: event.subject?.role ?? null,
    targetUserId: event.target.accountUserId ?? null,
    targetType: event.target.type, targetId: event.target.id, targetName: event.target.name, targetReference: event.target.reference,
    source: event.source, details: event.details, eventKey: event.eventKey ?? null });
}

const actor = auditActorFromProfile(auditActorProfile);
function draftEvent(action: "QUOTATION_DRAFT_CREATED" | "QUOTATION_DRAFT_DELETED", id: string): AccountChangeLog {
  const snapshot: AuditDetails<"QUOTATION_DRAFT_CREATED">["after"] = {
    id, reference: `DF-${id}`, clientName: "Historical customer", roofTakeoffCount: 1, runCount: 0,
    addOnCount: 0, contingencyCount: 0, configurationDigest: "private-calculation-digest", preview: [],
  };
  const context = { actor, target: { type: "QUOTATION_DRAFT" as const, id, reference: snapshot.reference, name: snapshot.clientName },
    outcome: "SUCCESS" as const, source: "APP" as const };
  return recorded(action === "QUOTATION_DRAFT_CREATED"
    ? { ...context, action, details: { after: snapshot } } : { ...context, action, details: { before: snapshot } });
}

function quotationEvent(id: string): AccountChangeLog {
  const after: AuditDetails<"QUOTATION_APPROVED">["after"] = {
    id, reference: `QT-${id}`, clientName: "Original client", status: "Approved", totalAmount: 50000,
    itemCount: 0, itemsDigest: "private-item-digest", calculationDigest: null, roofLength: 10, roofWidth: 5,
    pitchDegrees: 15, gutterRun: 10, roofLengthMode: null, archive: null, itemsPreview: [],
  };
  return recorded({ actor, action: "QUOTATION_APPROVED", outcome: "SUCCESS", source: "APP",
    target: { type: "QUOTATION", id, name: after.clientName, reference: after.reference },
    details: { before: { ...after, status: "Pending" }, after } });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ id: auditActorProfile.userId, role: "EMPLOYEE" });
  profile.mockResolvedValue({ role: "EMPLOYEE", isActive: true });
  raw.mockResolvedValue([]);
  for (const findMany of [sale, draft, quotation, material, accounts]) findMany.mockResolvedValue([]);
  transaction.mockImplementation(async (run: (client: typeof tx) => Promise<RecentActivityResponse>) => run(tx));
});

describe("recent activity authorization", () => {
  it.each([401, 403, 503])("returns a rejected session (%s) before database reads", async (status) => {
    auth.mockResolvedValue(Response.json({ error: "Denied" }, { status }));
    const response = await GET(request());
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(transaction).not.toHaveBeenCalled();
  });
  it.each(["role=OWNER", "limit=1000", "category=ALL", "category=BUSINESS&category=SECURITY"])("rejects query override %s", async (query) => {
    expect((await GET(request(query))).status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });
  it("rechecks a demoted administrator before allowing Security activity", async () => {
    auth.mockResolvedValue({ id: auditActorProfile.userId, role: "OWNER" });
    expect((await GET(request("category=SECURITY"))).status).toBe(403);
    expect(raw).not.toHaveBeenCalled();
    expect(sale).not.toHaveBeenCalled();
  });
  it.each([null, { role: "EMPLOYEE", isActive: false }])("denies removed or deactivated profiles", async (value) => {
    profile.mockResolvedValue(value);
    expect((await GET(request())).status).toBe(403);
    expect(raw).not.toHaveBeenCalled();
  });
  it("bounds Employee events before reading and returns uncached summaries", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ category: "BUSINESS", items: [] });
    const query = raw.mock.calls[0][0];
    expect(query.text).toContain('a."eventVersion" = 1');
    expect(query.text).toContain("a.outcome = 'SUCCESS'");
    expect(query.text).toContain('ORDER BY a."createdAt" DESC, a.id DESC LIMIT');
    expect(query.values).toContain(15);
    expect(query.values).toContain("SALE_PAYMENT_RECORDED");
    expect(query.values).not.toContain("STOCK_ADJUSTED");
    expect(query.values).not.toContain("ACCOUNT_CREATED");
    expect(query.values).not.toContain("PASSWORD_CHANGED");
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  });
  it("uses current permissions for a demoted user's Business feed", async () => {
    auth.mockResolvedValue({ id: auditActorProfile.userId, role: "OWNER" });
    await GET(request());
    expect(raw.mock.calls[0][0].values).not.toContain("MATERIAL_UPDATED");
  });
  it.each(["OWNER", "ADMIN"] as const)("includes Inventory only for %s", async (role) => {
    profile.mockResolvedValue({ role, isActive: true });
    await GET(request());
    expect(raw.mock.calls[0][0].values).toContain("STOCK_ADJUSTED");
    expect(raw.mock.calls[0][0].values).not.toContain("SALES_CSV_GENERATED");
  });
  it("applies existing administrator audit visibility to the curated Security feed", async () => {
    profile.mockResolvedValue({ role: "ADMIN", isActive: true });
    expect((await GET(request("category=SECURITY"))).status).toBe(200);
    const query = raw.mock.calls[0][0];
    expect(query.text).toContain('FROM public."UserProfile" p');
    expect(query.values).toContain(auditActorProfile.userId);
    expect(query.values.slice(0, 7)).toEqual(["SECURITY", "ACCOUNT_CREATED", "ACCOUNT_DEACTIVATED",
      "ACCOUNT_REACTIVATED", "ROLE_CHANGED", "OWNERSHIP_TRANSFERRED", "OWNER_PROMOTED"]);
  });
  it("returns generic failures without raw database diagnostics", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    raw.mockRejectedValue(new Error("private database connection and SQL"));
    const response = await GET(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(JSON.stringify(await response.json())).not.toContain("private database");
    log.mockRestore();
  });
});

describe("recent record links and safe snapshots", () => {
  it("links account changes to Users while withholding email references and raw account snapshots", async () => {
    profile.mockResolvedValue({ role: "ADMIN", isActive: true });
    const id = "40000000-0000-4000-8000-000000000002";
    raw.mockResolvedValue([recorded({ action: "ROLE_CHANGED", actor, outcome: "SUCCESS", source: "APP",
      target: { type: "ACCOUNT", id, reference: "private-email@example.com", name: "Historical staff name" },
      details: { before: { role: "EMPLOYEE" }, after: { role: "ADMIN" } } })]);
    accounts.mockResolvedValue([{ userId: id }]);
    const response = await listRecentActivity(prisma, auditActorProfile.userId, "SECURITY");
    expect(response.items[0]).toMatchObject({ kind: "account", reference: null, targetName: "Historical staff name", href: `/admin/users?q=${id}` });
    expect(JSON.stringify(response)).not.toContain("private-email");
    expect(JSON.stringify(response)).not.toContain('"after"');
  });
  it("opens an installment invoice directly without returning payment or financial details", async () => {
    const invoice = { id: "sale/1", reference: "INV-OLD", customerName: "Janis", totalAmount: 100 };
    const payment = { id: "payment", reference: "PAY-2", sequence: 2, method: "CASH" as const,
      amountApplied: 30, amountTendered: 30, changeDue: 0, paidAt: "2026-09-01T01:02:03.456Z" };
    raw.mockResolvedValue([recorded({ action: "SALE_PAYMENT_RECORDED", actor, outcome: "SUCCESS", source: "APP",
      target: { type: "SALE", id: invoice.id, reference: invoice.reference, name: invoice.customerName },
      eventKey: "sale:payment:payment", details: { invoice, payment,
        before: { amountPaid: 20, remainingBalance: 80 }, after: { amountPaid: 50, remainingBalance: 50 } } })]);
    sale.mockResolvedValue([{ id: invoice.id }]);
    const { items } = await listRecentActivity(prisma, auditActorProfile.userId, "BUSINESS");
    expect(items[0]).toMatchObject({ kind: "sale", title: "Installment payment recorded", reference: "INV-OLD", href: "/pos/history?saleId=sale%2F1" });
    expect(JSON.stringify(items)).not.toContain("amountApplied");
    expect(JSON.stringify(items)).not.toContain("totalAmount");
  });
  it("resumes surviving drafts and keeps deleted drafts as historical, unlinked rows", async () => {
    raw.mockResolvedValue([draftEvent("QUOTATION_DRAFT_CREATED", "kept"), draftEvent("QUOTATION_DRAFT_DELETED", "deleted")]);
    draft.mockResolvedValue([{ id: "kept" }]);
    const response = await listRecentActivity(prisma, auditActorProfile.userId, "BUSINESS");
    expect(response.items[0]).toMatchObject({ href: "/estimator?draftId=kept", actorName: "Original Admin", targetName: "Historical customer" });
    expect(response.items[1]).toMatchObject({ title: "Shared quotation draft deleted", href: null });
    expect(JSON.stringify(response)).not.toContain("private-calculation-digest");
    expect(Object.keys(response.items[0]).sort()).toEqual(["actorName", "createdAt", "href", "id", "kind", "reference", "targetName", "title"]);
    expect(draft).toHaveBeenCalledTimes(1);
    expect(material).not.toHaveBeenCalled();
  });
  it("opens quotations in their current lifecycle while keeping the historical action and name", async () => {
    raw.mockResolvedValue([quotationEvent("archived"), quotationEvent("sold"), quotationEvent("rejected"), quotationEvent("missing")]);
    quotation.mockResolvedValue([
      { id: "archived", status: "Approved", archivedAt: new Date(), sale: null },
      { id: "sold", status: "Approved", archivedAt: null, sale: { id: "invoice" } },
      { id: "rejected", status: "Rejected", archivedAt: null, sale: null },
    ]);
    const { items } = await listRecentActivity(prisma, auditActorProfile.userId, "BUSINESS");
    expect(items.map((item) => item.href)).toEqual([
      "/quotations?view=archived&quotationId=archived", "/quotations?view=sold&quotationId=sold",
      "/quotations?view=rejected&quotationId=rejected", null,
    ]);
    expect(items.every((item) => item.title === "Quotation approved" && item.targetName === "Original client")).toBe(true);
    expect(JSON.stringify(items)).not.toContain("private-item-digest");
  });
  it("uses current Inventory search labels and availability without replacing event snapshots", async () => {
    profile.mockResolvedValue({ role: "OWNER", isActive: true });
    raw.mockResolvedValue([recorded(materialAuditEvent("material"))]);
    material.mockResolvedValue([{ id: "material", name: "Renamed product", sku: "NEW-SKU", availability: "UNAVAILABLE" }]);
    const { items } = await listRecentActivity(prisma, auditActorProfile.userId, "BUSINESS");
    expect(items[0]).toMatchObject({ targetName: "Roof sheet", reference: "ROOF-001", href: "/materials?q=NEW-SKU&availability=UNAVAILABLE" });
  });
});
