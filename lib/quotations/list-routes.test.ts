import { beforeEach, describe, expect, it, vi } from "vitest";
import { quotationDetailInclude, quotationDraftListInclude, quotationDraftListSelect, quotationListSelect } from "./query";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), quotations: vi.fn(), drafts: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: mocks.auth, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  quotation: { findMany: mocks.quotations }, quotationDraft: { findMany: mocks.drafts },
} }));

import { GET as listQuotations } from "@/app/api/quotations/route";
import { GET as listDrafts } from "@/app/api/quotation-drafts/route";

const now = new Date("2026-10-07T00:00:00.000Z");
const row = { id: "quotation-1", clientName: "Customer", totalAmount: 1000, status: "Converted to Sale",
  validUntil: null, archivedAt: null, createdAt: now, updatedAt: now, _count: { items: 12 },
  sale: { id: "sale-1", invoiceNumber: "INV-1", createdAt: now, status: "COMPLETED",
    totalAmount: 1100, amountPaid: 400, paymentDueAt: new Date("2099-01-01") } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ id: "account", role: "EMPLOYEE" });
  mocks.quotations.mockResolvedValue([row]);
  mocks.drafts.mockResolvedValue([]);
});

describe("lightweight quotation lifecycle reads", () => {
  it("loads only approved, unarchived, unconverted and unexpired summaries for the POS queue", async () => {
    const before = new Date();
    mocks.quotations.mockResolvedValue([{ ...row, status: "Approved", sale: null }]);
    const response = await listQuotations(new Request("http://local/api/quotations?summary=1&ready=1"));
    const query = mocks.quotations.mock.calls[0][0];
    expect(query).toMatchObject({ where: {
      archivedAt: null, sale: { is: null }, status: { equals: "Approved", mode: "insensitive" },
      OR: [{ validUntil: null }, { validUntil: { gt: expect.any(Date) } }],
    }, select: quotationListSelect, orderBy: { createdAt: "desc" } });
    expect(query.where.OR[1].validUntil.gt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const [item] = await response.json();
    expect(item).toMatchObject({ itemCount: 12, status: "Approved", sale: null });
    expect(item).not.toHaveProperty("items");
    expect(item).not.toHaveProperty("calculationSnapshot");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });
  it("checks current minimums without loading document snapshots and preserves collection amounts", async () => {
    const response = await listQuotations(new Request("http://local/api/quotations?summary=1"));
    expect(mocks.quotations).toHaveBeenCalledWith({ where: { archivedAt: null },
      select: quotationListSelect, orderBy: { createdAt: "desc" } });
    expect(quotationListSelect.items.select.material.select).toEqual({ id: true, name: true, unitType: true, minimumSaleQuantity: true, maximumSaleQuantity: true });
    expect(quotationListSelect).not.toHaveProperty("calculationSnapshot");
    expect(quotationListSelect).not.toHaveProperty("documentSnapshot");
    const [item] = await response.json();
    expect(item).toMatchObject({ itemCount: 12, updatedAt: now.toISOString(),
      sale: { totalAmount: 1100, amountPaid: 400, remainingBalance: 700, collectionState: "PARTIALLY_PAID" } });
    expect(item).not.toHaveProperty("_count");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it.each(["active", "sold", "rejected", "archived"])("preserves the %s view filter with lightweight reads", async (view) => {
    const { issuedQuotationViewWhere } = await import("./query");
    await listQuotations(new Request(`http://local/api/quotations?summary=1&view=${view}`));
    expect(mocks.quotations.mock.calls[0][0].where).toEqual(issuedQuotationViewWhere(view as "active" | "sold" | "rejected" | "archived"));
  });

  it("leaves the full quotation response available to existing callers", async () => {
    mocks.quotations.mockResolvedValue([{ ...row, calculationSnapshot: { version: 1 }, items: [] }]);
    const response = await listQuotations(new Request("http://local/api/quotations"));
    expect(mocks.quotations.mock.calls[0][0].include).toEqual(quotationDetailInclude);
    expect((await response.json())[0]).toHaveProperty("calculationSnapshot");
  });

  it("omits draft payloads for the lifecycle table but retains staff identities", async () => {
    mocks.drafts.mockResolvedValue([{ id: "draft-1", clientName: "Draft", createdAt: now, updatedAt: now,
      createdBy: { displayName: "Creator" }, updatedBy: { displayName: "Editor" } }]);
    const response = await listDrafts(new Request("http://local/api/quotation-drafts?summary=1"));
    expect(mocks.drafts).toHaveBeenCalledWith({ select: quotationDraftListSelect, orderBy: { updatedAt: "desc" } });
    expect(quotationDraftListSelect).not.toHaveProperty("payload");
    expect((await response.json())[0]).toMatchObject({ createdBy: { displayName: "Creator" }, updatedBy: { displayName: "Editor" } });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("leaves full draft reads available to existing callers", async () => {
    await listDrafts(new Request("http://local/api/quotation-drafts"));
    expect(mocks.drafts.mock.calls[0][0].include).toEqual(quotationDraftListInclude);
  });

  it.each([401, 403])("rejects unauthorized summary reads (%s) before querying either list", async (status) => {
    mocks.auth.mockResolvedValue(Response.json({ error: "Access denied" }, { status }));
    expect((await listQuotations(new Request("http://local/api/quotations?summary=1"))).status).toBe(status);
    expect((await listQuotations(new Request("http://local/api/quotations?summary=1&ready=1"))).status).toBe(status);
    expect((await listDrafts(new Request("http://local/api/quotation-drafts?summary=1"))).status).toBe(status);
    expect(mocks.quotations).not.toHaveBeenCalled();
    expect(mocks.drafts).not.toHaveBeenCalled();
  });
});
