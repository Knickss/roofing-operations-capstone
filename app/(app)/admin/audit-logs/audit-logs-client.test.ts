import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AuditLogsClient from "./audit-logs-client";
import { filterNavigationByRole, navigation } from "@/lib/navigation";

vi.mock("@/components/app-shell", () => ({
  useCurrentUser: () => ({ id: "owner", role: "OWNER" }),
}));

describe("Audit Log entry and initial page", () => {
  it("starts with Business Activity and labeled filters/loading/export state", () => {
    const html = renderToStaticMarkup(createElement(AuditLogsClient));
    expect(html).toContain("Audit Log");
    expect(html).toContain('data-state="active"');
    expect(html).toContain("Business Activity");
    expect(html).toContain("Security");
    expect(html).toContain("All Activity");
    expect(html).toContain('for="audit-search"');
    expect(html).toContain('for="audit-from"');
    expect(html).toContain('for="audit-to"');
    expect(html).toContain('maxLength="80"');
    expect(html).toContain("Loading audit history");
    expect(html).toContain("Refresh");
    expect(html).toContain("Export CSV");
    expect(html).not.toContain("Apply filters");
    expect(html).toContain("Performed by");
    expect(html).toContain("System processes record automatic activity");
    expect(html).toContain('aria-describedby="audit-identity-help"');
    expect(html).not.toContain('id="audit-affected-account"');
    expect(html).toContain("Reset");
    expect(html).toContain("Date &amp; Time");
    expect(html).not.toContain("Delete event");
    expect(html).not.toContain("Catalog items");
  });
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("gates %s navigation", (role) => {
    expect(filterNavigationByRole(navigation, role).some((item) => item.href === "/admin/audit-logs")).toBe(role !== "EMPLOYEE");
  });
});
