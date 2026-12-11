import { describe, expect, it } from "vitest";
import { parseSearchQuery, rankSearchResults, searchMatchScore, searchPages, SEARCH_RESULT_LIMIT, type SearchResult } from "./search";

describe("system search input", () => {
  it("trims search input without losing literal punctuation", () => {
    expect(parseSearchQuery(new URLSearchParams({ q: "  INV-2026_%  " }))).toBe("INV-2026_%");
    expect(parseSearchQuery(new URLSearchParams())).toBe("");
  });
  it.each(["q=a&q=b", "q=roof&role=OWNER", `q=${"a".repeat(81)}`, "q=roof%00", "q=roof%0A"])("rejects invalid query %s", (params) => {
    expect(() => parseSearchQuery(new URLSearchParams(params))).toThrow();
  });
});

describe("quick navigation", () => {
  it.each([ ["stock", "/materials"], ["receipts", "/pos/history"], ["password", "/account"], ["new estimate", "/estimator"], ["unpaid", "/pos/quotations?tab=outstanding"] ])("maps %s to its destination", (query, href) => {
    expect(searchPages(query, "EMPLOYEE")[0]?.href).toBe(href);
  });
  it("does not reveal administrative destinations to Employees", () => {
    for (const query of ["users", "staff", "audit", "reports", "analytics"]) {
      expect(searchPages(query, "EMPLOYEE")).toEqual([]);
      expect(searchPages(query, "OWNER").length).toBeGreaterThan(0);
    }
  });
  it("shows useful suggestions before typing", () => {
    expect(searchPages("", "EMPLOYEE").map((result) => result.href)).toEqual(["/materials", "/estimator", "/quotations", "/pos/history", "/account"]);
  });
  it("ranks an exact invoice above broad navigation matches and caps results", () => {
    const page: SearchResult = { id: "page", group: "pages", title: "History", description: "", href: "/pos/history", score: 2 };
    const invoice: SearchResult = { ...page, id: "sale", group: "sales", title: "INV-123", href: "/pos/history?saleId=123", score: 0 };
    const ranked = rankSearchResults([page, ...Array.from({ length: 20 }, (_, i) => ({ ...page, id: String(i) })), invoice]);
    expect(ranked[0]).toBe(invoice);
    expect(ranked).toHaveLength(SEARCH_RESULT_LIMIT);
  });
  it("uses case-insensitive exact, prefix and substring matches", () => {
    expect(searchMatchScore("INV-123", ["inv-123"])).toBe(0);
    expect(searchMatchScore("roof", [null, "Roof Sheet"])).toBe(1);
    expect(searchMatchScore("roof", ["Metal Roofing"])).toBe(2);
    expect(searchMatchScore("roof", ["Screw"])).toBe(3);
  });
});
