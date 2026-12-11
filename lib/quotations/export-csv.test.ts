import { describe, expect, it } from "vitest";
import { buildQuotationsCsv, QUOTATION_CSV_COLUMNS, type QuotationExportRow } from "./export-csv";

const quotation: QuotationExportRow = {
  id: "quotation-wqnf", clientName: "Schneider", status: "Approved", totalAmount: 66600,
  createdAt: new Date("2026-09-14T16:30:00Z"), updatedAt: "2026-09-15T01:00:00Z",
  validUntil: null, archivedAt: null, sale: null, _count: { items: 1 },
};

describe("quotation summary CSV", () => {
  it("exports one summary row with numeric money, Manila dates and optional blanks", () => {
    const csv = buildQuotationsCsv([quotation]);
    expect(csv.split("\r\n")[0]).toBe(QUOTATION_CSV_COLUMNS.map((column) => `"${column}"`).join(","));
    expect(csv.split("\r\n")[1]).toBe('"QT-20260915-WQNF","Schneider","2026-09-15 00:30","2026-09-15 09:00","Approved","66600.00","1","","",""');
  });

  it("retains quotation status when archived and includes validity and linked invoice", () => {
    const csv = buildQuotationsCsv([{ ...quotation, status: "Converted to Sale", archivedAt: "2026-10-01T00:00:00Z",
      validUntil: "2026-09-30T16:00:00Z", sale: { invoiceNumber: "INV-123" } }]);
    expect(csv).toContain('"Converted to Sale","66600.00","1","2026-10-01 00:00","2026-10-01 08:00","INV-123"');
  });

  it("escapes customer text and prevents spreadsheet formulas", () => {
    const csv = buildQuotationsCsv([{ ...quotation, clientName: '=HYPERLINK("private")\nCompany, Inc.' }]);
    expect(csv).toContain('"\'=HYPERLINK(""private"")\nCompany, Inc."');
    expect(buildQuotationsCsv([]).split("\r\n")).toHaveLength(1);
  });

  it("labels legacy issued draft statuses as pending", () => {
    expect(buildQuotationsCsv([{ ...quotation, status: "Draft" }])).toContain('"Pending"');
  });
});
