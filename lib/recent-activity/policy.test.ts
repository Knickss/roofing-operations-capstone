import { describe, expect, it } from "vitest";
import { parseRecentActivityCategory, recentActivityActions, RecentActivityAccessError, RecentActivityQueryError } from "./policy";
import { formatActivityTime } from "./types";

describe("recent activity scope", () => {
  it("limits Employees to shared quotation and sale milestones", () => {
    const actions = recentActivityActions("EMPLOYEE", "BUSINESS");
    expect(actions).toContain("SALE_PAYMENT_RECORDED");
    expect(actions).toContain("SALE_VOIDED");
    expect(actions).toContain("QUOTATION_APPROVAL_REVOKED");
    expect(actions.every((action) => action.startsWith("QUOTATION_") || action.startsWith("SALE_"))).toBe(true);
    expect(actions).not.toContain("STOCK_ADJUSTED");
    expect(actions).not.toContain("SALES_CSV_GENERATED");
    expect(() => recentActivityActions("EMPLOYEE", "SECURITY")).toThrow(RecentActivityAccessError);
  });
  it.each(["OWNER", "ADMIN"] as const)("adds inventory and curated account activity for %s", (role) => {
    expect(recentActivityActions(role, "BUSINESS")).toContain("STOCK_ADJUSTED");
    expect(recentActivityActions(role, "BUSINESS")).toContain("CATALOG_IMPORTED");
    const security = recentActivityActions(role, "SECURITY");
    expect(security).toContain("ROLE_CHANGED");
    expect(security).toContain("OWNERSHIP_TRANSFERRED");
    expect(security).not.toContain("PASSWORD_CHANGED");
    expect(security).not.toContain("LOGIN_COMPLETED");
  });
  it("accepts only one supported category and rejects permission/limit overrides", () => {
    expect(parseRecentActivityCategory(new URLSearchParams())).toBe("BUSINESS");
    expect(parseRecentActivityCategory(new URLSearchParams("category=SECURITY"))).toBe("SECURITY");
    for (const query of ["category=ALL", "category=", "category=BUSINESS&category=SECURITY", "role=OWNER", "limit=1000"]) {
      expect(() => parseRecentActivityCategory(new URLSearchParams(query))).toThrow(RecentActivityQueryError);
    }
  });
});

describe("activity timestamps", () => {
  const now = Date.parse("2026-10-04T07:00:00Z");
  it.each([
    ["2026-10-04T07:00:30Z", "Just now"], ["2026-10-04T06:55:00Z", "5m ago"],
    ["2026-10-04T05:00:00Z", "2h ago"], ["2026-10-02T07:00:00Z", "2d ago"],
    ["invalid", "Time unavailable"],
  ])("formats %s as %s", (timestamp, expected) => {
    expect(formatActivityTime(timestamp, now)).toBe(expected);
  });
  it("uses the Manila calendar date for older events", () => {
    expect(formatActivityTime("2026-09-20T17:00:00Z", now)).toBe("Sep 21, 2026");
  });
});
