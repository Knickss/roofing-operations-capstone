import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Prisma } from "@/lib/generated/prisma/client";
import { auditReadError } from "./http";

afterEach(() => vi.restoreAllMocks());

describe("audit read database failures", () => {
  it.each([
    ["P2021", undefined], ["P2022", undefined],
    ["P2010", "42P01"], ["P2010", "42703"], ["P2010", "42883"],
  ])("reports an unapplied schema for %s / %s without exposing SQL", async (code, databaseCode) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = auditReadError(new Prisma.PrismaClientKnownRequestError("private database exception", {
      code, clientVersion: "test", meta: { code: databaseCode, message: "private SQL and credentials" },
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Audit logging is unavailable because the database needs an update. Contact the Owner.",
      code: "AUDIT_DATABASE_NOT_READY",
    });
    expect(log).toHaveBeenCalledExactlyOnceWith("[audit] Audit database schema is not ready.");
  });

  it.each([
    new Error("private connection failure"),
    new Prisma.PrismaClientKnownRequestError("private permission failure", { code: "P2010", clientVersion: "test", meta: { code: "42501" } }),
    { code: "P2010", meta: { code: "42703" } },
  ])("keeps unrelated failures generic", async (error) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = auditReadError(error);
    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Could not load audit history." });
    expect(log).toHaveBeenCalledExactlyOnceWith("Failed to read audit history.");
  });
});
