import { describe, expect, it } from "vitest";
import { parseQuotationExportQuery, QuotationExportQueryError, quotationMatchesSearch } from "./export-query";

describe("quotation export filters", () => {
  it.each(["active", "sold", "rejected", "archived"])("accepts the %s issued view and trims search", (view) => {
    expect(parseQuotationExportQuery(new URLSearchParams({ view, q: " Schneider " }))).toEqual({ view, q: "Schneider" });
  });
  it("defaults to active and treats whitespace search as empty", () => {
    expect(parseQuotationExportQuery(new URLSearchParams("q=+"))).toEqual({ view: "active", q: null });
  });
  it.each(["view=drafts", "view=all", "view=", "view=active&view=sold", "q=a&q=b", "q=%00", "q=%7f",
    `q=${"a".repeat(201)}`, "role=OWNER", "page=2", "pageSize=10"])("rejects unsupported or invalid filter %s", (query) => {
    expect(() => parseQuotationExportQuery(new URLSearchParams(query))).toThrow(QuotationExportQueryError);
  });
  it("matches client names and the displayed Manila quotation number case-insensitively", () => {
    const quotation = { id: "quotation-wqnf", createdAt: "2026-09-14T16:30:00Z", clientName: "Schneider" };
    expect(quotationMatchesSearch(quotation, " SCHNEI ")).toBe(true);
    expect(quotationMatchesSearch(quotation, "qt-20260915-wqnf")).toBe(true);
    expect(quotationMatchesSearch(quotation, "qt-20260914-wqnf")).toBe(false);
    expect(quotationMatchesSearch(quotation, "unrelated")).toBe(false);
    expect(quotationMatchesSearch(quotation, null)).toBe(true);
  });
});
