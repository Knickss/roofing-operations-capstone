import { describe, expect, it } from "vitest";
import { escapeCsvCell, serializeCsv } from "./csv";

describe("escapeCsvCell", () => {
  it("quotes empty values", () => {
    expect(escapeCsvCell(null)).toBe('""');
    expect(escapeCsvCell(undefined)).toBe('""');
    expect(escapeCsvCell("")).toBe('""');
  });

  it("escapes quotes, commas, and line breaks", () => {
    expect(escapeCsvCell('12" rib')).toBe('"12"" rib"');
    expect(escapeCsvCell("red, blue")).toBe('"red, blue"');
    expect(escapeCsvCell("line\nbreak")).toBe('"line\nbreak"');
  });

  it("neutralizes spreadsheet formula prefixes", () => {
    expect(escapeCsvCell("=1+1")).toBe(`"'=1+1"`);
    expect(escapeCsvCell("+cmd")).toBe(`"'+cmd"`);
    expect(escapeCsvCell("-1")).toBe(`"'-1"`);
    expect(escapeCsvCell("@SUM(A1)")).toBe(`"'@SUM(A1)"`);
  });
  it("preserves typed negative numeric cells while protecting negative-looking text", () => {
    expect(escapeCsvCell(-12.5)).toBe('"-12.5"');
    expect(escapeCsvCell("-12.5")).toBe(`"'-12.5"`);
  });
  it.each([" =1+1", "\t=1+1", "\r@SUM(A1)", "\n+cmd", "\uFEFF-1", "\tplain"])("protects leading whitespace/control prefixes in %j", (value) => {
    expect(escapeCsvCell(value)).toBe(`"'${value}"`);
  });
});

describe("serializeCsv", () => {
  it("joins rows with CRLF", () => {
    expect(
      serializeCsv([
        ["SKU", "Product"],
        ["HS-1", "Long span"],
      ]),
    ).toBe('"SKU","Product"\r\n"HS-1","Long span"');
  });
});
