import { describe, expect, it } from "vitest";
import { panelPreviewFixture } from "@/lib/quotation-preview.test-fixtures";
import { compareDraftPreview, quotationDraftPreviewHref, type QuotationDraftPreview } from "./draft-preview";

describe("draft preview creation review", () => {
  const { quotation } = panelPreviewFixture(true);
  const preview: QuotationDraftPreview = { ...quotation, draftId: "saved-draft" };
  it("links to one saved record, escaping its ID", () => {
    expect(quotationDraftPreviewHref("a/b?x=1")).toBe("/quotations?view=drafts&draftId=a%2Fb%3Fx%3D1");
  });
  it("has no difference for unchanged saved values or changed catalog-only fields", () => {
    expect(compareDraftPreview(preview, { ...quotation, items: quotation.items.map((item) => ({ ...item, material: { ...item.material, pricePerMeter: 99999 } })) })).toBeNull();
  });
  it("identifies price changes even when the total stays the same", () => {
    const items = quotation.items.map((item, index) => ({ ...item, unitPriceSnapshot: (item.unitPriceSnapshot ?? 0) + (index === 0 ? 10 : 0) }));
    const review = compareDraftPreview(preview, { ...quotation, items });
    expect(review).toMatchObject({ quotationId: quotation.id, previousTotal: quotation.totalAmount, savedTotal: quotation.totalAmount });
    expect(review?.changes).toHaveLength(1);
    expect(review?.changes[0]).toContain("unit price PHP");
  });
  it("identifies quantity, added and removed lines", () => {
    const review = compareDraftPreview(preview, { ...quotation, totalAmount: 1, items: [
      { ...quotation.items[0], quantity: quotation.items[0].quantity + 1 },
      { ...quotation.items[1], materialId: "new-material" },
    ] });
    expect(review?.changes.join(" ")).toMatch(/quantity.*removed.*added/);
  });
});
