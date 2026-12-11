"use client";

import { quotationMinimumMessage, minimumQuantityIssues, readMinimumSnapshot } from "@/lib/catalog/sale-minimum";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { canEditQuotation, type Quotation } from "@/lib/quotation-types";
import { ACCEPTANCE_METHODS, PRESENTATION_METHODS, SIGNED_COPY_FORMATS, type SignedCopyFormat, customerQuotationLabel } from "@/lib/quotations/customer-decision";
import { buildQuotationDocumentItem, formatQuotationNumber, formatQuotationPaymentTerms } from "@/lib/quotations/document";
import { resolveBusinessDocument } from "@/lib/business-settings/types";
import { formatCurrency, formatDateTime } from "@/lib/formatters";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toneClasses } from "@/lib/ui-tones";
import Link from "next/link";
import { revisionHref } from "@/lib/quotations/revision-state";
import { CancelQuotationRevision } from "@/components/cancel-quotation-revision";

const actions = { PRESENTED: "Mark as shared with customer", ACCEPTED: "Record acceptance", DECLINED: "Record decline",
  WITHDRAWN: "Withdraw acceptance", REOPENED: "Reopen customer review", REVISION_STARTED: "Create revision draft" } as const;
type Action = keyof typeof actions;
const manilaNow = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);
const referenceFields: Record<string, { label: string; hint: string }> = {
  PDF_SHARED: { label: "Sharing reference", hint: "Where the PDF was shared, e.g. Messenger conversation with the customer." },
};

export function QuotationCustomerActions({ quotationId, onClose, onUpdated, mode = "decision" }: { quotationId: string; onClose: () => void; onUpdated: () => void; mode?: "decision" | "sharing" }) {
  const router = useRouter();
  const [q, setQuotation] = useState<Quotation | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [action, setAction] = useState<Action>("ACCEPTED");
  const [happenedAt, setHappenedAt] = useState(manilaNow);
  const [method, setMethod] = useState("IN_PERSON");
  const [presentationMethod, setPresentationMethod] = useState("IN_PERSON");
  const [presentationReference, setPresentationReference] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [signedCopyFormat, setSignedCopyFormat] = useState<SignedCopyFormat | "">("");
  const [confirmed, setConfirmed] = useState(false);
  const request = useRef<{ body: string; key: string } | null>(null);
  const submitting = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await readJsonObjectResponse<Quotation>(await fetch(`/api/quotations/${encodeURIComponent(quotationId)}`, { cache: "no-store", signal: controller.signal }), "Unable to load quotation.");
        if (controller.signal.aborted) return;
        if (!result.ok) { setError(result.error); return; }
        setQuotation(result.data);
      } catch { if (!controller.signal.aborted) setError("Unable to load quotation. Close and retry."); }
    })();
    return () => controller.abort();
  }, [quotationId]);
  const accepted = !!q?.effectiveAcceptanceId;
  const declined = q?.status.trim().toLowerCase() === "rejected";
  const sharing = mode === "sharing";
  const available: Action[] = accepted ? ["WITHDRAWN", "REVISION_STARTED"] : declined ? ["REOPENED", "REVISION_STARTED"] : ["ACCEPTED", "DECLINED", "REVISION_STARTED"];
  const selected = sharing ? "PRESENTED" : available.includes(action) ? action : available[0];
  const minimumMessage = q ? quotationMinimumMessage(q) : null;
  const canRecord = q && canEditQuotation(q) && !q.supersededById && (!sharing || (!accepted && !declined && !q.customerPresentedAt));
  const methods = Object.entries(PRESENTATION_METHODS);
  const selectedMethod = methods.some(([key]) => key === method) ? method : methods[0][0];
  const referenceField = referenceFields[selectedMethod];
  const disabled = pending || !canRecord;
  const status = q?.activeRevision ? customerQuotationLabel(q) : minimumMessage ? "Needs revision" : q ? customerQuotationLabel(q).replace("Customer acceptance not recorded", "Acceptance not recorded") : "";
  const issues = q && minimumMessage ? minimumQuantityIssues(q.items, [...new Map(q.items.map((line) => [line.materialId, line.material])).values()]) : [];
  function changeAction(value: string) {
    const next = available.find((key) => key === value);
    if (!next) return;
    setAction(next); setConfirmed(false); setReference(""); setReason(""); setError("");
  }
  async function submit() {
    if (!q || !canRecord || submitting.current || (selected === "ACCEPTED" && (!confirmed || !signedCopyFormat || minimumMessage))) return;
    let actual: string;
    try { actual = new Date(`${happenedAt}+08:00`).toISOString(); } catch { setError("Enter a valid date/time in Asia/Manila."); return; }
    const payload = { type: selected, happenedAt: actual, expectedUpdatedAt: q.updatedAt, method: selected === "ACCEPTED" ? "SIGNED" : selectedMethod,
      ...(selected === "ACCEPTED" ? { signedCopyFormat } : { reference }), reason, confirmed,
      ...(selected === "ACCEPTED" && !q.customerPresentedAt ? { presentationMethod, presentationReference } : {}) };
    const body = JSON.stringify(payload);
    if (request.current?.body !== body) request.current = { body, key: crypto.randomUUID() };
    submitting.current = true; setPending(true); setError("");
    try {
      const response = await fetch(`/api/quotations/${encodeURIComponent(q.id)}/customer-events`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId: request.current.key }) });
      const result = await readJsonObjectResponse<{ quotation: Quotation; draftId?: string; revisionQuotationId?: string }>(response, "Unable to record customer action.");
      if (!result.ok) { setError(`${result.error}${response.status === 409 ? " Close and reopen to review the current record." : ""}`); return; }
      toast.success(selected === "REVISION_STARTED" ? "Revision draft created. Original retained." : sharing ? "Quotation marked as shared. Awaiting customer acceptance." : "Customer action recorded. No payment was recorded.");
      onUpdated(); onClose();
      if (result.data.draftId) router.push(`/estimator?draftId=${encodeURIComponent(result.data.draftId)}`);
      else if (result.data.revisionQuotationId) router.push(`/quotations?quotationId=${encodeURIComponent(result.data.revisionQuotationId)}`);
    } catch { setError("Response unavailable. Retry the same details to recover this action without duplicating it."); }
    finally { submitting.current = false; setPending(false); }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" showCloseButton={!pending}>
      <DialogHeader className="shrink-0 px-6 pt-6 pb-4">
        <DialogTitle className="pr-6 text-lg font-semibold">{sharing ? "Mark as shared with customer" : "Customer decision"}</DialogTitle>
        <DialogDescription className={sharing ? "text-sm text-ink-muted" : "sr-only"}>{sharing ? "Record when you showed or gave this quotation to the customer. This does not send it or record acceptance." : "Record the customer’s decision about this quotation."}</DialogDescription>
        {q ? <div className="mt-2 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-words text-base font-medium text-ink-strong">{q.clientName}</p>
            <p className="text-xs text-ink-muted">{formatQuotationNumber(q)}</p>
            <Badge variant="secondary" className={`mt-1 h-auto min-h-5 max-w-full whitespace-normal text-left ${toneClasses[minimumMessage ? "warning" : accepted ? "success" : "neutral"]}`}>{status}</Badge>
          </div>
          <div className="text-right">
            <p className="text-xs text-ink-muted">Quotation total</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-ink-strong">{formatCurrency(q.totalAmount)}</p>
          </div>
        </div> : null}
      </DialogHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        {error ? <p role="alert" className="mb-4 text-sm text-danger-strong">{error}</p> : null}
        {!q && !error ? <p role="status" className="flex items-center gap-2 py-6 text-sm text-ink-muted"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />Loading quotation…</p> : null}
        {q ? <>
          {minimumMessage && !sharing ? <div role="alert" className="mb-4 flex items-start gap-3 rounded-lg bg-warning-soft p-3 text-sm text-ink-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="min-w-0 space-y-2">
              <p className="font-medium">Update quantities before recording acceptance</p>
              <ul className="space-y-1 text-ink-body">{issues.map((issue) => <li key={issue.materialId}>{issue.message}</li>)}</ul>
              {canRecord ? <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => changeAction("REVISION_STARTED")}>Create revision draft</Button> : null}
            </div>
          </div> : null}
          {q.revisionOfId ? <p className="mb-4 text-xs text-ink-muted">Revision of <a className="underline underline-offset-2" href={`/quotations?quotationId=${encodeURIComponent(q.revisionOfId)}`}>{q.revisionOf ? formatQuotationNumber(q.revisionOf) : "original quotation"}</a>. The original is on hold until this revision is accepted or canceled.</p> : null}

          <Accordion type="single" collapsible className="mb-5 border-y border-border">
            <AccordionItem value="quotation-details">
              <AccordionTrigger className="items-center rounded-none py-3 text-sm hover:no-underline">
                <span className="flex items-center gap-2"><FileText className="size-4 shrink-0 text-ink-muted" /><span>{q.items.length} {q.items.length === 1 ? "item" : "items"}<span className="mx-2 text-ink-faint">·</span>View quotation details</span></span>
              </AccordionTrigger>
              <AccordionContent className="[&_p:not(:last-child)]:mb-0"><CustomerQuotationDetails quotation={q} /></AccordionContent>
            </AccordionItem>
          </Accordion>

          {!canRecord ? <p role="alert" className="mb-4 text-sm text-danger-strong">{sharing ? "Sharing is already recorded or this quotation no longer allows sharing. Close and refresh the workspace." : "This quotation no longer allows customer actions. Close and refresh the workspace."}</p> : null}
          {q.activeRevision ? <div className="space-y-3 text-sm">
            <p className="text-ink-muted">This quotation is on hold while its revision is prepared and reviewed.</p>
            <div className="flex flex-wrap gap-2"><Button asChild size="sm"><Link href={revisionHref(q.activeRevision)}>{q.activeRevision.kind === "draft" ? "Resume revision" : "Review revision"}</Link></Button><CancelQuotationRevision quotationId={q.id} revisionId={q.activeRevision.id} expectedUpdatedAt={q.updatedAt} revisionUpdatedAt={q.activeRevision.updatedAt} onCanceled={() => { onUpdated(); onClose(); }} /></div>
          </div> : <form id="customer-decision-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <fieldset disabled={disabled} className="min-w-0 space-y-4">
              {!sharing ? <div className="space-y-2">
                <Label htmlFor="customer-action">Customer action</Label>
                <Select value={selected} disabled={disabled} onValueChange={changeAction}>
                  <SelectTrigger id="customer-action" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent position="popper">{available.map((key) => <SelectItem key={key} value={key}>{actions[key]}</SelectItem>)}</SelectContent>
                </Select>
              </div> : null}
              <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="customer-event-time">{selected === "ACCEPTED" ? "Date signed" : "Date and time"} <span className="font-normal text-ink-muted">(Manila)</span></Label>
                  <Input id="customer-event-time" type="datetime-local" step="60" required max={manilaNow()} value={happenedAt} onChange={(event) => setHappenedAt(event.target.value)} />
                </div>
                {selected === "ACCEPTED" ? <div className="min-w-0 space-y-2">
                  <Label htmlFor="signed-copy-format">Signed copy format</Label>
                  <Select value={signedCopyFormat} disabled={disabled} required onValueChange={(value) => {
                    if (Object.hasOwn(SIGNED_COPY_FORMATS, value)) { setSignedCopyFormat(value as SignedCopyFormat); setConfirmed(false); }
                  }}>
                    <SelectTrigger id="signed-copy-format" className="w-full"><SelectValue placeholder="Select signed copy" /></SelectTrigger>
                    <SelectContent position="popper">{Object.entries(SIGNED_COPY_FORMATS).map(([key, value]) => <SelectItem key={key} value={key}>{value}</SelectItem>)}</SelectContent>
                  </Select>
                </div> : selected === "PRESENTED" ? <div className="min-w-0 space-y-2">
                  <Label htmlFor="customer-method">How it was shared</Label>
                  <Select value={selectedMethod} disabled={disabled} onValueChange={(value) => { setMethod(value); setReference(""); setConfirmed(false); }}>
                    <SelectTrigger id="customer-method" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent position="popper">{methods.map(([key, value]) => <SelectItem key={key} value={key}>{value}</SelectItem>)}</SelectContent>
                  </Select>
                </div> : null}
              </div>
              {selected === "ACCEPTED" ? <p className="text-xs leading-relaxed text-ink-muted">File the signed copy under <span className="font-medium text-ink-body">{formatQuotationNumber(q)}</span>. This quotation number is saved as its filing reference.</p> : selected === "PRESENTED" ? <>
                <div className="grid gap-4">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="customer-reference">{referenceField?.label ?? "Reference"}<span className="font-normal text-ink-muted">{referenceField ? " (required)" : " (optional)"}</span></Label>
                    <Input id="customer-reference" required={!!referenceField} aria-describedby={referenceField ? "customer-reference-hint" : undefined} value={reference} maxLength={500} onChange={(event) => setReference(event.target.value)} />
                    {referenceField ? <p id="customer-reference-hint" className="text-xs text-ink-muted">{referenceField.hint}</p> : null}
                  </div>
                </div>
              </> : <div className="space-y-2"><Label htmlFor="customer-reason">Reason <span className="font-normal text-ink-muted">(required)</span></Label><Input id="customer-reason" required value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></div>}
              {selected === "ACCEPTED" ? <>
                {!q.customerPresentedAt ? <div className="space-y-3 rounded-lg bg-surface-subtle p-3">
                  <p className="text-sm font-medium">How the customer reviewed this quotation</p>
                  <p className="text-xs leading-relaxed text-ink-muted">This is saved together with acceptance. No separate sharing step is needed.</p>
                  <div className="space-y-2">
                    <Label htmlFor="inline-presentation">Review method</Label>
                    <Select value={presentationMethod} disabled={disabled} onValueChange={(value) => { setPresentationMethod(value); setPresentationReference(""); setConfirmed(false); }}>
                      <SelectTrigger id="inline-presentation" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent position="popper">{Object.entries(PRESENTATION_METHODS).map(([key, value]) => <SelectItem key={key} value={key}>{value}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {presentationMethod === "PDF_SHARED" ? <div className="space-y-2">
                    <Label htmlFor="presentation-reference">Sharing reference <span className="font-normal text-ink-muted">(required)</span></Label>
                    <Input id="presentation-reference" required aria-describedby="presentation-reference-hint" value={presentationReference} maxLength={500} onChange={(event) => setPresentationReference(event.target.value)} />
                    <p id="presentation-reference-hint" className="text-xs text-ink-muted">{referenceFields.PDF_SHARED.hint}</p>
                  </div> : null}
                </div> : null}
                <div className="flex items-start gap-3 pt-1">
                  <Checkbox id="customer-confirmed" className="mt-0.5" disabled={disabled} checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} />
                  <Label htmlFor="customer-confirmed" className="block text-sm leading-relaxed font-normal">I verified that {q.clientName} signed this quotation and agreed to its items, quantities, prices, and terms.</Label>
                </div>
              </> : null}
            </fieldset>
          </form>}
        </> : null}
      </div>
      <DialogFooter className="m-0 shrink-0 px-6 py-4">
        <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
        {!q?.activeRevision ? <Button type="submit" form="customer-decision-form" disabled={disabled || (selected === "ACCEPTED" && (!confirmed || !signedCopyFormat || Boolean(minimumMessage)))}>{pending ? <><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />Recording…</> : actions[selected]}</Button> : null}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CustomerQuotationDetails({ quotation }: { quotation: Quotation }) {
  const document = resolveBusinessDocument(quotation.documentSnapshot);
  const paymentTerms = formatQuotationPaymentTerms(quotation);
  return <section className="space-y-4 pb-2 text-sm" aria-label="Saved quotation for customer review">
    {quotation.validUntil ? <p className="text-xs text-ink-muted">Valid until {formatDateTime(quotation.validUntil)}</p> : null}
    <table className="w-full table-fixed text-left">
      <caption className="sr-only">Saved quotation items and prices</caption>
      <thead className="text-xs text-ink-muted">
        <tr className="border-b border-border"><th scope="col" className="w-[68%] pb-2 font-medium">Item / quantity</th><th scope="col" className="pb-2 text-right font-medium">Amount</th></tr>
      </thead>
      <tbody className="divide-y divide-border">{quotation.items.map((item) => {
        const line = buildQuotationDocumentItem(item, quotation);
        return <tr key={item.id}>
          <td className="py-3 pr-4 align-top break-words">
            <p className="font-medium text-ink-strong">{line.materialName}</p>
            <div className="mt-1 space-y-1 text-xs text-ink-muted">
              {item.selectedColor ? <p>Color: {item.selectedColor}</p> : null}
              <p>{line.quantityText} · {formatCurrency(line.unitPrice)} / {line.billingUnit}</p>
              {line.billingQuantityText ? <p>{line.billingQuantityText}</p> : null}
              {line.evidenceText ? <p>{line.evidenceText}</p> : null}
              {line.batches.map((batch) => <p key={batch.id}>{batch.text}</p>)}
              {line.mouldingLabels.map((label, index) => <p key={index}>For: {label}</p>)}
            </div>
          </td>
          <td className="py-3 text-right align-top font-medium tabular-nums text-ink-strong [overflow-wrap:anywhere]">{formatCurrency(item.subtotal)}</td>
        </tr>;
      })}</tbody>
      <tfoot><tr className="border-t border-border font-semibold"><th scope="row" className="pt-3">Total</th><td className="pt-3 text-right tabular-nums [overflow-wrap:anywhere]">{formatCurrency(quotation.totalAmount)}</td></tr></tfoot>
    </table>
    {paymentTerms ? <div className="space-y-1"><h3 className="font-medium text-ink-strong">Payment terms</h3><p className="text-xs leading-relaxed text-ink-muted">{paymentTerms}</p></div> : null}
    {document.quotationTerms.length ? <div className="space-y-2"><h3 className="font-medium text-ink-strong">Terms and conditions</h3><ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-ink-muted">{document.quotationTerms.map((term, index) => <li key={index}>{term}</li>)}</ol></div> : null}
    {document.paymentInstructions ? <div className="space-y-1"><h3 className="font-medium text-ink-strong">Payment instructions</h3><p className="text-xs leading-relaxed text-ink-muted">{document.paymentInstructions}</p></div> : null}
    <p className="text-xs text-ink-muted">Customer acceptance is separate from payment and delivery.</p>
  </section>;
}

export function QuotationCustomerHistory({ quotation }: { quotation: Quotation }) {
  return <section className="space-y-3 text-sm" aria-label="Customer decision history">
    <h3 className="font-semibold">Customer decision history</h3>
    <p>{customerQuotationLabel(quotation)}. Acceptance is separate from payment.</p>
    {!quotation.customerEvents?.length ? <p>Sharing and acceptance: Not recorded.</p> : <ol className="space-y-3">{quotation.customerEvents.map((event) => <li key={event.id}>
      <p className="font-medium">{event.type === "PRESENTED" ? "Shared with customer" : event.type.replaceAll("_", " ")}{event.customerName ? ` · ${event.customerName}` : ""}</p>
      <p>Actual: {formatDateTime(event.happenedAt)} · Entered: {formatDateTime(event.recordedAt)} by {event.staffName || "Staff member"} ({event.staffRole})</p>
      <p>{event.method ? (ACCEPTANCE_METHODS[event.method as keyof typeof ACCEPTANCE_METHODS] ?? PRESENTATION_METHODS[event.method as keyof typeof PRESENTATION_METHODS] ?? event.method) : ""}{event.reference ? ` · ${event.reference}` : ""}{event.reason ? ` · ${event.reason}` : ""}</p>
      <p className="text-xs text-ink-muted">Reviewed version: {event.quotationVersion}</p>
      {event.type === "ACCEPTED" ? <p className="text-xs text-ink-muted">{readMinimumSnapshot(event.minimumQuantitySnapshot)?.map((group) => `Applied minimum ${group.minimum}${group.maximum == null ? "; no maximum" : `; maximum ${group.maximum}`} ${group.unitType === "BOX" ? "boxes" : "pieces"} for ${quotation.items.find((item) => item.materialId === group.materialId)?.material.name ?? group.materialId} (agreed total ${group.quantity}).`).join(" ") ?? "Acceptance predates quantity settings: minimum 1 and no maximum apply."}</p> : null}
      {event.relatedQuotationId ? <a className="underline" href={`/quotations?quotationId=${encodeURIComponent(event.relatedQuotationId)}`}>Related quotation: {event.relatedQuotationId}</a> : null}
      {event.relatedDraftId ? <p>Revision draft reference: {event.relatedDraftId}</p> : null}
    </li>)}</ol>}
    {quotation.revisionOfId ? <a className="underline" href={`/quotations?quotationId=${encodeURIComponent(quotation.revisionOfId)}`}>Original quotation: {quotation.revisionOfId}</a> : null}
    {quotation.supersededById ? <a className="underline" href={`/quotations?quotationId=${encodeURIComponent(quotation.supersededById)}`}>Accepted replacement: {quotation.supersededById}</a> : null}
  </section>;
}
