import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StockReasonFields } from "./stock-reason-fields";

function render(reasonCode: string, delta = 1) {
  return renderToStaticMarkup(createElement(StockReasonFields, {
    id: "fixture", delta, reasonCode, otherReason: "Counted shelf", onReasonChange: () => {}, onOtherReasonChange: () => {},
  }));
}

describe("stock reason controls", () => {
  it("labels the required dropdown and omits comments for standard reasons", () => {
    const html = render("STOCK_RECEIVED");
    expect(html).toContain('for="fixture-reason"');
    expect(html).toContain('id="fixture-reason"');
    expect(html).toContain('aria-required="true"');
    expect(html).not.toContain('id="fixture-comment"');
  });

  it("shows the required bounded comment only for Other", () => {
    const html = render("OTHER");
    expect(html).toContain('for="fixture-comment"');
    expect(html).toContain('id="fixture-comment"');
    expect(html).toContain('maxLength="500"');
    expect(html).toContain('value="Counted shelf"');
    expect(html).toContain("required");
  });

  it("resets an incompatible directional choice to the selection prompt", () => {
    expect(render("STOCK_RECEIVED", -1)).toContain("Select a reason");
    expect(render("DAMAGED", 1)).toContain("Select a reason");
  });
});
