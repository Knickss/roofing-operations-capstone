import { createElement, type PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { POSMaterial } from "@/lib/pos/cart";
import type { RoofingCut } from "@/lib/roof-sheet-requirements";
import { RoofingOrderDialog } from "./roofing-order-dialog";

// Render the dialog content directly; its browser portal is outside this test.
vi.mock("@/components/ui/dialog", async () => {
  const { createElement } = await import("react");
  const content = ({ children }: PropsWithChildren) => createElement("div", null, children);
  return { Dialog: content, DialogContent: content, DialogHeader: content,
    DialogTitle: content, DialogDescription: content, DialogFooter: content };
});

const product: POSMaterial = {
  id: "roof", name: "Ribtype", sku: null, category: "ROOFING", unitType: "METER",
  pricePerMeter: 350, stockQuantity: 0, fulfillmentMode: "MADE_TO_ORDER", allowedColors: [],
};

describe("roofing order price preview", () => {
  it.each([
    { cuts: [{ sheetCount: 1, length: 12.125, lengthUnit: "FOOT" }], price: 350, expected: "₱1,293.50" },
    { cuts: [{ sheetCount: 1, length: 3.375, lengthUnit: "FOOT" }], price: 350, expected: "₱360.05" },
    { cuts: [{ sheetCount: 10, length: 4.35, lengthUnit: "METER" }], price: 399.99, expected: "₱17,399.57" },
  ] satisfies { cuts: RoofingCut[]; price: number; expected: string }[])("displays the rounded checkout amount $expected", ({ cuts, price, expected }) => {
    const html = renderToStaticMarkup(createElement(RoofingOrderDialog, {
      product: { ...product, pricePerMeter: price }, initialCuts: cuts,
      onClose: () => {}, onSave: () => {},
    }));
    expect(html).toContain(expected);
  });
});
