"use client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QUOTATION_REASON_MAX_LENGTH } from "@/lib/quotations/reason";

export function QuotationReasonField({ id, reason, pending, onChange }: {
  id: string; reason: string; pending: boolean; onChange: (reason: string) => void;
}) {
  return <div className="space-y-2">
    <Label htmlFor={id}>Reason <span className="font-normal text-ink-muted">(optional)</span></Label>
    <Input id={id} value={reason} onChange={(event) => onChange(event.target.value)} disabled={pending}
      maxLength={QUOTATION_REASON_MAX_LENGTH} aria-describedby={`${id}-hint`} placeholder="Add a reason for this decision" />
    <p id={`${id}-hint`} className="text-xs text-ink-muted">{reason.trim().length}/{QUOTATION_REASON_MAX_LENGTH} characters. Saved with this decision.</p>
  </div>;
}
