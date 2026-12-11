import { cloneElement } from "react";
import { pdf } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { QuotationPDF } from "@/components/QuotationPDF";
import { quotationPdfFixtures } from "@/lib/quotations/document.test-fixtures";
import type { Quotation } from "@/lib/quotation-types";

// Renderer diagnostic boundary: its onRender types omit the layout tree that
// this installed version supplies. Keep that dependency entirely in tests.
interface PdfLayoutNode {
  readonly type: string;
  readonly children?: readonly PdfLayoutNode[];
  readonly box?: { readonly top: number; readonly left: number; readonly width: number; readonly height: number };
  readonly props?: { readonly fixed?: boolean };
  readonly lines?: readonly { readonly runs: readonly { readonly string: string }[] }[];
}

function renderedText(node: PdfLayoutNode): string {
  if (node.lines) return node.lines.map((line) => line.runs.map((run) => run.string).join("")).join("\n");
  return (node.children ?? []).map(renderedText).join("\n");
}

async function renderCustomerPdf(quotation: Quotation) {
  let layout: PdfLayoutNode | undefined;
  const document = cloneElement(QuotationPDF({ quotation }), { onRender: (data: unknown) => {
    layout = (data as { _INTERNAL__LAYOUT__DATA_: PdfLayoutNode })._INTERNAL__LAYOUT__DATA_;
  } });
  const blob = await pdf(document).toBlob();
  const bytes = Buffer.from(await blob.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  expect(layout?.type).toBe("DOCUMENT");
  const pages = layout!.children!;
  return { pages, text: pages.map(renderedText).join("\n").replace(/\s+/g, " ") };
}

function assertTextFramesInsidePage(node: PdfLayoutNode, page: PdfLayoutNode, x = 0, y = 0) {
  const left = x + (node.box?.left ?? 0);
  const top = y + (node.box?.top ?? 0);
  if (node.type === "TEXT" && node.box) {
    expect(left).toBeGreaterThanOrEqual(39);
    expect(left + node.box.width).toBeLessThanOrEqual(page.box!.width - 39);
    expect(top).toBeGreaterThanOrEqual(15);
    expect(top + node.box.height).toBeLessThanOrEqual(page.box!.height - 15);
  }
  for (const child of node.children ?? []) assertTextFramesInsidePage(child, page, left, top);
}

describe("rendered customer quotation PDFs", () => {
  const fixtures = quotationPdfFixtures();
  it("keeps the original validity and saved payment terms after conversion, using singular day", async () => {
    const quotation = { ...fixtures.owner, status: "Converted to Sale",
      paymentTermsSnapshot: { version: 1 as const, initialPaymentPercent: 25, balanceDueDays: 1 } };
    const before = JSON.stringify(quotation);
    const { text, pages } = await renderCustomerPdf(quotation);
    expect(text).toContain("VALID UNTIL");
    expect(text).toContain("Nov 13, 2026");
    expect(text).toContain("Payment terms: Minimum 25% downpayment. Balance payable within 1 day after the first payment.");
    expect(text).not.toContain("1 days");
    expect(JSON.stringify(quotation)).toBe(before);
    pages.forEach((page) => assertTextFramesInsidePage(page, page));
  });
  it.each(Object.entries(fixtures))("renders %s with complete saved order, numbered pages and no internal audit", async (name, quotation) => {
    const { text, pages } = await renderCustomerPdf(quotation);
    expect(text).not.toMatch(/Changed catalog name|CHANGED-SKU|FIRST_FIT|PANEL_COVERAGE|PERIMETER_PIECE|Saved calculation|utilization|offcut/i);
    expect(text.match(/GRAND TOTAL AMOUNT/g)).toHaveLength(1);
    expect(text.match(/ACCEPTED BY CUSTOMER/g)).toHaveLength(1);
    expect(text).toContain("Acceptance is separate from payment confirmation.");
    expect(text).toContain("Name / Signature");
    expect(text).toContain(`PHP ${quotation.totalAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    pages.forEach((page, index) => {
      assertTextFramesInsidePage(page, page);
      const pageText = renderedText(page).replace(/\s+/g, " ");
      expect(pageText).toContain(`Page ${index + 1} of ${pages.length}`);
    });
    // Each page that continues an item or its batches repeats the table labels;
    // pages containing only terms/sign-off retain the quotation header instead.
    for (const page of pages) {
      const pageText = renderedText(page).replace(/\s+/g, " ");
      if (/takeoff|linear meters billed|For: Ceiling batch|Manual hardware/.test(pageText)) {
        expect(pageText).toContain("MATERIAL DESCRIPTION");
        expect(pageText).toContain("SUBTOTAL (PHP)");
      }
      if (pageText.includes("This quotation is not a sales invoice.")) expect(pageText).toContain("TERMS AND CONDITIONS");
    }
    if (name === "owner") {
      for (const saved of ["Saved Roofing Business", "Saved customer", "123 Saved Street", "saved@example.com", "TIN 123-456-789",
        "40%", "15 days", "Nov 13, 2026", "Saved materials-only terms.", "Saved payment instructions:",
        "515 panels", "309 linear meters billed", "Combined ceiling: 515 × 0.6 m each", "65 pieces", "2 pieces", "24,720.00", "6,500.00", "80.00", "/ linear meter", "/ piece"])
        expect(text).toContain(saved);
      expect(text.indexOf("Spandrel moulding")).toBeLessThan(text.indexOf("MANUAL ADD-ONS"));
    }
    if (name === "decking") {
      for (const saved of ["Webdeck 48-inch 0.80 mm", "Webdeck 48-inch 1.00 mm", "Webdeck 48-inch 1.20 mm",
        "Flatdeck 24-inch 0.80 mm", "Flatdeck 24-inch 1.00 mm", "Flatdeck 16-inch 0.80 mm", "Flatdeck 16-inch 1.00 mm",
        "10 panels", "22 panels", "40 panels", "60 linear meters billed", "132 linear meters billed", "240 linear meters billed",
        "525.00", "665.00", "845.00", "325.00", "425.00", "285.00", "365.00",
        "31,500.00", "39,900.00", "50,700.00", "42,900.00", "56,100.00", "68,400.00", "87,600.00"])
        expect(text).toContain(saved);
    }
    if (name === "mixed") {
      for (const saved of ["15 panels", "80 linear meters billed", "Decking 1: 10 × 6 m each", "Decking 2: 5 × 4 m each", "Gray deck: 2 × 0.375 m each", "0.75 linear meters billed", "Color: White", "Color: Blue", "Color: Gray"])
        expect(text).toContain(saved);
    }
    if (name === "long") {
      expect(pages.length).toBeGreaterThan(2);
      for (let number = 1; number <= 32; number++) {
        expect(text).toContain(`Ceiling batch ${number} with`);
        expect(text).toContain(`Decking batch ${number}:`);
      }
      expect(text.match(/For: Ceiling batch/g)).toHaveLength(32);
      for (let number = 1; number <= 20; number++) expect(text).toContain(`Manual hardware ${number}`);
    }
    if (name === "legacy") {
      for (const saved of ["Legacy rib roofing", "8 sheets", "Legacy slope: 8 × 8.282 m", "66.258 linear meters billed", "Legacy box gutter", "2 pieces"])
        expect(text).toContain(saved);
      expect(text).not.toContain("panels");
    }
    if (name === "missing") {
      expect(text).toContain("Panel details not recorded");
      expect(text).toContain("80 linear meters billed");
      expect(text).not.toContain("15 panels");
      expect(text).not.toContain("Decking 2: 5 × 4 m each");
    }
  });
});
