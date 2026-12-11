"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { QuotationPreviewDialog } from "@/components/quotation-preview-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import type { Quotation } from "@/lib/quotation-types";
import type { DraftCreationReview } from "@/lib/quotations/draft-preview";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { formatCurrency } from "@/lib/formatters";
import { QuotationCustomerHistory } from "@/components/quotation-customer-actions";

export function QuotationDetailViewer({ quotationId, onClose, creationReview }: { quotationId: string | null; onClose: () => void; creationReview?: DraftCreationReview | null }) {
  const [loaded, setLoaded] = useState<{ id: string; quotation: Quotation | null; error: string | null } | null>(null);
  const [pdfPending, setPdfPending] = useState(false);
  const pdfRequest = useRef<AbortController | null>(null);
  useEffect(() => () => { pdfRequest.current?.abort(); }, [quotationId]);

  useEffect(() => {
    if (!quotationId) return;
    const id = quotationId;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/quotations/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
        const result = await readJsonObjectResponse<Quotation>(response, "Unable to open this quotation.");
        if (controller.signal.aborted) return;
        setLoaded({ id, quotation: result.ok ? result.data : null, error: result.ok ? null : result.error });
      } catch {
        if (!controller.signal.aborted) setLoaded({ id, quotation: null, error: "Unable to connect. Close this preview and try again." });
      }
    }
    void load();
    return () => controller.abort();
  }, [quotationId]);

  const current = loaded?.id === quotationId ? loaded : null;
  async function downloadPdf() {
    if (!current?.quotation || pdfRequest.current) return;
    const controller = new AbortController();
    pdfRequest.current = controller;
    setPdfPending(true);
    try {
      const { downloadQuotationPdf } = await import("@/lib/quotation-pdf");
      if (!controller.signal.aborted) await downloadQuotationPdf(current.quotation, controller.signal);
    } catch {
      if (!controller.signal.aborted) toast.error("Unable to download this quotation.");
    } finally {
      if (!controller.signal.aborted) setPdfPending(false);
      if (pdfRequest.current === controller) pdfRequest.current = null;
    }
  }
  if (current?.quotation) {
    const review = creationReview?.quotationId === quotationId ? creationReview : null;
    return <QuotationPreviewDialog quotation={current.quotation} open={quotationId !== null} onOpenChange={(open) => { if (!open) onClose(); }}
      footer={<Button variant="outline" disabled={pdfPending} onClick={() => { void downloadPdf(); }}>{pdfPending ? "Preparing PDF…" : "Download PDF"}</Button>}
      reviewNotice={<><QuotationCustomerHistory quotation={current.quotation} />{review ? <section role="status" className="space-y-2 rounded-xl bg-warning-soft p-4 text-sm text-warning-strong">
        <p className="font-semibold">Catalog values changed since the draft preview</p>
        <p>Draft total: {formatCurrency(review.previousTotal)}. Saved quotation total: {formatCurrency(review.savedTotal)}.</p>
        <ul className="list-disc space-y-1 pl-5">{review.changes.map((change, index) => <li key={index}>{change}</li>)}</ul>
        <p>Review the saved quotation with the customer. The earlier draft preview did not record customer acceptance.</p>
      </section> : null}</>} />;
  }
  return (
    <Dialog open={quotationId !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogTitle>Quotation details</DialogTitle>
        <DialogDescription>{current?.error || "Loading quotation…"}</DialogDescription>
        {!current ? <LoaderCircle aria-label="Loading quotation" className="size-5 animate-spin text-ink-muted" /> : null}
      </DialogContent>
    </Dialog>
  );
}
