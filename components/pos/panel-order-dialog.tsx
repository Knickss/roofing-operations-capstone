"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LengthInput, NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DIRECT_PANEL_LIMITS, type PanelCut } from "@/lib/direct-panel-requirements";
import { assertPanelCount, panelMetersToMm } from "@/lib/estimator/panel-precision";
import { formatCurrency, formatEstimatorDecimal } from "@/lib/formatters";
import { upsertPanelCartLine, type CartItem, type POSMaterial } from "@/lib/pos/cart";
import { normalizeRoofColor } from "@/lib/roof-sheet-requirements";
import { roundMoney } from "@/lib/sales/money";
import type { PanelRequirementSnapshot } from "@/lib/panel-requirements";

type PanelRow = { id: number; panelCount: string; panelLengthM: string };
const blankRow = (id: number): PanelRow => ({ id, panelCount: "1", panelLengthM: "" });

export function PanelOrderDialog({ product, initialCuts, initialColor, cart = [], lineKey, disabled = false, onClose, onSave }: {
  product: POSMaterial;
  initialCuts?: readonly PanelCut[];
  initialColor?: string | null;
  cart?: readonly CartItem[];
  lineKey?: string;
  disabled?: boolean;
  onClose: () => void;
  onSave: (cuts: readonly PanelCut[], color: string | null) => string | null;
}) {
  const [rows, setRows] = useState<PanelRow[]>(() => initialCuts?.map((cut, id) => ({ id,
    panelCount: String(cut.panelCount), panelLengthM: String(cut.panelLengthM) })) ?? [blankRow(0)]);
  const nextRowId = useRef(initialCuts?.length ?? 1);
  const colors = (product.allowedColors ?? []).map((value) => value.trim().replace(/\s+/g, " ")).filter(Boolean);
  const [color, setColor] = useState(() => colors.find((value) => normalizeRoofColor(value) === normalizeRoofColor(initialColor)) ?? initialColor ?? colors[0] ?? "");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const nextFocusId = useRef<string | null>(null);
  const returnFocus = useRef(typeof document === "undefined" ? null : document.activeElement as HTMLElement | null);
  useEffect(() => {
    if (nextFocusId.current && !disabled) {
      formRef.current?.querySelector<HTMLElement>(`#${nextFocusId.current}`)?.focus();
      nextFocusId.current = null;
    }
  }, [rows, disabled]);
  const fieldErrors: Record<string, string> = {};
  const cuts = rows.map((row) => {
    const panelCount = Number(row.panelCount);
    const panelLengthM = Number(row.panelLengthM);
    try {
      if (!/^\d+$/.test(row.panelCount)) throw new Error();
      assertPanelCount(panelCount, DIRECT_PANEL_LIMITS.panelsPerGroup);
    } catch {
      fieldErrors[`panel-count-${row.id}`] = `Enter a whole panel count from 1 to ${DIRECT_PANEL_LIMITS.panelsPerGroup.toLocaleString()}.`;
    }
    try {
      if (!/^\d+(\.\d{1,3})?$/.test(row.panelLengthM)) throw new Error();
      panelMetersToMm(panelLengthM, "panelLengthM", DIRECT_PANEL_LIMITS.panelLengthM);
    } catch {
      fieldErrors[`panel-length-${row.id}`] = `Enter a length from 0.001 to ${DIRECT_PANEL_LIMITS.panelLengthM} m, with up to three decimal places.`;
    }
    return { panelCount, panelLengthM };
  });
  if ((colors.length > 0 && !colors.includes(color)) || (colors.length === 0 && color)) {
    fieldErrors["panel-color"] = "Select a catalog-listed color for this product.";
  }
  let snapshot: PanelRequirementSnapshot | null = null;
  let orderError: string | null = null;
  if (Object.keys(fieldErrors).length === 0) {
    try {
      // Use the same final merged line as the basket, including color collisions.
      const updated = upsertPanelCartLine(cart, product, cuts, color || null, lineKey);
      snapshot = updated[updated.length - 1].panelRequirementSnapshot ?? null;
    } catch (cause) {
      orderError = cause instanceof Error ? cause.message : "Check the panel order.";
    }
  }
  const update = (id: number, changes: Partial<PanelRow>) => {
    if (disabled) return;
    setSaveError(null);
    setRows((previous) => previous.map((row) => row.id === id ? { ...row, ...changes } : row));
  };
  const fieldError = (id: string) => submitted || touched[id] ? fieldErrors[id] : undefined;
  const touch = (id: string) => setTouched((previous) => ({ ...previous, [id]: true }));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setSubmitted(true);
    setSaveError(null);
    const firstInvalid = Object.keys(fieldErrors)[0];
    if (firstInvalid) {
      formRef.current?.querySelector<HTMLElement>(`#${firstInvalid}`)?.focus();
      return;
    }
    if (!snapshot) { summaryRef.current?.focus(); return; }
    const error = onSave(cuts, color || null);
    if (error) { setSaveError(error); summaryRef.current?.focus(); }
  }
  const includedPanels = snapshot ? snapshot.totalPanelCount - cuts.reduce((sum, cut) => sum + cut.panelCount, 0) : 0;

  return <Dialog open onOpenChange={(open) => { if (!open && !disabled) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={!disabled}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        formRef.current?.querySelector<HTMLInputElement>("input")?.focus();
      }}
      onCloseAutoFocus={(event) => {
        // A color merge can remove the edit button that launched this dialog.
        const target = returnFocus.current?.isConnected ? returnFocus.current
          : document.querySelector<HTMLElement>('[aria-label="Basket items"]');
        if (target) { event.preventDefault(); target.focus(); }
      }}
      onEscapeKeyDown={(event) => { if (disabled) event.preventDefault(); }}
      onInteractOutside={(event) => { if (disabled) event.preventDefault(); }}>
      <DialogHeader className="pr-7">
        <DialogTitle>{initialCuts ? "Edit panels" : product.category === "SPANDREL" ? "Order spandrel panels" : "Order decking panels"}</DialogTitle>
        <DialogDescription className="break-words">
          {product.name}{product.profile ? ` · ${product.profile}` : ""}{product.thicknessMm ? ` · ${product.thicknessMm} mm` : ""}. Enter the customer’s final panel counts and lengths.
        </DialogDescription>
      </DialogHeader>
      <form ref={formRef} onSubmit={submit} noValidate className="min-w-0 space-y-4">
        <fieldset disabled={disabled} className="min-w-0 space-y-4">
          <legend className="sr-only">Panel order</legend>
          {colors.length > 0 ? <div className="space-y-1 sm:max-w-xs">
            <Label htmlFor="panel-color">Color</Label>
            <Select value={color} onValueChange={(value) => { if (!disabled) { setColor(value); setSaveError(null); } }} disabled={disabled}>
              <SelectTrigger id="panel-color" className="h-10 w-full border-control bg-surface" aria-invalid={Boolean(fieldError("panel-color"))} aria-describedby={fieldError("panel-color") ? "panel-color-error" : undefined}>
                <SelectValue placeholder="Select color">{colors.includes(color) ? color : undefined}</SelectValue>
              </SelectTrigger>
              <SelectContent>{colors.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
            </Select>
            {fieldError("panel-color") ? <p id="panel-color-error" className="text-xs text-danger">{fieldErrors["panel-color"]}</p> : null}
          </div> : null}
          <p id="panel-length-help" className="text-xs text-ink-muted">Lengths use meters, with up to three decimal places. Add a group for each different length.</p>
          {rows.length === 0 ? <p className="text-sm text-ink-muted">Add a length group to enter panel counts and lengths.</p> : null}
          {rows.map((row, index) => {
            const countId = `panel-count-${row.id}`;
            const lengthId = `panel-length-${row.id}`;
            return <fieldset key={row.id} className="min-w-0">
              <legend className="sr-only">Length group {index + 1}</legend>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-sm font-medium">Length group {index + 1}</p>
                <Button type="button" size="icon-sm" variant="ghost" disabled={disabled} aria-label={`Remove length group ${index + 1}`} onClick={() => {
                  if (disabled) return;
                  setSaveError(null);
                  const remaining = rows.filter((entry) => entry.id !== row.id);
                  const next = remaining[Math.min(index, remaining.length - 1)];
                  nextFocusId.current = next ? `panel-count-${next.id}` : "panel-add-group";
                  setRows(remaining);
                }}><Trash2 aria-hidden /></Button>
              </div>
              <div className="grid grid-cols-2 items-start gap-3">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor={countId}>Panels</Label>
                  <NumberInput id={countId} aria-label={`Panels for length group ${index + 1}`} numberLabel={`panel count for group ${index + 1}`} min="1" max={DIRECT_PANEL_LIMITS.panelsPerGroup} step="1" value={row.panelCount}
                    className="h-10 border-control bg-surface" disabled={disabled} onValueChange={(panelCount) => update(row.id, { panelCount })} onBlur={() => touch(countId)}
                    aria-invalid={Boolean(fieldError(countId))} aria-describedby={fieldError(countId) ? `${countId}-error` : undefined} />
                  {fieldError(countId) ? <p id={`${countId}-error`} className="text-xs text-danger">{fieldErrors[countId]}</p> : null}
                </div>
                <div className="min-w-0 space-y-1">
                  <Label htmlFor={lengthId}>Panel length (m)</Label>
                  <LengthInput id={lengthId} aria-label={`Panel length (m) for length group ${index + 1}`} measurementLabel={`panel length for group ${index + 1} in meters`} max={DIRECT_PANEL_LIMITS.panelLengthM} value={row.panelLengthM}
                    className="h-10 border-control bg-surface" disabled={disabled} onValueChange={(panelLengthM) => update(row.id, { panelLengthM })} onBlur={() => touch(lengthId)}
                    aria-invalid={Boolean(fieldError(lengthId))} aria-describedby={fieldError(lengthId) ? `${lengthId}-error` : "panel-length-help"} />
                  {fieldError(lengthId) ? <p id={`${lengthId}-error`} className="text-xs text-danger">{fieldErrors[lengthId]}</p> : null}
                </div>
              </div>
            </fieldset>;
          })}
          <Button id="panel-add-group" type="button" variant="outline" disabled={disabled || rows.length >= DIRECT_PANEL_LIMITS.groupsPerLine} onClick={() => {
            if (disabled || rows.length >= DIRECT_PANEL_LIMITS.groupsPerLine) return;
            setSaveError(null);
            const row = blankRow(nextRowId.current++);
            nextFocusId.current = `panel-count-${row.id}`;
            setRows((previous) => [...previous, row]);
          }}>Add length group</Button>
        </fieldset>
        <div ref={summaryRef} tabIndex={-1} aria-live="polite" className="space-y-1 bg-surface-subtle px-4 py-3 text-sm focus-visible:ring-2 focus-visible:ring-ring">
          {snapshot ? <>
            {includedPanels > 0 ? <p className="text-xs text-ink-muted">Final product/color line, including {includedPanels.toLocaleString()} panel{includedPanels === 1 ? "" : "s"} already in the basket.</p> : null}
            <p>{snapshot.totalPanelCount.toLocaleString()} panels · {formatEstimatorDecimal(snapshot.totalLinearMeters)} linear meters billed</p>
            <p className="font-semibold">{formatCurrency(roundMoney(snapshot.totalLinearMeters * product.pricePerMeter))} <span className="font-normal text-ink-muted">at {formatCurrency(product.pricePerMeter)} / linear meter</span></p>
          </> : <p role={submitted && orderError ? "alert" : undefined} className={submitted && orderError ? "text-danger" : "text-ink-muted"}>{orderError ?? "Enter valid panel counts and lengths to preview the order."}</p>}
          {saveError ? <p role="alert" className="text-danger">{saveError}</p> : null}
          {disabled ? <p role="status">Payment recovery is pending. Panel changes are locked.</p> : null}
          <p className="text-xs text-ink-muted">Mouldings are added separately from the catalog with their piece quantities.</p>
        </div>
        <DialogFooter><Button type="button" variant="outline" disabled={disabled} onClick={() => { if (!disabled) onClose(); }}>Cancel</Button><Button type="submit" variant="brand" disabled={disabled}>{initialCuts ? "Save panels" : "Add to basket"}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
