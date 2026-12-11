import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), actor: vi.fn(), listAudit: vi.fn(), detailAudit: vi.fn(),
  exportAudit: vi.fn(), exportSales: vi.fn(), findMany: vi.fn(), count: vi.fn(),
  aggregate: vi.fn(), findUnique: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  requireApiUser: mocks.auth, isAuthError: (value: unknown) => value instanceof Response,
}));
vi.mock("@/lib/auth/security-audit", () => ({ requireSecurityActor: mocks.actor }));
vi.mock("@/lib/prisma", () => ({ prisma: { sale: {
  findMany: mocks.findMany, count: mocks.count, aggregate: mocks.aggregate, findUnique: mocks.findUnique,
} } }));
vi.mock("@/lib/audit/service", () => ({ listAuditLogs: mocks.listAudit, getAuditLog: mocks.detailAudit }));
vi.mock("@/lib/audit/exports", () => ({ exportAuditCsv: mocks.exportAudit, exportSalesCsv: mocks.exportSales }));
vi.mock("@/lib/audit/export-http", () => ({
  csvExportResponse: () => new Response("invoice,total\nINV-1,20", { headers: { "Cache-Control": "no-store", "Content-Type": "text/csv" } }),
  csvExportError: () => Response.json({ error: "Export failed" }, { status: 500 }),
}));
vi.mock("@/lib/sales/serialize", () => ({
  saleListInclude: {}, saleDetailInclude: {}, serializeSaleDetail: () => ({ id: "sale-1" }),
  serializeSaleListItem: () => ({ id: "sale-1" }),
}));

import { GET as auditList } from "@/app/api/audit-logs/route";
import { GET as salesList } from "@/app/api/sales/route";
import { GET as auditDetail } from "@/app/api/audit-logs/[id]/route";
import { GET as salesDetail } from "@/app/api/sales/[id]/route";
import { GET as auditExport } from "@/app/api/audit-logs/export/route";
import { GET as salesExport } from "@/app/api/sales/export/route";

const viewer = { id: "server-account", role: "ADMIN" };
const request = () => new Request("http://local/api/sales?page=1&pageSize=20");
const detailContext = () => ({ params: Promise.resolve({ id: "record-1" }) });
const reads = [
  { name: "audit list", run: () => auditList(request()) },
  { name: "sales list", run: () => salesList(request()) },
  { name: "audit detail", run: () => auditDetail(request(), detailContext()) },
  { name: "sales detail", run: () => salesDetail(request(), detailContext()) },
  { name: "audit export", run: () => auditExport(request()) },
  { name: "sales export", run: () => salesExport(request()) },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue(viewer);
  mocks.actor.mockResolvedValue(viewer);
  mocks.listAudit.mockResolvedValue({ page: 1, totalPages: 1, items: [] });
  mocks.detailAudit.mockResolvedValue({ event: { id: "record-1" } });
  mocks.findMany.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.aggregate.mockResolvedValue({ _count: 0, _sum: {} });
  mocks.findUnique.mockResolvedValue({ id: "record-1" });
});

describe("authorized pagination response boundaries", () => {
  it.each(reads)("$name identifies the server-authorized account and prevents HTTP caching", async ({ run }) => {
    const response = await run();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Account-Id")).toBe(viewer.id);
    expect(response.headers.get("X-Account-Role")).toBe(viewer.role);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it.each(reads)("$name still rejects unauthenticated requests before reading data", async ({ run }) => {
    mocks.auth.mockResolvedValue(Response.json({ error: "Sign in" }, { status: 401 }));
    mocks.actor.mockResolvedValue(Response.json({ error: "Sign in" }, { status: 401 }));
    expect((await run()).status).toBe(401);
    for (const read of [mocks.listAudit, mocks.detailAudit, mocks.findMany, mocks.count,
      mocks.aggregate, mocks.findUnique, mocks.exportAudit, mocks.exportSales]) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("keeps audit lists restricted to administrators and sales financial summaries hidden from employees", async () => {
    await auditList(request());
    expect(mocks.auth).toHaveBeenCalledWith("ADMIN");
    mocks.auth.mockResolvedValue({ ...viewer, role: "EMPLOYEE" });
    const response = await salesList(request());
    expect(response.headers.get("X-Account-Role")).toBe("EMPLOYEE");
    expect(mocks.aggregate).not.toHaveBeenCalled();
    const body = await response.json();
    expect(body.summary).not.toHaveProperty("grossSales");
    expect(body.summary).not.toHaveProperty("collectedAmount");
  });
});
