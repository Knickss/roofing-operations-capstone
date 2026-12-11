import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filterNavigationByRole, navigation } from "@/lib/navigation";
import { searchPages } from "@/lib/search";
import { MANUAL_CATEGORIES, MANUAL_GUIDES, MANUAL_SCREENS, manualGuideHref, resolveManualGuide, searchManualGuides } from "./index";
import { GUIDE_IDS } from "./types";

describe("manual topics and content", () => {
  it.each(GUIDE_IDS)("selects %s by its topic URL", (id) => {
    expect(resolveManualGuide(id).id).toBe(id);
    expect(new URL(manualGuideHref(id), "http://local").searchParams.get("topic")).toBe(id);
  });

  it.each([undefined, "", "unknown", "toString", "GETTING-STARTED", ["adjust-stock"], ["adjust-stock", "roofing-sheets"]])("falls back for a missing, unknown, or repeated topic: %j", (topic) => {
    expect(resolveManualGuide(topic).id).toBe("getting-started");
  });

  it("has exactly 16 unique, complete guides across seven ordered groups", () => {
    expect(MANUAL_GUIDES.map((guide) => guide.id)).toEqual(GUIDE_IDS);
    expect(new Set(MANUAL_GUIDES.map((guide) => guide.id)).size).toBe(16);
    expect(MANUAL_CATEGORIES).toHaveLength(7);
    for (const guide of MANUAL_GUIDES) {
      expect(MANUAL_CATEGORIES.some((category) => category.id === guide.category)).toBe(true);
      for (const value of [guide.title, guide.summary, guide.result]) expect(value.trim()).not.toBe("");
      for (const values of [guide.keywords, guide.prerequisites, guide.steps, guide.warnings, guide.problems, guide.related, guide.screens]) expect(values.length).toBeGreaterThan(0);
      for (const related of guide.related) {
        expect(related).not.toBe(guide.id);
        expect(MANUAL_GUIDES.some((item) => item.id === related)).toBe(true);
      }
      for (const screen of guide.screens) expect(MANUAL_SCREENS[screen]).toBeDefined();
    }
  });

  it("links only to existing employee screens with explicit draft and payment tabs", () => {
    for (const screen of Object.values(MANUAL_SCREENS)) {
      const path = new URL(screen.href, "http://local").pathname;
      expect(existsSync(join(process.cwd(), "app", "(app)", path, "page.tsx"))).toBe(true);
    }
    expect(MANUAL_SCREENS.drafts.href).toBe("/quotations?view=drafts");
    expect(MANUAL_SCREENS.approved.href).toBe("/pos/quotations?tab=approved");
    expect(MANUAL_SCREENS.balances.href).toBe("/pos/quotations?tab=outstanding");
    expect(resolveManualGuide("manage-drafts").screens).toContain("drafts");
    expect(resolveManualGuide("checkout-quotation").screens).toContain("approved");
    expect(resolveManualGuide("collect-balance").screens).toContain("balances");
  });
});

describe("manual guide search", () => {
  it.each(["", "   "])("returns all guides in category order for %j", (query) => {
    const groups = searchManualGuides(query);
    expect(groups.map((group) => group.id)).toEqual(MANUAL_CATEGORIES.map((group) => group.id));
    expect(groups.flatMap((group) => group.guides).map((guide) => guide.id)).toEqual(GUIDE_IDS);
  });

  it("matches titles, summaries, and keywords with trimmed, case-insensitive input", () => {
    expect(searchManualGuides("  ROOFING SHEET GROUPS ").flatMap((group) => group.guides).map((guide) => guide.id)).toContain("roofing-sheets");
    expect(searchManualGuides("starting preferences").flatMap((group) => group.guides).map((guide) => guide.id)).toEqual(["account-and-settings"]);
    expect(searchManualGuides("  DELTA  ").flatMap((group) => group.guides).map((guide) => guide.id)).toEqual(["adjust-stock"]);
    const stockGroups = searchManualGuides("stock");
    expect(stockGroups.map((group) => group.id)).toEqual(["inventory", "troubleshooting"]);
    expect(searchManualGuides("no-such-task")).toEqual([]);
  });
});

describe("manual navigation and discovery", () => {
  it.each(["EMPLOYEE", "ADMIN", "OWNER"] as const)("shows the manual last and discovers it for %s", (role) => {
    expect(filterNavigationByRole(navigation, role).at(-1)).toMatchObject({ label: "Help", href: "/manual" });
    for (const query of ["help", "manual", "user manual", "instructions", "user guide"]) {
      expect(searchPages(query, role)).toContainEqual(expect.objectContaining({ href: "/manual", title: "Help", group: "pages" }));
    }
  });
});
