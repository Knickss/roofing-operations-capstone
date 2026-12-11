import { serializeCsv } from "@/lib/csv";
import { normalizeIssuedQuotationStatus, type IssuedQuotationView } from "@/lib/quotation-types";
import { formatSaleCsvDateTime } from "@/lib/sales/export-csv";
import { formatQuotationNumber } from "./document";

export const QUOTATION_CSV_COLUMNS = [
  "Quotation number", "Client name", "Date issued (Manila)", "Last updated (Manila)",
  "Quotation status", "Total amount (PHP)", "Line item count", "Valid until (Manila)",
  "Archived at (Manila)", "Linked invoice number",
] as const;

export type QuotationExportRow = {
  id: string;
  clientName: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  status: string;
  totalAmount: number;
  validUntil: Date | string | null;
  archivedAt: Date | string | null;
  sale: { invoiceNumber: string } | null;
  _count: { items: number };
};

export function buildQuotationsCsv(quotations: readonly QuotationExportRow[]): string {
  return serializeCsv([
    [...QUOTATION_CSV_COLUMNS],
    ...quotations.map((quotation) => [
      formatQuotationNumber({ ...quotation, createdAt: new Date(quotation.createdAt).toISOString() }),
      quotation.clientName,
      formatSaleCsvDateTime(quotation.createdAt),
      formatSaleCsvDateTime(quotation.updatedAt),
      normalizeIssuedQuotationStatus(quotation.status),
      quotation.totalAmount.toFixed(2),
      quotation._count.items,
      quotation.validUntil ? formatSaleCsvDateTime(quotation.validUntil) : "",
      quotation.archivedAt ? formatSaleCsvDateTime(quotation.archivedAt) : "",
      quotation.sale?.invoiceNumber ?? "",
    ]),
  ]);
}

export function quotationsCsvFilename(view: IssuedQuotationView): string {
  return `quotations-${view}.csv`;
}
