import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { readAuditEvent } from "./read";
import { legacyAuditRecord } from "./test-fixtures";
import { presentAuditDetails } from "./presentation";
import { formatAuditTimestamp } from "./format";
import { AUDIT_CSV_COLUMNS, buildAuditCsv } from "./export-csv";

const event = () => readAuditEvent(legacyAuditRecord());
describe("readable audit details and CSV", () => {
  it("shows readable navigation default changes and keeps missing historical preferences explicit", () => {
    const recorded = { ...event(), action: "BUSINESS_SETTINGS_UPDATED" as const, isLegacy: false, details: {
      before: { operatingDefaults: { estimatorRedirectToDrafts: false, quotationsDefaultTab: "active", posQuotationsDefaultTab: "approved" } },
      after: { operatingDefaults: { estimatorRedirectToDrafts: true, quotationsDefaultTab: "drafts", posQuotationsDefaultTab: "outstanding" } },
    } };
    expect(presentAuditDetails(recorded).find((section) => section.title === "Operating default changes")?.rows).toEqual([
      { label: "Open Drafts after saving an estimate", before: "No", value: "Yes" },
      { label: "Default Quotations tab", before: "Active", value: "Drafts" },
      { label: "Default Quotes sales & balances tab", before: "Accepted quotations", value: "Outstanding balances" },
    ]);
    expect(presentAuditDetails({ ...recorded, details: { ...recorded.details, before: { operatingDefaults: {} } } })
      .find((section) => section.title === "Operating default changes")?.rows[0].before).toBe("Not recorded");
  });
  it("shows the recorded quotation phone in approval details and draft changes", () => {
    const recorded = { ...event(), action: "QUOTATION_APPROVED" as const, details: {
      before: { clientName: "Jamie", clientPhone: "09123456789", status: "Pending" },
      after: { clientName: "Jamie", clientPhone: "09123456789", status: "Approved" },
    } };
    expect(presentAuditDetails(recorded).find((section) => section.title === "Saved quotation summary")?.rows)
      .toContainEqual({ label: "Client mobile number", value: "09123456789" });
    expect(presentAuditDetails({ ...recorded, action: "QUOTATION_DRAFT_UPDATED", details: {
      before: { clientPhone: "09123456789" }, after: { clientPhone: "09987654321" },
    } })[0].rows).toContainEqual({ label: "Client mobile number", before: "09123456789", value: "09987654321" });
  });
  it("includes Manila seconds across a UTC day boundary", () => {
    expect(formatAuditTimestamp("2026-10-02T16:00:09Z")).toBe("2026-10-03 00:00:09");
    expect(formatAuditTimestamp("invalid")).toBe("Not recorded");
  });
  it("shows legacy changes and missing history without inventing names/roles/results", () => {
    const sections = presentAuditDetails(event());
    expect(sections[0].rows).toContainEqual({ label: "Role", before: "Employee", value: "Admin" });
    const csv = buildAuditCsv([event()]);
    expect(csv).toContain('"Not recorded"');
    expect(csv).toContain("2026-09-01 09:02:03");
    expect(csv).not.toContain('"{');
    expect(AUDIT_CSV_COLUMNS[2]).toBe("Performed by");
    expect(AUDIT_CSV_COLUMNS.at(-1)).toBe("Affected account");
    expect(csv).toContain(event().affectedAccount!.id);
  });
  it("presents recorded actor and affected-account export filters with their revised labels", () => {
    const sections = presentAuditDetails({ ...event(), details: { filters: { actor: "system:supabase", affectedAccount: "recorded-id" } } });
    expect(sections.find((section) => section.title === "Selected filters")?.rows).toEqual([
      { label: "Performed by filter", value: "system:supabase" }, { label: "Affected account filter", value: "recorded-id" },
    ]);
  });
  it("renders every stock effect, payment amounts, reasons and archive removal", () => {
    const record = { ...event(), isLegacy: false, details: {
      before: { archive: { archivedAt: "2026-10-02T01:02:03Z", archivedByName: "Original Admin", reason: "Completed" }, status: "Approved", itemsDigest: "old-digest" },
      after: { archive: null, status: "Converted to Sale", itemsDigest: "new-digest" }, reason: "Customer request",
      payment: { reference: "PAY-1", amountApplied: 123.45, method: "GCASH" },
      request: { browser: "CHROME", platform: "WINDOWS" },
      stockEffects: Array.from({ length: 1000 }, (_, index) => ({ materialName: `Product ${index}`, oldQuantity: 10, newQuantity: 8, quantityDelta: -2, unitType: "PIECE" })),
    } };
    const sections = presentAuditDetails(record);
    expect(sections.filter((section) => section.title.startsWith("Stock effect "))).toHaveLength(1000);
    const text = JSON.stringify(sections);
    for (const value of ["Product 999", "Customer request", "Original Admin", "123.45", "Chrome"]) expect(text).toContain(value);
    expect(text).not.toContain("new-digest");
    expect(text).not.toContain("old-digest");
  });
  it("does not render unlisted raw objects or secret fields", () => {
    const text = JSON.stringify(presentAuditDetails({ ...event(), details: { token: "private", raw: { password: "private" } } }));
    expect(text).not.toContain("private");
  });
  it("shows retained payment totals when a void changes only the sale status", () => {
    const sale = { totalAmount: 251, amountPaid: 251, remainingBalance: 0, paymentCount: 2, itemCount: 1 };
    const sections = presentAuditDetails({ ...event(), action: "SALE_VOIDED", isLegacy: false, details: { before: { ...sale, status: "COMPLETED" }, after: { ...sale, status: "VOIDED" } } });
    expect(sections.find((section) => section.title === "Retained sale totals")?.rows).toContainEqual({ label: "Amount paid", value: "₱251.00" });
  });
  it("escapes formulas and quotes in all exported snapshot columns", () => {
    const csv = buildAuditCsv([{ ...event(), actor: { ...event().actor, name: ' =HYPERLINK("x")' }, target: { ...event().target, name: '@SUM(1,2)' } }]);
    expect(csv).toContain(`"' =HYPERLINK(""x"")"`);
    expect(csv).toContain(`"'@SUM(1,2)"`);
  });
});
