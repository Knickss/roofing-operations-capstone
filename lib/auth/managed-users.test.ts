import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";

const { requireApiUser, findMany, listAuthIdentities, createAdminClient, findChangeLog } = vi.hoisted(() => ({
  requireApiUser: vi.fn(),
  findMany: vi.fn(),
  listAuthIdentities: vi.fn(),
  createAdminClient: vi.fn(),
  findChangeLog: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({
  requireApiUser,
  isAuthError: (value: unknown) => value instanceof Response,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { userProfile: { findMany }, accountChangeLog: { findFirst: findChangeLog } },
}));
vi.mock("@/lib/supabase/admin", () => ({
  listAuthIdentities,
  createAdminClient,
  findAuthIdentityByEmail: vi.fn(),
}));

import { GET, POST } from "../../app/api/admin/users/route";

const actorId = "e0000000-0000-4000-8000-000000000010";
const legacyProfile = {
  userId: actorId,
  displayName: "Owner",
  role: "ADMIN" as const,
  createdAt: new Date("2026-09-01T00:00:00Z"),
  updatedAt: new Date("2026-09-01T00:00:00Z"),
};
const actor = { id: actorId, email: "owner@example.com", role: "ADMIN", isActive: true };
const identity = { id: actorId, email: actor.email, lastSignInAt: null, createdAt: legacyProfile.createdAt };

function missingColumn(column: string) {
  return new Prisma.PrismaClientKnownRequestError(
    `The column \`UserProfile.${column}\` does not exist in the current database.`,
    { code: "P2022", clientVersion: "7.8.0" },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  requireApiUser.mockResolvedValue(actor);
  listAuthIdentities.mockResolvedValue([identity]);
  findMany.mockResolvedValue([{ ...legacyProfile, isActive: true, authSyncPending: false }]);
  findChangeLog.mockResolvedValue(null);
});

describe("managed account listing", () => {
  it.each(["ADMIN", "OWNER"] as const)("redacts privileged last sign-ins in the %s-facing Users response", async (role) => {
    requireApiUser.mockResolvedValue({ ...actor, role });
    const signIn = new Date("2026-10-02T01:02:03Z");
    const targets = [
      { id: actorId, role: "ADMIN" },
      { id: "owner", role: "OWNER" },
      { id: "peer", role: "ADMIN" },
      { id: "employee", role: "EMPLOYEE" },
    ];
    findMany.mockResolvedValue(targets.map((target) => ({
      ...legacyProfile, userId: target.id, role: target.role, isActive: true, authSyncPending: false,
    })));
    listAuthIdentities.mockResolvedValue(targets.map((target) => ({
      ...identity, id: target.id, email: `${target.id}@example.com`, lastSignInAt: signIn,
    })));

    const body = await (await GET()).json();
    for (const target of targets) {
      const user = body.users.find((row: { id: string }) => row.id === target.id);
      const visible = role === "OWNER" || target.id === actorId || target.role === "EMPLOYEE";
      expect(user.lastSignInAt).toBe(visible ? signIn.toISOString() : null);
    }
  });

  it("uses the current role to hide an Employee sign-in after promotion", async () => {
    const signIn = new Date("2026-10-02T01:02:03Z");
    listAuthIdentities.mockResolvedValue([{ ...identity, id: "promoted", lastSignInAt: signIn }]);
    for (const role of ["EMPLOYEE", "ADMIN", "OWNER"] as const) {
      findMany.mockResolvedValue([{ ...legacyProfile, userId: "promoted", role, isActive: true, authSyncPending: false }]);
      const body = await (await GET()).json();
      expect(body.users[0].lastSignInAt).toBe(role === "EMPLOYEE" ? signIn.toISOString() : null);
    }
  });


  it("loads legacy accounts and marks management read-only before migrations", async () => {
    findMany.mockRejectedValueOnce(missingColumn("isActive")).mockResolvedValueOnce([legacyProfile]);

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.users).toMatchObject([{ id: actorId, email: actor.email, isActive: true, authSyncPending: false }]);
    expect(body.counts).toMatchObject({ total: 1, enabled: 1, deactivated: 0 });
    expect(body.management).toMatchObject({ available: false });
    expect(body.management.message).toContain("migrations");
    expect(findMany.mock.calls[1][0].select).not.toHaveProperty("isActive");
  });

  it("preserves deactivated profiles when only the Auth sync column is missing", async () => {
    findMany.mockRejectedValueOnce(missingColumn("authSyncPending"))
      .mockResolvedValueOnce([{ ...legacyProfile, isActive: false }]);

    const body = await (await GET()).json();

    expect(body.users[0].isActive).toBe(false);
    expect(body.counts.deactivated).toBe(1);
    expect(body.management.available).toBe(false);
    expect(findMany.mock.calls[1][0].select.isActive).toBe(true);
  });

  it("supports databases reporting the missing sync column before missing activation", async () => {
    findMany.mockRejectedValueOnce(missingColumn("authSyncPending"))
      .mockRejectedValueOnce(missingColumn("isActive"))
      .mockResolvedValueOnce([legacyProfile]);

    expect((await GET()).status).toBe(200);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it("keeps management read-only if the change log has not been created", async () => {
    findChangeLog.mockRejectedValue(new Prisma.PrismaClientKnownRequestError(
      "The table `public.AccountChangeLog` does not exist in the current database.",
      { code: "P2021", clientVersion: "7.8.0" },
    ));

    const body = await (await GET()).json();

    expect(body.users).toHaveLength(1);
    expect(body.management.available).toBe(false);
  });

  it("returns real activation state and management permissions on a migrated database", async () => {
    const employeeProfile = { ...legacyProfile, userId: "employee", role: "EMPLOYEE", isActive: false, authSyncPending: true };
    const otherAdmin = { ...legacyProfile, userId: "peer", isActive: true, authSyncPending: false };
    findMany.mockResolvedValue([employeeProfile, otherAdmin, { ...legacyProfile, isActive: true, authSyncPending: false }]);
    listAuthIdentities.mockResolvedValue([identity, { ...identity, id: "employee", email: "employee@example.com" }, { ...identity, id: "peer" }]);

    const body = await (await GET()).json();

    expect(body.management.available).toBe(true);
    expect(body.users.find((user: { id: string }) => user.id === "employee")).toMatchObject({
      isActive: false, authSyncPending: true,
      permissions: { canEdit: true, canChangeRole: false, canChangeStatus: true },
    });
    expect(body.users.find((user: { id: string }) => user.id === "peer").permissions.canEdit).toBe(false);
    expect(body.users.find((user: { id: string }) => user.id === actorId).permissions).toMatchObject({ isSelf: true, canEdit: false });
  });

  it("uses the shared policy to protect Owner rows even from another Owner", async () => {
    requireApiUser.mockResolvedValue({ ...actor, role: "OWNER" });
    findMany.mockResolvedValue([{ ...legacyProfile, userId: "other-owner", role: "OWNER", isActive: true, authSyncPending: false }]);
    listAuthIdentities.mockResolvedValue([{ ...identity, id: "other-owner" }]);

    const body = await (await GET()).json();

    expect(body.users[0].permissions).toMatchObject({ canEdit: false, canChangeStatus: false });
  });

  it("keeps existing accounts visible during the rollout without allowing edits", async () => {
    findMany.mockRejectedValueOnce(missingColumn("isActive"))
      .mockResolvedValueOnce([{ ...legacyProfile, userId: "employee", role: "EMPLOYEE" }]);
    listAuthIdentities.mockResolvedValue([{ ...identity, id: "employee" }]);

    const body = await (await GET()).json();

    expect(body.users[0].permissions).toMatchObject({ canEdit: false, canChangeEmail: false, canChangeStatus: false });
  });

  it.each([missingColumn("role"), new Error("Database offline")])("does not mask unrelated database failures (%s)", async (error) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    findMany.mockRejectedValue(error);
    try {
      expect((await GET()).status).toBe(500);
      expect(findMany).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it("returns an actionable error if the server Auth key is missing", async () => {
    listAuthIdentities.mockRejectedValue(new Error("Missing SUPABASE_SECRET_KEY."));

    const response = await GET();

    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("SUPABASE_SECRET_KEY");
  });

  it("does not retrieve accounts when authorization fails", async () => {
    requireApiUser.mockResolvedValue(Response.json({ error: "Forbidden" }, { status: 403 }));

    expect((await GET()).status).toBe(403);
    expect(listAuthIdentities).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("refuses to create an Auth account before its application schema exists", async () => {
    findMany.mockRejectedValueOnce(missingColumn("isActive")).mockResolvedValueOnce([legacyProfile]);

    const response = await POST(new Request("http://local/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://local" },
      body: JSON.stringify({ email: "new@example.com", displayName: "New user", role: "EMPLOYEE", password: "Strong-pass1!", confirmPassword: "Strong-pass1!" }),
    }));

    expect(response.status).toBe(503);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
