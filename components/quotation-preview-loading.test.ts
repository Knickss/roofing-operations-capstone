import { createElement, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QuotationsPage from "@/app/(app)/quotations/quotations-client";
import { QuotationRowActions } from "./quotation-row-actions";

const scenario = vi.hoisted(() => ({ rowPreview: false, salePreview: false, stateIndex: 0 }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useState<T>(initial: T | (() => T)) {
    const index = scenario.stateIndex++;
    const value = scenario.rowPreview && index === 0 ? true
      : scenario.salePreview && index === 11 ? "sale-1"
      : !scenario.rowPreview && index === 6 ? { issued: false, archived: false, drafts: false }
      : initial;
    return actual.useState<T>(value as T | (() => T));
  } };
});
// A cold preview chunk suspends until its code has downloaded.
vi.mock("next/dynamic", () => ({ default: () => function ColdPreview() {
  throw new Promise<void>(() => {});
} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(
  scenario.salePreview ? "view=sold" : "view=active&quotationId=q-1",
) }));
vi.mock("@/components/user-preferences-provider", () => ({ useUserPreferences: () => ({ quotationsDefaultTab: "drafts", tablePageSize: 20 }) }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "user-1", role: "OWNER" }) }));
vi.mock("@/components/screen-refresh", () => ({ useScreenRefresh: vi.fn() }));

describe("quotation preview loading boundaries", () => {
  beforeEach(() => { scenario.rowPreview = false; scenario.salePreview = false; scenario.stateIndex = 0; });

  it("keeps the Sold workspace visible while the first sale detail chunk loads", () => {
    scenario.salePreview = true;
    const html = renderToStaticMarkup(createElement(QuotationsPage));
    expect(html).toContain("Continue shared drafts");
    expect(html).toContain("Quotation summary");
    expect(html).toContain("No sold quotations");
    expect(html).not.toContain("Loading quotations...");
  });

  it("keeps the workspace visible while a URL-opened preview chunk loads", () => {
    const html = renderToStaticMarkup(createElement(QuotationsPage));
    expect(html).toContain("Continue shared drafts");
    expect(html).toContain("Quotation summary");
    expect(html).not.toContain("Loading quotations...");
  });

  it("keeps the table visible while the row preview chunk loads", () => {
    scenario.rowPreview = true;
    const html = renderToStaticMarkup(createElement(Suspense, { fallback: "Full-page loading" },
      createElement("section", null, "Quotation table", createElement(QuotationRowActions, {
        quotation: { id: "q-1", clientName: "Customer", status: "Approved", totalAmount: 100,
          createdAt: "2026-10-07", updatedAt: "2026-10-07", itemCount: 2, sale: null },
        onUpdated: vi.fn(),
      })),
    ));
    expect(html).toContain("Quotation table");
    expect(html).toContain("More actions for Customer");
    expect(html).not.toContain("Full-page loading");
  });
});
