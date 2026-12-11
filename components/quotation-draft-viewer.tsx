"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { QuotationPreviewDialog } from "@/components/quotation-preview-dialog";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { getApiErrorMessage, readJsonObjectResponse } from "@/lib/fetch-json";
import { compareDraftPreview, type DraftCreationReview, type QuotationDraftPreview } from "@/lib/quotations/draft-preview";
import type { Quotation } from "@/lib/quotation-types";

export function QuotationDraftViewer({ draftId, onClose, onCreated, confirmOnLoad = false }: {
  draftId: string;
  onClose: () => void;
  onCreated: (quotation: Quotation, review: DraftCreationReview | null) => void;
  confirmOnLoad?: boolean;
}) {
  const [loaded, setLoaded] = useState<{ id: string; preview: QuotationDraftPreview | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState(confirmOnLoad);
  const [pending, setPending] = useState(false);
  const creating = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/quotation-drafts/${encodeURIComponent(draftId)}/preview`, { cache: "no-store", signal: controller.signal });
        const result = await readJsonObjectResponse<QuotationDraftPreview>(response, "Unable to open this draft preview.");
        if (!controller.signal.aborted) setLoaded({ id: draftId, preview: result.ok ? result.data : null, error: result.ok ? null : result.error });
      } catch {
        if (!controller.signal.aborted) setLoaded({ id: draftId, preview: null, error: "Unable to connect. Retry or close this preview and try again." });
      }
    }
    void load();
    return () => { active.current = false; controller.abort(); };
  }, [draftId, attempt]);
  const current = loaded?.id === draftId ? loaded : null;
  const preview = current?.preview;
  async function createQuotation() {
    if (!preview || creating.current) return;
    creating.current = true;
    setPending(true);
    try {
      const response = await fetch(`/api/quotation-drafts/${encodeURIComponent(draftId)}/issue`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: preview.updatedAt }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!active.current) return;
      if (!response.ok) {
        toast.error(getApiErrorMessage(body, "Unable to create quotation."));
        if (!confirmOnLoad) setConfirm(false);
        // A stale draft must be reviewed again before another creation attempt.
        if (response.status === 409) {
          setLoaded(null);
          setAttempt((value) => value + 1);
        }
        return;
      }
      const quotation = body as Quotation;
      onCreated(quotation, compareDraftPreview(preview, quotation));
    } catch {
      if (active.current) toast.error("Unable to create quotation. Check Active before retrying if the response was lost.");
    } finally {
      creating.current = false;
      if (active.current) setPending(false);
    }
  }
  if (!preview) return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogTitle>Draft preview</DialogTitle>
        <DialogDescription>{current?.error ?? "Loading saved draft and current catalog prices…"}</DialogDescription>
        {!current ? <LoaderCircle aria-label="Loading draft preview" className="size-5 animate-spin" /> : null}
        <DialogFooter showCloseButton>
          {current?.error ? <><Button variant="outline" onClick={() => { setLoaded(null); setAttempt((value) => value + 1); }}>Retry</Button>
            <Button asChild variant="outline"><Link href={`/estimator?draftId=${encodeURIComponent(draftId)}`}>Edit estimate</Link></Button></> : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return <>
    {!confirmOnLoad ? <QuotationPreviewDialog draft={preview} open={!confirm} onOpenChange={(open) => { if (!open && !creating.current) onClose(); }} footer={<>
      <Button asChild variant="outline" disabled={pending}><Link aria-disabled={pending} tabIndex={pending ? -1 : undefined} onClick={(event) => { if (pending) event.preventDefault(); }} href={`/estimator?draftId=${encodeURIComponent(draftId)}`}>Edit estimate</Link></Button>
      <Button variant="brand" disabled={pending} onClick={() => setConfirm(true)}>Create quotation</Button>
    </>} /> : null}
    <CatalogConfirmDialog open={confirm} pending={pending} title="Create this quotation?"
      description="Current catalog prices are calculated and saved as a Pending quotation for customer review. The source draft is removed. Creating a quotation does not send it, record acceptance, or create a receipt."
      confirmLabel="Create quotation" pendingLabel="Creating…" onOpenChange={(open) => {
        if (creating.current) return;
        if (!open && confirmOnLoad) onClose();
        else setConfirm(open);
      }} onConfirm={() => { void createQuotation(); }} />
  </>;
}
