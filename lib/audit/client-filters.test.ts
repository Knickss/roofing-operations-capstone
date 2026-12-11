import { describe, expect, it } from "vitest";
import { auditDateError, auditQueryParams, changeAuditCategory, changeAuditDropdown, retainSelectedAuditOptions } from "./client-filters";
import { parseAuditLogQuery } from "./query";
import { auditActorLabel, auditIdentityLabel, groupAuditActors } from "./identity-labels";
import type { AuditLogListResponse } from "./types";

const base = () => parseAuditLogQuery(new URLSearchParams("category=ALL"), "2026-10-04");
describe("audit filtering transitions", () => {
  it("applies dropdown selections and All immediately at page 1 while preserving search and valid dates", () => {
    const query = { ...base(), page: 3, q: "invoice", from: "2026-09-01", actor: "person" };
    expect(changeAuditDropdown(query, { actor: null, affectedAccount: "account" })).toEqual({ ...query, page: 1, actor: null, affectedAccount: "account" });
    expect(changeAuditDropdown(query, { pageSize: 50 })).toMatchObject({ page: 1, pageSize: 50, q: "invoice", from: "2026-09-01" });
  });
  it("clears every dropdown on a tab change while preserving valid dates/search and page size", () => {
    const query = { ...base(), page: 3, pageSize: 50, actor: "person", affectedAccount: "account", action: "ROLE_CHANGED", q: "name" };
    expect(changeAuditCategory(query, "BUSINESS")).toEqual({ ...query, category: "BUSINESS", page: 1, group: null, actor: null, affectedAccount: null, action: null, outcome: null });
  });
  it("resets to the Manila month and default page size within the same tab", () => {
    expect(parseAuditLogQuery(new URLSearchParams({ category: "SECURITY" }), "2026-10-04")).toEqual({ ...base(), category: "SECURITY" });
  });
  it.each([["", "2026-10-04", "both dates"], ["2026-10-05", "2026-10-04", "on or before"], ["2025-01-01", "2026-10-04", "366 days"], ["2026-02-29", "2026-10-04", "valid dates"]])("explains invalid edited dates %s through %s", (from, to, message) => {
    expect(auditDateError(from, to)).toContain(message);
  });
  it("accepts complete ranges under the same server date rules", () => {
    expect(auditDateError("2024-01-01", "2024-12-31")).toBeNull();
    expect(auditDateError("2026-10-04", "2026-10-04")).toBeNull();
  });
  it("serializes the affected-account filter and omits All values", () => {
    expect(auditQueryParams({ ...base(), affectedAccount: "account" }).get("affectedAccount")).toBe("account");
    expect(auditQueryParams(base()).has("affectedAccount")).toBe(false);
  });
  it("retains selected recorded labels across empty date scopes without retaining unrelated choices", () => {
    const actor = { id: "person", type: "USER" as const, name: "Recorded person", role: "ADMIN" as const, roleLabel: "Admin" };
    const account = { id: "account", name: "Historical account", role: null, roleLabel: "Not recorded" };
    const empty = { actors: [], affectedAccounts: [], actions: [], outcomes: [], categories: [], groups: [] };
    const previous = { ...empty, actors: [actor, { ...actor, id: "other" }], affectedAccounts: [account] };
    const response: AuditLogListResponse = { items: [], page: 1, pageSize: 20, totalCount: 0, totalPages: 1, filters: { ...base(), actor: actor.id, affectedAccount: account.id }, filterOptions: empty };
    expect(retainSelectedAuditOptions(previous, response)).toMatchObject({ actors: [actor], affectedAccounts: [account] });
  });
});

describe("audit identity grouping and labels", () => {
  const missing = { id: "historical-one", type: null, name: "Not recorded", role: null, roleLabel: "Not recorded" };
  it("groups people, system processes, and unidentified/historical actors", () => {
    const groups = groupAuditActors([missing, { ...missing, id: "system:supabase", type: "SYSTEM", name: "System / Supabase", roleLabel: "System" },
      { ...missing, id: "person", type: "USER", name: "Employee", role: "EMPLOYEE", roleLabel: "Employee" },
      { ...missing, id: "unauthenticated", type: "UNAUTHENTICATED", name: "Unauthenticated", roleLabel: "Unauthenticated" }]);
    expect(groups.map((group) => group.label)).toEqual(["People", "System processes", "Unidentified / historical"]);
    expect(groups.map((group) => group.actors.length)).toEqual([1, 1, 2]);
    expect(auditActorLabel(groups[1].actors[0])).toBe("System / Supabase");
    expect(auditActorLabel(groups[2].actors[1])).toBe("Unauthenticated");
  });
  it("distinguishes missing identities by recorded ID and keeps roles beside people", () => {
    expect(auditActorLabel(missing)).not.toBe(auditActorLabel({ ...missing, id: "historical-two" }));
    expect(auditIdentityLabel(missing)).toContain(missing.id);
    expect(auditActorLabel({ ...missing, type: "USER", name: "Employee", role: "EMPLOYEE", roleLabel: "Employee" })).toBe("Employee · Employee");
  });
});
