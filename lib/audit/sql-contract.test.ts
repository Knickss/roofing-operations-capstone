import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { auditSqlContract, renderAuditSqlContract } from "./sql-contract";

describe("current SQL audit contract", () => {
  it("matches the last migration that installs an audit contract", () => {
    const migrations = new URL("../../prisma/migrations/", import.meta.url);
    const sql = readdirSync(migrations, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name).sort().reverse()
      .map((name) => readFileSync(new URL(`${name}/migration.sql`, migrations), "utf8"))
      .find((migration) => migration.includes("CREATE OR REPLACE FUNCTION public.roofing_audit_contract()"));
    expect(sql).toBeDefined();
    expect(sql!.replaceAll("\r\n", "\n")).toContain(renderAuditSqlContract());
    expect(JSON.parse(sql!.split("$audit_json$")[1])).toEqual(auditSqlContract());
  });
});
