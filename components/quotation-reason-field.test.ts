import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuotationReasonField } from "./quotation-reason-field";

describe("quotation reason control", () => {
  it("labels the optional bounded reason and associates its character guidance", () => {
    const html = renderToStaticMarkup(createElement(QuotationReasonField, { id: "reason", reason: " Review ", pending: false, onChange: () => {} }));
    expect(html).toContain('for="reason"');
    expect(html).toContain("(optional)");
    expect(html).toContain('maxLength="500"');
    expect(html).toContain('aria-describedby="reason-hint"');
    expect(html).toContain("6/500 characters");
    expect(html).not.toContain("required=");
  });
  it("disables editing while the confirmed decision is being saved", () => {
    const html = renderToStaticMarkup(createElement(QuotationReasonField, { id: "reason", reason: "", pending: true, onChange: () => {} }));
    expect(html).toContain("disabled=");
  });
});
