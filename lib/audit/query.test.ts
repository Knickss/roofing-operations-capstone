import { describe, expect, it } from "vitest";
import { manilaToday } from "@/lib/analytics-dates";
import { AuditQueryError, parseAuditLogQuery } from "./query";

const parse = (query: string) => parseAuditLogQuery(new URLSearchParams(query), "2026-10-02");

describe("audit history query validation", () => {
  it("defaults to Business Activity and the current Manila month with 20 rows", () => {
    expect(parse("")).toEqual({ category: "BUSINESS", group: null, from: "2026-10-01", to: "2026-10-02",
      actor: null, affectedAccount: null, action: null, outcome: null, q: null, page: 1, pageSize: 20 });
    expect(manilaToday(new Date("2026-09-30T16:00:00Z"))).toBe("2026-10-01");
  });
  it("normalizes every supported filter and caps page size at 200", () => {
    expect(parse("tab=SECURITY&group=ACCOUNTS_PERMISSIONS&from=2026-09-01&to=2026-10-02&actor=system:bootstrap&action=PASSWORD_RESET&outcome=UNKNOWN&q=%20account%20&page=2&pageSize=999")).toEqual({
      category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", from: "2026-09-01", to: "2026-10-02", actor: "system:bootstrap",
      affectedAccount: null, action: "PASSWORD_RESET", outcome: "UNKNOWN", q: "account", page: 2, pageSize: 200,
    });
  });
  it("accepts All Activity, unset groups/outcomes, and Not recorded distinctly from unknown", () => {
    expect(parse("category=ALL&group=ALL&outcome=ALL")).toMatchObject({ category: "ALL", group: null, outcome: null });
    expect(parse("outcome=NOT_RECORDED").outcome).toBe("NOT_RECORDED");
    expect(parse("outcome=UNKNOWN").outcome).toBe("UNKNOWN");
  });
  it("accepts and normalizes affected-account UUIDs independently of actors", () => {
    const id = "ABCDEF00-0000-4000-8000-000000000001";
    expect(parse(`category=ALL&actor=system:supabase&affectedAccount=${id}`)).toMatchObject({ actor: "system:supabase", affectedAccount: id.toLowerCase() });
    expect(parse("category=SECURITY&affectedAccount=").affectedAccount).toBeNull();
  });
  it("accepts exactly 366 days, leap dates, 80 search characters, and bounded page offsets", () => {
    expect(parse("from=2024-01-01&to=2024-12-31").from).toBe("2024-01-01");
    expect(parse("from=2024-02-29&to=2024-02-29").to).toBe("2024-02-29");
    expect(parse(`q=${"a".repeat(80)}`).q).toHaveLength(80);
    expect(parse("page=107374183&pageSize=20").page).toBe(107374183);
  });
  it.each([
    "category=INVENTORY", "category=SECURITY&tab=ALL", "tab=anything", "group=SIGN_IN_VERIFICATION",
    "category=ALL&group=INVENTORY", "category=ALL&group=NOPE", "outcome=nope", "action=password_changed",
    "action=%27", `action=${"A".repeat(65)}`, `actor=${"a".repeat(129)}`, "actor=a%0Ab",
    "from=2026-02-29", "to=2026-13-01", "from=2026-2-01", "from=2026-10-03&to=2026-10-02",
    "from=2024-01-01&to=2025-01-01", `q=${"x".repeat(81)}`, "q=a%00b", "q=a%7Fb",
    "page=0", "page=-1", "page=1.5", "page=1e2", "page=Infinity", "page=9007199254740992",
    "page=107374184&pageSize=20", "pageSize=0", "pageSize=-20", "pageSize=NaN", "pageSize=2.5",
    "category=BUSINESS&category=ALL", "actor=a&actor=b", "unexpected=true",
    "category=SECURITY&affectedAccount=system:supabase", "category=SECURITY&affectedAccount=ALL",
    "category=SECURITY&affectedAccount=a&affectedAccount=b", "category=ALL&affectedAccount=not-a-uuid",
    "affectedAccount=40000000-0000-4000-8000-000000000001",
  ])("rejects invalid or ambiguous input: %s", (query) => {
    expect(() => parse(query)).toThrow(AuditQueryError);
  });
});
