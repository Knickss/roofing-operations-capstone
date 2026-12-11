import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CuttingPlanReview } from "@/app/(app)/estimator/cutting-plan-review";
import { QuotationPreviewDialog } from "./quotation-preview-dialog";
import { panelPreviewFixture } from "@/lib/quotation-preview.test-fixtures";
import { formatCurrency } from "@/lib/formatters";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff, spandrelMaterial, spandrelTakeoff } from "@/lib/estimator/test-fixtures";

// Radix portals require a browser. Keep the dialog content visible for these
// markup assertions; real focus, scrolling and disclosure behavior is reviewed in-browser.
vi.mock("@/components/ui/dialog", () => {
  const Content = ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div>;
  return { Dialog: Content, DialogContent: Content, DialogHeader: Content, DialogFooter: Content,
    DialogTitle: Content, DialogDescription: Content };
});

describe("panel calculation and quotation presentation", () => {
  it("shows a draft's current calculated content without inventing quotation or payment metadata", () => {
    const { quotation } = panelPreviewFixture(true);
    const draft = { draftId: "persisted", updatedAt: quotation.updatedAt,
      clientName: quotation.clientName, clientPhone: quotation.clientPhone, totalAmount: quotation.totalAmount,
      items: quotation.items, calculationSnapshot: quotation.calculationSnapshot, gutterRun: quotation.gutterRun };
    const html = renderToStaticMarkup(<QuotationPreviewDialog draft={draft} open onOpenChange={() => {}} />);
    for (const text of ["Draft — prices recalculated from the current catalog", "Draft total", "Project measurements", "Unit price", "Subtotal", "Material take-off", "Plain spandrel", "Gutter 1"]) expect(html).toContain(text);
    expect(html).toContain(formatCurrency(quotation.totalAmount));
    for (const text of ["Date issued", "QT-", "No expiration", "Invoice payment status", "Download PDF"]) expect(html).not.toContain(text);
  });
  it("renders current results in form order and keeps physical quantities ahead of billing quantities", () => {
    const { result } = panelPreviewFixture(true);
    const html = renderToStaticMarkup(<CuttingPlanReview result={result} />);
    expect(html).toContain("515 panels × 0.6 m each");
    expect(html).toContain("65 pieces to purchase");
    expect(html).toContain("Calculated perimeter: 145.2 m");
    expect(html).toContain("2.25 m usable length includes the lapping allowance");
    const sections = ["roof-preview-title", "SPANDREL-preview-title", "DECKING-preview-title", "cutting-plans-title"].map((id) => html.indexOf(`id="${id}"`));
    expect(sections).toEqual([...sections].sort((a, b) => a - b));
    expect(sections.every((index) => index >= 0)).toBe(true);
    const panels = html.slice(sections[1], sections[3]);
    expect(panels.replace(/<[^>]*>/g, " ")).not.toMatch(/\b(utilization|offcut|scrap|minimum|spare|PANEL_COVERAGE_CEILING|PERIMETER_PIECE_CEILING)\b/i);
    const quantity = html.indexOf(">15 panels<");
    expect(quantity).toBeGreaterThan(0);
    expect(html.indexOf("80 linear meters billed", quantity)).toBeGreaterThan(quantity);
    expect(html).toContain("Decking 1: 10 × 6 m");
    expect(html).toContain("Decking 2: 5 × 4 m");
    expect(html).toContain("Spandrel mouldings:");
    expect(html).toContain(formatCurrency(result.totals.totalAmount));
  });

  it("retains the saved four-column/stacked layout, frozen material identities and distinct manual rows", () => {
    const { quotation } = panelPreviewFixture();
    const html = renderToStaticMarkup(<QuotationPreviewDialog quotation={quotation} open onOpenChange={() => {}} />);
    expect(html).toContain("sm:grid-cols-[minmax(0,2fr)_0.7fr_0.8fr_0.8fr]");
    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("Plain spandrel 0.40 mm");
    expect(html).not.toContain("Changed catalog name");
    expect(html).not.toContain("CHANGED-SKU");
    expect(html).toContain("15 panels");
    expect(html).toContain("80 linear meters billed");
    expect(html).toContain("0.75 linear meters billed");
    expect(html).toContain("550.00 / linear meter");
    expect(html).toContain("100.00 / piece");
    expect(html).toContain("65 pieces");
    expect(html).toContain("2 pieces");
    expect(html.indexOf("Spandrel moulding")).toBeLessThan(html.indexOf("Manual add-ons"));
    expect(html).toContain(formatCurrency(quotation.totalAmount));
    const auditStart = html.indexOf('<details class="group/audit');
    expect(auditStart).toBeGreaterThan(0);
    expect(html.slice(auditStart, html.indexOf(">", auditStart))).not.toMatch(/\bopen\b/);
    const ordinary = html.slice(0, auditStart);
    expect(ordinary).not.toMatch(/PANEL_COVERAGE_CEILING|PERIMETER_PIECE_CEILING|Length mode|Roof pitch/);
    expect(html.slice(auditStart)).toContain("Panel count from effective coverage");
    expect(html.slice(auditStart)).toContain("Moulding pieces from perimeter");
    expect(html.slice(auditStart)).toContain("Panel quantities are rounded up to whole panels");
    expect(html.slice(auditStart)).toContain("Moulding quantities are rounded up to whole pieces");
    expect(html).not.toMatch(/ceil\(|PANEL_COVERAGE_CEILING|PERIMETER_PIECE_CEILING/);
    expect(html).not.toContain("Stock piece #");
  });

  it("shows missing panel details without replacing saved billing quantities or borrowing another color's batches", () => {
    const { quotation } = panelPreviewFixture();
    quotation.items = quotation.items.filter((item) => item.selectedColor === "Blue").map((item) => ({ ...item, panelRequirementSnapshot: null }));
    const html = renderToStaticMarkup(<QuotationPreviewDialog quotation={quotation} open onOpenChange={() => {}} />);
    const rows = html.slice(0, html.indexOf("Grand quotation total"));
    expect(rows).toContain("Panel details not recorded");
    expect(rows).toContain("80 linear meters billed");
    expect(rows).not.toContain("15 panels");
    expect(rows).not.toContain("Decking 2: 5 × 4 m");
  });

  it("omits empty sections and supports long material names without truncating panel identity", () => {
    const longName = `Webdeck ${"long material specification ".repeat(12)}0.80 mm`;
    const deck = calculateEstimate({ materials: [deckingMaterial({ name: longName })], deckingTakeoffs: [deckingTakeoff()] });
    const html = renderToStaticMarkup(<CuttingPlanReview result={deck} />);
    expect(html).toContain(longName);
    expect(html).toContain("max-w-full whitespace-normal break-words");
    expect(html).not.toContain('id="SPANDREL-preview-title"');
    expect(html).not.toContain('id="roof-preview-title"');
    expect(html).not.toContain('id="cutting-plans-title"');
    const spandrel = calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: [spandrelTakeoff()] });
    const spandrelHtml = renderToStaticMarkup(<CuttingPlanReview result={spandrel} />);
    expect(spandrelHtml).not.toContain('id="DECKING-preview-title"');
    expect(spandrelHtml).not.toContain("pieces to purchase");
  });
});
