import { createElement, type PropsWithChildren } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { upsertPanelCartLine, type POSMaterial } from "@/lib/pos/cart";
import type { PanelCut } from "@/lib/direct-panel-requirements";
import { PanelOrderDialog } from "./panel-order-dialog";

vi.mock("@/components/ui/dialog", async () => {
  const { createElement } = await import("react");
  const content = ({ children }: PropsWithChildren) => createElement("div", null, children);
  return { Dialog: content, DialogContent: content, DialogHeader: content,
    DialogTitle: content, DialogDescription: content, DialogFooter: content };
});

const product: POSMaterial = { id: "panel", name: "Plain spandrel with a long catalog description", profile: "SPANDREL_PANEL",
  category: "SPANDREL", unitType: "METER", pricePerMeter: 80, stockQuantity: 1000, canSellDirectly: true,
  fulfillmentMode: "STOCKED", allowedColors: [] };
type Props = Parameters<typeof PanelOrderDialog>[0];
function render(props: Partial<Props> = {}) {
  return renderToStaticMarkup(createElement(PanelOrderDialog, { product, onClose: () => {}, onSave: () => null, ...props }));
}

describe("panel order dialog", () => {
  it.each([
    { cuts: [{ panelCount: 515, panelLengthM: 0.6 }], category: "SPANDREL", rate: 80, panels: "515 panels", meters: "309", amount: "₱24,720.00" },
    { cuts: [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }], category: "STEEL_DECKING", rate: 550, panels: "15 panels", meters: "80", amount: "₱44,000.00" },
    { cuts: [{ panelCount: 3, panelLengthM: 0.125 }], category: "SPANDREL", rate: 80, panels: "3 panels", meters: "0.375", amount: "₱30.00" },
    { cuts: [{ panelCount: 1, panelLengthM: 0.375 }, { panelCount: 1, panelLengthM: 0.375 }], category: "SPANDREL", rate: 80.25, panels: "2 panels", meters: "0.75", amount: "₱60.19" },
  ] satisfies { cuts: PanelCut[]; category: string; rate: number; panels: string; meters: string; amount: string }[])("previews the final count, meters and amount $amount", ({ cuts, category, rate, panels, meters, amount }) => {
    const html = render({ product: { ...product, category, pricePerMeter: rate }, initialCuts: cuts });
    expect(html).toContain(panels);
    expect(html).toContain(`${meters} linear meters billed`);
    expect(html).toContain(amount);
    expect(html).toContain("Panel length (m)");
    expect(html).toContain("grid-cols-2 items-start");
    expect(html).not.toMatch(/Feet|Project width|Coverage|Perimeter|Pitch|Installed area/i);
    expect(html).toContain("Mouldings are added separately");
    expect(html).toContain('aria-label="Panels for length group 1"');
    expect(html).toContain('aria-label="Panel length (m) for length group 1"');
  });

  it.each(["SPANDREL", "STEEL_DECKING"])("uses the family title for a new %s order", (category) => {
    expect(render({ product: { ...product, category } })).toContain(category === "SPANDREL" ? "Order spandrel panels" : "Order decking panels");
  });

  it("prefills editing groups and catalog color without showing a color control for bare decking", () => {
    const html = render({ product: { ...product, allowedColors: ["White", "Blue"] }, initialColor: "Blue",
      initialCuts: [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }] });
    expect(html).toContain("Edit panels");
    expect(html).toContain("Save panels");
    expect(html).toContain('id="panel-color"');
    expect(html).toContain("Blue");
    expect(html).toContain('value="10"');
    expect(html).toContain('value="6"');
    expect(html).toContain('value="5"');
    expect(html).toContain('value="4"');
    expect(render({ product: { ...product, category: "STEEL_DECKING" } })).not.toContain('id="panel-color"');
  });

  it("previews the same merged amount the basket will bill on add and color collision edits", () => {
    const priced = { ...product, pricePerMeter: 80.25, allowedColors: ["White", "Blue"] };
    const cut = [{ panelCount: 1, panelLengthM: 0.375 }];
    const cart = upsertPanelCartLine([], priced, cut, "White");
    expect(render({ product: priced, cart, initialCuts: cut, initialColor: "White" })).toContain("₱60.19");
    expect(render({ product: priced, cart, initialCuts: cut, initialColor: "White" })).toContain("including 1 panel already in the basket");
    const both = upsertPanelCartLine(cart, priced, cut, "Blue");
    expect(render({ product: priced, cart: both, lineKey: "panel::Blue", initialCuts: cut, initialColor: "White" })).toContain("₱60.19");
    expect(render({ product: priced, cart: both, lineKey: "panel::Blue", initialCuts: cut, initialColor: "Blue" })).toContain("₱30.09");
  });

  it.each([
    [{ panelCount: 0, panelLengthM: 1 }], [{ panelCount: 1.5, panelLengthM: 1 }],
    [{ panelCount: 100001, panelLengthM: 1 }], [{ panelCount: Number.MAX_SAFE_INTEGER + 1, panelLengthM: 1 }],
    [{ panelCount: 1, panelLengthM: 0 }], [{ panelCount: 1, panelLengthM: -1 }],
    [{ panelCount: 1, panelLengthM: 100.001 }], [{ panelCount: 1, panelLengthM: 0.1401 }],
  ].map((initialCuts) => ({ initialCuts })))("does not preview invalid counts/lengths: %j", ({ initialCuts }) => {
    expect(render({ initialCuts })).not.toContain("linear meters billed");
  });

  it("reports stock, group and total budgets using the shared basket validator", () => {
    expect(render({ initialCuts: [{ panelCount: 515, panelLengthM: 0.6 }], product: { ...product, stockQuantity: 308 } })).toContain("Only 308 linear meters");
    expect(render({ initialCuts: Array.from({ length: 33 }, () => ({ panelCount: 1, panelLengthM: 1 })) })).toContain("between 1 and 32");
    expect(render({ initialCuts: [{ panelCount: 100000, panelLengthM: 100 }], product: { ...product, fulfillmentMode: "MADE_TO_ORDER" } })).toContain("1000000 m");
    expect(render({ initialCuts: [] })).toContain("Add a length group");
  });

  it("locks entry and saving during a pending payment", () => {
    const html = render({ disabled: true, initialCuts: [{ panelCount: 1, panelLengthM: 1 }] });
    expect(html).toContain('<fieldset disabled=""');
    expect(html).toContain("Panel changes are locked");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save panels<\/button>/);
  });
});
