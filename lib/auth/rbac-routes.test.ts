import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireApiUserMock,
  prismaMock,
  processSaleVoidMock,
  processSaleCheckoutMock,
  supabaseAdminMock,
  auditWrite,
} = vi.hoisted(() => ({
  requireApiUserMock: vi.fn(),
  processSaleVoidMock: vi.fn(),
  processSaleCheckoutMock: vi.fn(),
  auditWrite: vi.fn(),
  supabaseAdminMock: {
    createAdminClient: vi.fn(),
    findAuthIdentityByEmail: vi.fn(),
    getAuthIdentityById: vi.fn(),
    listAuthIdentities: vi.fn(),
    setAuthIdentityBanned: vi.fn(),
  },
  prismaMock: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    material: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    quotationItem: { count: vi.fn() },
    saleItem: { count: vi.fn() },
    sale: {
      aggregate: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn(),
    },
    userProfile: {
      create: vi.fn(),
      delete: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    accountChangeLog: { create: vi.fn(), createMany: vi.fn() },
  },
}));

vi.mock("@/lib/auth", () => ({
  requireApiUser: requireApiUserMock,
  isAuthError: (value: unknown) => value instanceof Response,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/login-session", () => ({ getLoginState: vi.fn(async () => ({ status: "anonymous" })) }));
vi.mock("@/lib/audit/write", () => ({ writeAuditEvent: auditWrite }));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/sales/process-void", () => ({
  processSaleVoid: processSaleVoidMock,
}));
vi.mock("@/lib/sales/process-checkout", () => ({
  processSaleCheckout: processSaleCheckoutMock,
  saleCheckoutErrorResponse: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => supabaseAdminMock);

import { POST as createMaterial } from "../../app/api/materials/route";
import {
  DELETE as deleteMaterial,
  PATCH as changeMaterialAvailability,
  PUT as editMaterial,
} from "../../app/api/materials/[id]/route";
import { POST as adjustStock } from "../../app/api/materials/[id]/stock-adjustments/route";
import { POST as voidSale } from "../../app/api/sales/[id]/void/route";
import { GET as exportSales } from "../../app/api/sales/export/route";
import { GET as getSalesHistory } from "../../app/api/sales/route";
import { GET as getOutstandingSales } from "../../app/api/sales/outstanding/route";
import { GET as loadAnalytics } from "../../app/api/analytics/route";
import {
  GET as listUsers,
  POST as createUser,
} from "../../app/api/admin/users/route";
import * as managedUserRoute from "../../app/api/admin/users/[id]/route";
import { PATCH as changeManagedEmail } from "../../app/api/admin/users/[id]/email/route";
import { POST as changeManagedStatus } from "../../app/api/admin/users/[id]/status/route";
import { POST as transferOwnership } from "../../app/api/admin/users/ownership-transfer/route";

const { PATCH: updateUser } = managedUserRoute;

const employee = {
  id: "employee-1",
  email: "employee@example.com",
  displayName: "Employee",
  role: "EMPLOYEE" as const,
};

function jsonRequest(url: string, method: string, body: unknown) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", Origin: "http://local" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (mutate) => mutate(prismaMock));
  prismaMock.$queryRaw.mockImplementation(async (query) => String(query).includes("UserProfile")
    ? [{ userId: employee.id, displayName: employee.displayName, role: employee.role, isActive: true, authSyncPending: false }]
    : [{ id: "material-1" }]);
  requireApiUserMock.mockImplementation(async (requiredRole?: string) => {
    if (requiredRole === "ADMIN") {
      return Response.json(
        { error: "Administrator access required." },
        { status: 403 },
      );
    }
    if (requiredRole === "OWNER") {
      return Response.json({ error: "Owner access required." }, { status: 403 });
    }
    return employee;
  });
});

describe("employee route permissions", () => {
  it("rejects catalog creation, editing, archive/restore, and deletion before database access", async () => {
    const params = { params: Promise.resolve({ id: "material-1" }) };
    const responses = await Promise.all([
      createMaterial(jsonRequest("http://local/api/materials", "POST", {})),
      changeMaterialAvailability(
        jsonRequest("http://local/api/materials/material-1", "PATCH", {
          availability: "UNAVAILABLE",
        }),
        params,
      ),
      editMaterial(
        jsonRequest("http://local/api/materials/material-1", "PUT", {
          pricePerMeter: 99,
        }),
        params,
      ),
      deleteMaterial(
        new Request("http://local/api/materials/material-1", {
          method: "DELETE",
        }),
        params,
      ),
    ]);

    expect(responses.map((response) => response.status)).toEqual([
      403, 403, 403, 403,
    ]);
    expect(prismaMock.material.create).not.toHaveBeenCalled();
    expect(prismaMock.material.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.material.update).not.toHaveBeenCalled();
    expect(prismaMock.material.delete).not.toHaveBeenCalled();
  });

  it("rejects employee CSV exports and sale voids before reading or changing sales", async () => {
    const [exportResponse, voidResponse] = await Promise.all([
      exportSales(new Request("http://local/api/sales/export")),
      voidSale(
        jsonRequest("http://local/api/sales/sale-1/void", "POST", {
          reason: "Incorrect sale",
        }),
        { params: Promise.resolve({ id: "sale-1" }) },
      ),
    ]);

    expect(exportResponse.status).toBe(403);
    expect(voidResponse.status).toBe(403);
    expect(prismaMock.sale.findMany).not.toHaveBeenCalled();
    expect(processSaleVoidMock).not.toHaveBeenCalled();
  });

  it("rejects employee analytics and user administration requests before data access", async () => {
    const params = { params: Promise.resolve({ id: "user-1" }) };
    const responses = await Promise.all([
      loadAnalytics(
        new Request(
          "http://local/api/analytics?from=2026-01-01&to=2026-01-31",
        ),
      ),
      listUsers(),
      createUser(jsonRequest("http://local/api/admin/users", "POST", {})),
      updateUser(
        jsonRequest("http://local/api/admin/users/user-1", "PATCH", {
          role: "ADMIN",
        }),
        params,
      ),
      changeManagedEmail(),
      changeManagedStatus(
        jsonRequest("http://local/api/admin/users/user-1/status", "POST", {
          isActive: false,
        }),
        params,
      ),
      transferOwnership(
        jsonRequest("http://local/api/admin/users/ownership-transfer", "POST", {}),
      ),
    ]);

    expect(responses.map((response) => response.status)).toEqual([
      403, 403, 403, 403, 403, 403, 403,
    ]);
    expect("DELETE" in managedUserRoute).toBe(false);
    expect(prismaMock.sale.aggregate).not.toHaveBeenCalled();
    expect(prismaMock.userProfile.findMany).not.toHaveBeenCalled();
    expect(prismaMock.userProfile.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.userProfile.update).not.toHaveBeenCalled();
    expect(prismaMock.userProfile.delete).not.toHaveBeenCalled();
    expect(prismaMock.accountChangeLog.create).not.toHaveBeenCalled();
    expect(auditWrite).toHaveBeenCalledTimes(5);
    expect(supabaseAdminMock.createAdminClient).not.toHaveBeenCalled();
  });

  it("omits history financial aggregates from the employee API response", async () => {
    prismaMock.sale.findMany.mockResolvedValue([]);
    prismaMock.sale.count.mockResolvedValue(0);

    const response = await getSalesHistory(
      new Request("http://local/api/sales?from=2026-09-01&to=2026-09-30"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.summary).toEqual({
      transactionCount: 0,
      voidedCount: 0,
      outstandingBalance: 0,
    });
    expect(body.summary).not.toHaveProperty("grossSales");
    expect(body.summary).not.toHaveProperty("collectedAmount");
    expect(prismaMock.sale.aggregate).not.toHaveBeenCalled();
  });

  it("omits the collected rollup from the employee collections API response", async () => {
    prismaMock.sale.findMany.mockResolvedValue([]);
    const response = await getOutstandingSales(
      new Request("http://local/api/sales/outstanding"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.paymentStatusSales).toEqual({ outstanding: 0 });
    expect(body.paymentStatusSales).not.toHaveProperty("collected");
  });

  it("applies an Employee stock adjustment with a locked snapshot and audit", async () => {
    const before = { id: "material-1", name: "Fixture", sku: "FIX", unitType: "PIECE", stockQuantity: 10, availability: "AVAILABLE", fulfillmentMode: "STOCKED" };
    prismaMock.material.findUnique.mockResolvedValueOnce(before);
    prismaMock.material.update.mockResolvedValueOnce({ ...before, stockQuantity: 7.5 });
    const response = await adjustStock(jsonRequest("http://local/api/materials/material-1/stock-adjustments", "POST",
      { quantityDelta: -2.5, reasonCode: "DAMAGED" }), { params: Promise.resolve({ id: before.id }) });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ stockQuantity: 7.5 });
    expect(prismaMock.$transaction).toHaveBeenCalledOnce();
    expect(prismaMock.material.update).toHaveBeenCalledWith({ where: { id: before.id }, data: { stockQuantity: 7.5 } });
    expect(auditWrite).toHaveBeenCalledWith(prismaMock, expect.objectContaining({ action: "STOCK_ADJUSTED",
      details: { oldQuantity: 10, newQuantity: 7.5, quantityDelta: -2.5, unitType: "PIECE", reasonCode: "DAMAGED", reasonLabel: "Damaged stock" } }));
  });

  it("increments active stock and rejects insufficient locked stock", async () => {
    const before = { id: "material-1", name: "Fixture", sku: "FIX", unitType: "PIECE", stockQuantity: 2, availability: "AVAILABLE", fulfillmentMode: "STOCKED" };
    prismaMock.material.findUnique.mockResolvedValueOnce(before);
    prismaMock.material.update.mockResolvedValueOnce({ ...before, stockQuantity: 5 });
    expect((await adjustStock(jsonRequest("http://local/api/materials/material-1/stock-adjustments", "POST",
      { quantityDelta: 3, reasonCode: "STOCK_RECEIVED" }), { params: Promise.resolve({ id: before.id }) })).status).toBe(200);
    expect(prismaMock.material.update).toHaveBeenCalledWith({ where: { id: before.id }, data: { stockQuantity: 5 } });
    vi.clearAllMocks();
    prismaMock.material.findUnique.mockResolvedValueOnce({ ...before, stockQuantity: 1 });
    expect((await adjustStock(jsonRequest("http://local/api/materials/material-1/stock-adjustments", "POST",
      { quantityDelta: -2, reasonCode: "DAMAGED" }), { params: Promise.resolve({ id: before.id }) })).status).toBe(409);
    expect(prismaMock.material.update).not.toHaveBeenCalled();
    expect(auditWrite).not.toHaveBeenCalled();
  });

  it("rejects injected fields and stock changes on archived or made-to-order products", async () => {
    expect((await adjustStock(jsonRequest("http://local/api/materials/material-1/stock-adjustments", "POST",
      { quantityDelta: 1, reasonCode: "STOCK_RECEIVED", pricePerMeter: 0.01 }), { params: Promise.resolve({ id: "material-1" }) })).status).toBe(400);
    expect(prismaMock.material.findUnique).not.toHaveBeenCalled();
    prismaMock.material.findUnique.mockResolvedValueOnce({ id: "material-1", stockQuantity: 10, availability: "UNAVAILABLE", fulfillmentMode: "STOCKED" })
      .mockResolvedValueOnce({ id: "material-2", stockQuantity: 0, availability: "AVAILABLE", fulfillmentMode: "MADE_TO_ORDER" });
    for (const id of ["material-1", "material-2"]) {
      expect((await adjustStock(jsonRequest("http://local/api/materials/" + id + "/stock-adjustments", "POST",
        { quantityDelta: 1, reasonCode: "STOCK_RECEIVED" }), { params: Promise.resolve({ id }) })).status).toBe(409);
    }
    expect(prismaMock.material.update).not.toHaveBeenCalled();
  });
});
