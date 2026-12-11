"use client";

import { useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { readJsonObjectResponse } from "@/lib/fetch-json";

export function CancelQuotationRevision({ quotationId, revisionId, expectedUpdatedAt, revisionUpdatedAt, disabled, onCanceled, size = "sm", className }: {
  quotationId: string; revisionId: string; expectedUpdatedAt?: string; revisionUpdatedAt?: string; disabled?: boolean; onCanceled: () => void;
  size?: ComponentProps<typeof Button>["size"]; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  async function cancel() {
    if (pending) return;
    setPending(true);
    try {
      const response = await fetch(`/api/quotations/${encodeURIComponent(quotationId)}/revision`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revisionId, ...(expectedUpdatedAt ? { expectedUpdatedAt } : {}), ...(revisionUpdatedAt ? { revisionUpdatedAt } : {}) }),
      });
      const result = await readJsonObjectResponse<{ quotation: unknown }>(response, "Unable to cancel this revision.");
      if (!result.ok) { toast.error(result.error); return; }
      toast.success("Revision canceled. Original quotation retained.");
      setOpen(false); onCanceled();
    } catch { toast.error("Unable to cancel this revision. Refresh and try again."); }
    finally { setPending(false); }
  }
  return <>
    <Button type="button" variant="outline" size={size} className={className} disabled={disabled || pending} onClick={() => setOpen(true)}>Cancel revision</Button>
    <CatalogConfirmDialog open={open} pending={pending} onOpenChange={setOpen}
      title="Cancel this revision?" description="The revision draft and any unsaved edits will be discarded. A revision already created as a quotation will be archived. The original quotation and its previous customer acceptance will be kept."
      confirmLabel="Cancel revision" pendingLabel="Canceling…" confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover" onConfirm={() => { void cancel(); }} />
  </>;
}
