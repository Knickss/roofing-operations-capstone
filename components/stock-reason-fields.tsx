"use client";

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STOCK_REASONS, stockReasonOptions } from "@/lib/catalog/stock-adjustment";

export function StockReasonFields({ id, delta, reasonCode, onReasonChange, otherReason, onOtherReasonChange }: {
  id: string; delta: number; reasonCode: string; onReasonChange: (value: string) => void;
  otherReason: string; onOtherReasonChange: (value: string) => void;
}) {
  const options = stockReasonOptions(delta);
  const selected = options.find((code) => code === reasonCode) ?? "";
  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-reason`}>Stock change reason</Label>
      <Select value={selected} onValueChange={onReasonChange} required>
        <SelectTrigger id={`${id}-reason`} className="border-control bg-surface text-sm">
          <SelectValue placeholder="Select a reason" />
        </SelectTrigger>
        <SelectContent>
          {options.map((code) => <SelectItem key={code} value={code}>{STOCK_REASONS[code].label}</SelectItem>)}
        </SelectContent>
      </Select>
      {selected === "OTHER" && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-comment`}>Other reason</Label>
          <Input id={`${id}-comment`} value={otherReason} onChange={(event) => onOtherReasonChange(event.target.value)}
            required maxLength={500} placeholder="Explain the stock change" className="border-control text-sm" />
          <p className="text-xs text-ink-muted">1–500 characters.</p>
        </div>
      )}
    </div>
  );
}
