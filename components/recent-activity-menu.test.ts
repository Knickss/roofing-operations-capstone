import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecentActivityList, RecentActivityMenu } from "./recent-activity-menu";
import type { RecentActivityItem } from "@/lib/recent-activity/types";

describe("recent activity presentation", () => {
  it.each(["EMPLOYEE", "ADMIN", "OWNER"] as const)("renders an accessible Logs button for %s", (role) => {
    const html = renderToStaticMarkup(createElement(RecentActivityMenu, { role }));
    expect(html).toContain('aria-label="Recent activity"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("lucide-logs");
    expect(html).not.toContain("New estimate");
  });
  it("renders a navigable event with actor, reference and an accessible timestamp", () => {
    const item: RecentActivityItem = { id: "activity", title: "Quotation approved", kind: "quotation",
      reference: "QT-123", targetName: "Janis", actorName: "Staff member", createdAt: "2026-10-04T07:00:00Z", href: "/quotations?quotationId=123" };
    const html = renderToStaticMarkup(createElement(RecentActivityList, { items: [item], now: Date.parse("2026-10-04T07:05:00Z"), onNavigate: () => {} }));
    expect(html).toContain('aria-label="Recent events"');
    expect(html).toContain('href="/quotations?quotationId=123"');
    expect(html).toContain("QT-123 · Janis");
    expect(html).toContain("Staff member");
    expect(html).toContain('dateTime="2026-10-04T07:00:00Z"');
    expect(html).toContain("5m ago");
    expect(html).toContain("(Manila)");
  });
  it("keeps deleted records readable without a dead link and escapes recorded labels", () => {
    const item: RecentActivityItem = { id: "deleted", title: "Shared quotation draft deleted", kind: "draft", reference: null,
      targetName: "<script>private</script>", actorName: "Staff", createdAt: "2026-10-04T07:00:00Z", href: null };
    const html = renderToStaticMarkup(createElement(RecentActivityList, { items: [item], now: Date.parse(item.createdAt), onNavigate: () => {} }));
    expect(html).not.toContain("href=");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Shared quotation draft deleted");
  });
});
