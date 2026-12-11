import { pdf } from "@react-pdf/renderer";
import { QuotationPDF } from "@/components/QuotationPDF";
import { formatQuotationPdfFileName } from "@/lib/quotations/document";
import type { Quotation } from "@/lib/quotation-types";

/** Imported by the download action, never while rendering quotation rows. */
export async function downloadQuotationPdf(quotation: Quotation, signal: AbortSignal) {
  const blob = await pdf(<QuotationPDF quotation={quotation} />).toBlob();
  if (signal.aborted) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = formatQuotationPdfFileName(quotation);
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}
