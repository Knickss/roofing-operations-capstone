import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/lib/generated/prisma/client";

const { auth, raw, identities } = vi.hoisted(() => ({
  auth: vi.fn(), raw: vi.fn<(query: Prisma.Sql) => Promise<unknown[]>>(), identities: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: auth, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: raw } }));
vi.mock("@/lib/supabase/admin", () => ({ listAuthIdentities: identities }));

import { GET } from "./route";
import { searchRecords } from "@/lib/search-records";

const request = (q: string) => new Request(`http://local/api/search?q=${encodeURIComponent(q)}`);

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ id: "staff", role: "EMPLOYEE" });
  raw.mockResolvedValue([]);
  identities.mockResolvedValue([]);
});

describe("system search access and query bounds", () => {
  it.each([401, 403, 503])("denies a rejected session (%s) before any record access", async (status) => {
    auth.mockResolvedValue(Response.json({ error: "Denied" }, { status }));
    expect((await GET(request("roof"))).status).toBe(status);
    expect(raw).not.toHaveBeenCalled();
    expect(identities).not.toHaveBeenCalled();
  });
  it("never queries user identities or profiles for Employees", async () => {
    const response = await GET(request("Employee"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(raw).toHaveBeenCalledTimes(4);
    expect(raw.mock.calls.some(([query]: [Prisma.Sql]) => query.text.includes('FROM public."UserProfile"'))).toBe(false);
    expect(identities).not.toHaveBeenCalled();
  });
  it.each(["", "a"])("avoids database work for short queries '%s'", async (q) => {
    expect(await (await GET(request(q))).json()).toEqual({ results: [], unavailableGroups: [] });
    expect(raw).not.toHaveBeenCalled();
  });
  it("rejects oversized, control-character and role-injection queries before database access", async () => {
    for (const url of [request("x".repeat(81)), request("a\u0000b"), new Request("http://local/api/search?q=a&q=b"), new Request("http://local/api/search?q=staff&role=OWNER")]) {
      expect((await GET(url)).status).toBe(400);
    }
    expect(raw).not.toHaveBeenCalled();
  });
  it("binds input and treats SQL wildcard characters literally", async () => {
    await GET(request("50%_\\'"));
    for (const [query] of raw.mock.calls as [Prisma.Sql][]) {
      expect(query.text).not.toContain("50%");
      expect(query.values).toContain("%50\\%\\_\\\\'%");
      expect(query.values).toContain(3);
    }
  });
});

describe("record destinations", () => {
  it("opens quotes in their lifecycle, resumes drafts and opens old/voided invoices directly", async () => {
    raw.mockImplementation(async (query: Prisma.Sql) => {
      if (query.text.includes('FROM public."Material"')) return [{ id: "m", name: "Roof", sku: "ROOF-1", category: "ROOFING" }];
      if (query.text.includes('FROM public."Quotation" q')) return [
        { id: "rejected", reference: "QT-20261004-0001", clientName: "Janis", status: "Rejected", sold: false },
        { id: "sold", reference: "QT-20261004-0002", clientName: "Janis", status: "Approved", sold: true },
      ];
      if (query.text.includes('FROM public."QuotationDraft"')) return [{ id: "draft", clientName: "Janis", updatedAt: new Date("2026-10-04T00:00:00Z") }];
      return [{ id: "invoice", invoiceNumber: "INV-OLD", customerName: "Janis", status: "VOIDED", createdAt: new Date("2024-01-01T00:00:00Z") }];
    });
    const { results } = await searchRecords("Janis", "EMPLOYEE");
    expect(results.map((result) => result.href)).toEqual([
      "/materials?q=ROOF-1", "/quotations?view=rejected&quotationId=rejected",
      "/quotations?view=sold&quotationId=sold", "/estimator?draftId=draft", "/pos/history?saleId=invoice",
    ]);
    expect(results.at(-1)?.description).toContain("Voided");
  });
  it.each(["ADMIN", "OWNER"] as const)("allows bounded email/name results for %s", async (role) => {
    identities.mockResolvedValue([{ id: "account", email: "staff@example.com" }]);
    raw.mockImplementation(async (query: Prisma.Sql) => query.text.includes('FROM public."UserProfile"')
      ? [{ userId: "account", displayName: "Staff", role: "EMPLOYEE", isActive: false }] : []);
    const response = await searchRecords("staff@example.com", role);
    expect(response.results).toEqual([expect.objectContaining({ group: "users", href: "/admin/users?q=staff%40example.com", score: 0 })]);
    expect(response.results[0].description).toContain("Deactivated");
    const profileQuery = raw.mock.calls.find(([query]: [Prisma.Sql]) => query.text.includes('FROM public."UserProfile"'))?.[0] as Prisma.Sql;
    expect(profileQuery.values).toContain(3);
  });
  it("retains other groups and reports a failing source without exposing diagnostics", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    raw.mockImplementation(async (query: Prisma.Sql) => {
      if (query.text.includes('FROM public."Material"')) throw new Error("Private database diagnostics");
      return [];
    });
    const body = await (await GET(request("roof"))).json();
    expect(body).toEqual({ results: [], unavailableGroups: ["materials"] });
    expect(JSON.stringify(body)).not.toContain("Private");
    log.mockRestore();
  });
});
