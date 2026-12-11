"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Accordion, AccordionItem, AccordionContent, AccordionTrigger } from "@/components/ui/accordion";
import { CancelQuotationRevision } from "@/components/cancel-quotation-revision";

const QuotationDetailViewer = dynamic(() => import("@/components/quotation-detail-viewer").then((module) => module.QuotationDetailViewer));
const actionClassName = "h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm";

export function RevisionNotice({ originalId, originalReference, originalUpdatedAt, draftId, draftUpdatedAt, note, recovered, confirmed, disabled, onConfirmedChange, onCanceled }: {
  originalId: string; originalReference?: string | null; originalUpdatedAt?: string; draftId: string; draftUpdatedAt?: string;
  note: string | null; recovered: boolean; confirmed: boolean; disabled: boolean;
  onConfirmedChange: (value: boolean) => void; onCanceled: () => void;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);

  return <section className="space-y-4 text-sm" aria-label="Quotation revision">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="font-semibold text-ink-strong">Revision draft{originalReference ? <span className="font-normal text-ink-muted"> · {originalReference}</span> : null}</h2>
        <p className="max-w-3xl leading-relaxed text-ink-muted">The original quotation is on hold. Save this draft, then create a revised quotation for customer review and acceptance.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" className={actionClassName} onClick={() => setPreviewOpen(true)}><Eye className="size-4" />View original</Button>
        <CancelQuotationRevision quotationId={originalId} revisionId={draftId} expectedUpdatedAt={originalUpdatedAt} revisionUpdatedAt={draftUpdatedAt} disabled={disabled} onCanceled={onCanceled} size="default" className={actionClassName} />
      </div>
    </div>
    {recovered ? <p className="text-sm text-info">Saved inputs recovered. Review and save this draft to keep the restored measurements.</p> : null}
    {note ? <div className="space-y-3">
      <div className="flex items-start gap-2 text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" /><p className="font-medium">Some original inputs need review</p></div>
      <p className="leading-relaxed text-ink-muted">Complete the missing measurements and check the original products, quantities, and colors before saving.</p>
      <Accordion type="single" collapsible><AccordionItem value="recovery"><AccordionTrigger className="py-1 text-xs text-ink-muted">Recovery details</AccordionTrigger><AccordionContent className="text-xs leading-relaxed text-ink-muted">{note}</AccordionContent></AccordionItem></Accordion>
      <div className="flex items-start gap-3"><Checkbox id="revision-inputs-reviewed" className="mt-0.5" disabled={disabled} checked={confirmed} onCheckedChange={(value) => onConfirmedChange(value === true)} /><Label htmlFor="revision-inputs-reviewed" className="block font-normal leading-relaxed">I checked every original item and completed the missing inputs.</Label></div>
    </div> : null}
    {previewOpen ? <QuotationDetailViewer quotationId={originalId} onClose={() => setPreviewOpen(false)} /> : null}
  </section>;
}
