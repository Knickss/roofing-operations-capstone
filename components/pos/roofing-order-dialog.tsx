"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LengthInput, NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/formatters";
import { roundMoney } from "@/lib/sales/money";
import { MAX_ROOF_SHEET_BATCHES, formatRoofingMeters, roofingCutsSnapshot, type RoofingCut, type RoofingLengthUnit } from "@/lib/roof-sheet-requirements";
import type { POSMaterial } from "@/lib/pos/cart";

type CutRow = { sheetCount: string; length: string; lengthUnit: RoofingLengthUnit };
const blankRow = (): CutRow => ({ sheetCount: "1", length: "", lengthUnit: "METER" });

export function RoofingOrderDialog({ product, initialCuts, initialColor, onClose, onSave }: {
  product: POSMaterial; initialCuts?: readonly RoofingCut[]; initialColor?: string | null;
  onClose: () => void; onSave: (cuts: readonly RoofingCut[], color: string | null) => void;
}) {
  const [rows, setRows] = useState<CutRow[]>(initialCuts?.map((cut) => ({ sheetCount: String(cut.sheetCount), length: String(cut.length), lengthUnit: cut.lengthUnit })) ?? [blankRow()]);
  const [color, setColor] = useState(initialColor ?? product.allowedColors?.[0] ?? "");
  const cuts = rows.map((row) => ({ sheetCount: Number(row.sheetCount), length: Number(row.length), lengthUnit: row.lengthUnit }));
  let snapshot = null;
  let error: string | null = null;
  try {
    if (rows.some((row) => !/^\d+(\.\d{1,3})?$/.test(row.length) || !/^\d+$/.test(row.sheetCount))) throw new Error("Enter whole sheet counts and positive lengths with up to three decimals.");
    snapshot = roofingCutsSnapshot(product.id, color || null, cuts);
  } catch (cause) { error = cause instanceof Error ? cause.message : "Check sheet lengths."; }
  const update = (index: number, changes: Partial<CutRow>) => setRows((previous) => previous.map((row, i) => i === index ? { ...row, ...changes } : row));

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{initialCuts ? "Edit sheets" : "Order roofing sheets"}</DialogTitle>
        <DialogDescription>{product.name}{product.profile ? ` · ${product.profile}` : ""}{product.thicknessMm ? ` · ${product.thicknessMm} mm` : ""}. Enter the customer’s final cut lengths.</DialogDescription>
      </DialogHeader>
      {product.allowedColors?.length ? <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem] gap-2"><div className="min-w-0 space-y-2">
        <Label htmlFor="roofing-color">Color</Label>
        <Select value={color} onValueChange={setColor}>
          <SelectTrigger id="roofing-color" className="h-8 w-full border-control bg-surface">
            <SelectValue placeholder="Select color" />
          </SelectTrigger>
          <SelectContent>
            {product.allowedColors.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}
          </SelectContent>
        </Select>
      </div></div> : null}
      <div className="space-y-4">
        {rows.length === 0 ? <p className="text-sm text-ink-muted">Add a length group to enter sheet counts and cut lengths.</p> : null}
        {rows.map((row, index) => <fieldset key={index}>
          <legend className="sr-only">Length group {index + 1}</legend>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Length group {index + 1}</p>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove length group ${index + 1}`} onClick={() => setRows((previous) => previous.filter((_, i) => i !== index))}>
              <Trash2 aria-hidden />
            </Button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem] gap-2">
          <div className="space-y-1"><Label htmlFor={`sheet-count-${index}`}>Sheets</Label><NumberInput id={`sheet-count-${index}`} numberLabel="sheet count" min="1" step="1" value={row.sheetCount} onValueChange={(value) => update(index, { sheetCount: value })} /></div>
          <div className="space-y-1"><Label htmlFor={`sheet-length-${index}`}>Length</Label><LengthInput id={`sheet-length-${index}`} measurementLabel={`sheet length for group ${index + 1} in ${row.lengthUnit === "METER" ? "meters" : "feet"}`} value={row.length} onValueChange={(length) => update(index, { length })} /></div>
          <div className="space-y-1">
            <Label htmlFor={`sheet-unit-${index}`}>Unit</Label>
            <Select value={row.lengthUnit} onValueChange={(value) => {
              if (value === "METER" || value === "FOOT") update(index, { lengthUnit: value });
            }}>
              <SelectTrigger id={`sheet-unit-${index}`} className="h-8 w-full border-control bg-surface">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" className="min-w-[var(--radix-select-trigger-width)]">
                <SelectItem value="METER">m</SelectItem>
                <SelectItem value="FOOT">ft</SelectItem>
              </SelectContent>
            </Select>
          </div>
          </div>
        </fieldset>)}
      </div>
      <Button type="button" variant="outline" className="justify-self-start" disabled={rows.length >= MAX_ROOF_SHEET_BATCHES} onClick={() => setRows((previous) => [...previous, blankRow()])}>Add length group</Button>
      <div aria-live="polite" className="space-y-1 bg-surface-subtle px-4 py-3 text-sm">
        {snapshot ? <><p>{snapshot.totalSheetCount} sheets · {formatRoofingMeters(snapshot.totalLinearMeters)} linear metres billed</p><p className="font-semibold">{formatCurrency(roundMoney(snapshot.totalLinearMeters * product.pricePerMeter))} <span className="font-normal text-ink-muted">at {formatCurrency(product.pricePerMeter)} / linear metre</span></p></> : <p className="text-ink-muted">{error}</p>}
        <p className="text-xs text-ink-muted">1 ft = 0.3048 m. Billing uses entered lengths without adding allowances.</p>
      </div>
      <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="brand" disabled={!snapshot || Boolean(product.allowedColors?.length && !color)} onClick={() => onSave(cuts, color || null)}>{initialCuts ? "Save sheets" : "Add to basket"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
