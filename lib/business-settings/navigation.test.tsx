import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessRulesProvider } from "@/components/business-rules-provider";
import { UserPreferencesProvider } from "@/components/user-preferences-provider";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import QuotationsPage from "@/app/(app)/quotations/quotations-client";
import PosQuotationsPage from "@/app/(app)/pos/quotations/quotations-client";
import BusinessSettingsPage from "@/app/(app)/admin/business-settings/business-settings-client";
import { DEFAULT_BUSINESS_RULES, type BusinessRules } from "./rules";
import { DEFAULT_BUSINESS_SETTINGS } from "./types";
import { AUDIT_ACTIONS } from "@/lib/audit/registry";
import { validateAuditValue } from "@/lib/audit/schema";

const navigation = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(navigation.query),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "test-owner", role: "OWNER", displayName: "Test owner" }) }));

beforeEach(() => { navigation.query = ""; });

async function activeTab(page: typeof QuotationsPage, rules: BusinessRules | null) {
  const stream = await renderToReadableStream(<UserPreferencesProvider initialPreferences={{ ...DEFAULT_USER_PREFERENCES, ...(rules ?? {}) }}><BusinessRulesProvider rules={null}>{createElement(page)}</BusinessRulesProvider></UserPreferencesProvider>);
  await stream.allReady;
  const html = await new Response(stream).text();
  return html.match(/<button[^>]*aria-selected="true"[^>]*>[\s\S]*?<\/button>/g)?.join("") ?? "";
}

describe("configured navigation defaults", () => {
  it.each(["drafts", "active", "sold", "rejected", "archived"] as const)("opens the configured %s Quotations tab", async (quotationsDefaultTab) => {
    expect(await activeTab(QuotationsPage, { ...DEFAULT_BUSINESS_RULES, quotationsDefaultTab })).toContain(`>${quotationsDefaultTab === "rejected" ? "Declined" : quotationsDefaultTab[0].toUpperCase() + quotationsDefaultTab.slice(1)}<`);
  });
  it.each(["drafts", "active", "sold", "rejected", "archived"] as const)("preserves explicit links to %s over the configured tab", async (view) => {
    navigation.query = `view=${view}`;
    expect(await activeTab(QuotationsPage, { ...DEFAULT_BUSINESS_RULES, quotationsDefaultTab: view === "drafts" ? "active" : "drafts" })).toContain(`>${view === "rejected" ? "Declined" : view[0].toUpperCase() + view.slice(1)}<`);
  });
  it("preserves legacy history links and falls back safely without loaded rules", async () => {
    navigation.query = "view=history";
    expect(await activeTab(QuotationsPage, { ...DEFAULT_BUSINESS_RULES, quotationsDefaultTab: "drafts" })).toContain(">Sold<");
    navigation.query = "";
    expect(await activeTab(QuotationsPage, null)).toContain(">Active<");
    expect(await activeTab(PosQuotationsPage, null)).toContain("Accepted quotations");
  });
  it("opens balances by default and still honors approved, checkout, and collection links", async () => {
    const rules = { ...DEFAULT_BUSINESS_RULES, posQuotationsDefaultTab: "outstanding" as const };
    expect(await activeTab(PosQuotationsPage, rules)).toContain("Outstanding balances");
    navigation.query = "tab=approved";
    expect(await activeTab(PosQuotationsPage, rules)).toContain("Accepted quotations");
    navigation.query = "quotationId=quote";
    expect(await activeTab(PosQuotationsPage, rules)).toContain("Accepted quotations");
    navigation.query = "saleId=sale";
    expect(await activeTab(PosQuotationsPage, { ...rules, posQuotationsDefaultTab: "approved" })).toContain("Outstanding balances");
  });
  it("shows navigation controls in General settings with the personal redirect preference", () => {
    const operatingDefaults = { ...DEFAULT_BUSINESS_RULES, estimatorRedirectToDrafts: true, quotationsDefaultTab: "drafts" as const, posQuotationsDefaultTab: "outstanding" as const };
    const html = renderToStaticMarkup(<UserPreferencesProvider initialPreferences={{ ...DEFAULT_USER_PREFERENCES, ...operatingDefaults }}><BusinessSettingsPage canManageBusiness initialSettings={{ ...DEFAULT_BUSINESS_SETTINGS, version: 1, updatedAt: null }} /></UserPreferencesProvider>);
    const operations = html.match(/<form[^>]*id="general-settings-form"[\s\S]*?<\/form>/)?.[0] ?? "";
    expect(operations.match(/<button[^>]*id="estimatorRedirectToDrafts"[^>]*>/)?.[0]).toContain('aria-checked="true"');
    expect(operations).toContain('id="quotationsDefaultTab"');
    expect(operations).toContain('id="posQuotationsDefaultTab"');
  });
  it("renders only General settings for employees without business tabs or fields", () => {
    const html = renderToStaticMarkup(<UserPreferencesProvider initialPreferences={DEFAULT_USER_PREFERENCES}><BusinessSettingsPage canManageBusiness={false} initialSettings={{ ...DEFAULT_BUSINESS_SETTINGS, phone: "CONFIDENTIAL", version: 1, updatedAt: null }} /></UserPreferencesProvider>);
    expect(html).toContain('id="general-settings-form"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('id="business-settings-form"');
    expect(html).not.toContain("CONFIDENTIAL");
  });
  it("ignores shared navigation defaults in favor of personal preferences", async () => {
    const stream = await renderToReadableStream(<UserPreferencesProvider initialPreferences={{ ...DEFAULT_USER_PREFERENCES, quotationsDefaultTab: "sold" }}><BusinessRulesProvider rules={{ ...DEFAULT_BUSINESS_RULES, quotationsDefaultTab: "drafts" }}><QuotationsPage /></BusinessRulesProvider></UserPreferencesProvider>);
    await stream.allReady;
    const html = await new Response(stream).text();
    expect(html.match(/<button[^>]*aria-selected="true"[^>]*>[\s\S]*?<\/button>/)?.[0]).toContain(">Sold<");
  });
  it("accepts both historical operating-default audit payloads and the new preferences", () => {
    const schema = AUDIT_ACTIONS.BUSINESS_SETTINGS_UPDATED.details.properties.after.properties.operatingDefaults;
    const legacy = { ...DEFAULT_BUSINESS_RULES } as Partial<BusinessRules>;
    delete legacy.estimatorRedirectToDrafts;
    delete legacy.quotationsDefaultTab;
    delete legacy.posQuotationsDefaultTab;
    expect(() => validateAuditValue(legacy, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...DEFAULT_BUSINESS_RULES, estimatorRedirectToDrafts: true, quotationsDefaultTab: "drafts", posQuotationsDefaultTab: "outstanding" }, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...DEFAULT_BUSINESS_RULES, quotationsDefaultTab: "unknown" }, schema)).toThrow();
  });
});
