import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "./app-shell";
import { TooltipProvider } from "./ui/tooltip";
import { filterNavigationByRole, navigation, type AppRole } from "@/lib/navigation";
import { searchPages } from "@/lib/search";

const route = vi.hoisted(() => ({ pathname: "/manual" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a {...props} /> }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/system-search", () => ({ SystemSearch: () => null }));
vi.mock("@/components/recent-activity-menu", () => ({ RecentActivityMenu: () => null }));
vi.mock("@/components/screen-refresh", () => ({
  ScreenRefreshProvider: ({ children }: { children: ReactNode }) => children,
  ScreenRefreshButton: () => null,
}));

function sidebar(role: AppRole, pathname: string) {
  route.pathname = pathname;
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <AppShell currentUser={{ id: "fixture", email: "fixture@example.test", displayName: "Fixture", role }}>
        Content
      </AppShell>
    </TooltipProvider>,
  );
  return {
    html,
    main: html.match(/<div[^>]*data-sidebar="content"[\s\S]*?(?=<div[^>]*data-slot="sidebar-footer")/)?.[0] ?? "",
    footer: html.match(/<div[^>]*data-slot="sidebar-footer"[\s\S]*?(?=<main)/)?.[0] ?? "",
    toolbar: html.match(/<header[^>]*data-app-toolbar=""[\s\S]*?<\/header>/)?.[0] ?? "",
  };
}

describe("sidebar navigation placement and access", () => {
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("keeps Help once in the toolbar and outside the sidebar for %s", (role) => {
    const { html, main, footer, toolbar } = sidebar(role, "/manual");
    expect(html.match(/href="\/manual"/g)).toHaveLength(1);
    expect(main).toContain('aria-label="Main navigation"');
    expect(main).not.toContain('href="/manual"');
    expect(footer).not.toContain('href="/manual"');
    expect(footer).toContain('aria-label="Appearance"');
    expect(toolbar).toContain('href="/manual"');
    expect(toolbar).toContain('aria-current="page"');
    expect(toolbar).toContain('data-active="true"');
    expect(toolbar).toContain(">Help</span>");
  });

  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("retains role filtering and Help discovery for %s", (role) => {
    const { main, toolbar } = sidebar(role, "/materials");
    for (const item of filterNavigationByRole(navigation, role).filter((item) => item.placement !== "toolbar")) {
      expect(main).toContain(`href="${item.href}"`);
    }
    expect(main.includes('href="/admin/users"')).toBe(role !== "EMPLOYEE");
    expect(main).toContain('aria-current="page"');
    expect(toolbar).not.toContain('aria-current="page"');
    expect(searchPages("help", role)).toContainEqual(expect.objectContaining({ href: "/manual", title: "Help" }));
  });

  it("recognizes nested Help routes without activating similarly prefixed routes", () => {
    expect(sidebar("OWNER", "/manual/getting-started").toolbar).toContain('aria-current="page"');
    expect(sidebar("OWNER", "/manual-other").toolbar).not.toContain('aria-current="page"');
  });
});
