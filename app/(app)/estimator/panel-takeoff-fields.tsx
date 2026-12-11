"use client";

import type { MouseEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { EstimatorLengthInput } from "./estimator-number-input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EstimatorMaterial, EstimatorValidationIssue } from "@/lib/estimator/types";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { materialLabel, type DeckingDraft, type SpandrelDraft } from "./estimator-form";
import { estimatorValidationMessage } from "./estimator-actions";

type PanelDraft = SpandrelDraft | DeckingDraft;

/** Focus the new/next row, or the add action after deleting the final row. */
export function changePanelRows(event: MouseEvent<HTMLButtonElement>, change: () => void, focusIndex: number) {
  const editor = event.currentTarget.closest("[data-panel-editor]");
  change();
  if (!editor) return;
  requestAnimationFrame(() => {
    const product = editor.querySelectorAll<HTMLButtonElement>("[data-panel-material]")[focusIndex];
    (product ?? editor.querySelector<HTMLButtonElement>("[data-panel-add]"))?.focus();
  });
}

/** Index paths identify individual rows; catalog errors can identify a material instead. */
export function panelEntryIssues(
  issues: readonly EstimatorValidationIssue[],
  panel: PanelDraft,
  index: number,
): readonly EstimatorValidationIssue[] {
  const section = panel.kind === "SPANDREL" ? "spandrelTakeoffs" : "deckingTakeoffs";
  const prefix = `${section}[${index}]`;
  return issues.filter((issue) => {
    const field = issue.field?.replace(/^payload\./, "") ?? "";
    if (field === prefix || field.startsWith(`${prefix}.`)) return true;
    if (/^(spandrelTakeoffs|deckingTakeoffs)\[/.test(field)) return false;
    const sameMaterial = issue.materialId === panel.materialId ||
      (panel.kind === "SPANDREL" && issue.materialId === panel.moulding?.materialId);
    return (field === section || field.startsWith(`${section}.`))
      ? !issue.materialId || sameMaterial
      : Boolean(issue.materialId && sameMaterial);
  });
}

export function PanelEntryFeedback({ prefix, issues }: {
  readonly prefix: string;
  readonly issues: readonly EstimatorValidationIssue[];
}) {
  return issues.length ? (
    <ul id={`${prefix}-errors`} className="mt-4 space-y-1 text-sm text-destructive" role="alert">
      {[...new Set(issues.map((issue) => estimatorValidationMessage(issue.message)))].map((message) => <li key={message}>{message}</li>)}
    </ul>
  ) : null;
}

export function panelFieldFeedback(prefix: string, issues: readonly EstimatorValidationIssue[], field: string) {
  const invalid = issues.some((issue) => issue.field?.endsWith(`.${field}`));
  return { "aria-invalid": invalid, "aria-describedby": invalid ? `${prefix}-errors` : undefined };
}

export function PanelSelectField({ id, label, value, placeholder, options, onChange, required = false, feedback }: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
  readonly feedback?: ReturnType<typeof panelFieldFeedback>;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label} {required ? <span aria-hidden>*</span> : null}</Label>
      <Select value={value} onValueChange={onChange} required={required}>
        <SelectTrigger id={id} className="h-9 w-full" data-panel-material={id.endsWith("-material") || undefined} {...feedback}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

export function PanelTakeoffFields<T extends PanelDraft>({ panel, prefix, materials, issues, onChange }: {
  readonly panel: T;
  readonly prefix: string;
  readonly materials: readonly EstimatorMaterial[];
  readonly issues: readonly EstimatorValidationIssue[];
  readonly onChange: (panel: T) => void;
}) {
  const material = materials.find((candidate) => candidate.id === panel.materialId);
  const isSpandrel = panel.kind === "SPANDREL";
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="min-w-0">
          <PanelSelectField
            id={`${prefix}-material`}
            label={isSpandrel ? "Spandrel product" : "Decking product"}
            value={panel.materialId}
            placeholder="Select eligible panel product"
            options={materials.map((option) => ({ value: option.id, label: materialLabel(option) }))}
            onChange={(materialId) => onChange({ ...panel, materialId, selectedColor: "" })}
            feedback={panelFieldFeedback(prefix, issues.filter((issue) => !issue.field?.includes(".moulding.")), "materialId")}
            required
          />
        </div>
        {material?.allowedColors.length ? (
          <PanelSelectField
            id={`${prefix}-color`} label="Color" value={panel.selectedColor}
            placeholder="Select required color"
            options={material.allowedColors.map((color) => ({ value: color, label: color }))}
            onChange={(selectedColor) => onChange({ ...panel, selectedColor })}
            feedback={panelFieldFeedback(prefix, issues.filter((issue) => !issue.field?.includes(".moulding.")), "selectedColor")}
            required
          />
        ) : null}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${prefix}-width`}>
            {isSpandrel ? "Combined width to cover (m)" : "Total deck width (m)"} <span aria-hidden>*</span>
          </Label>
          <EstimatorLengthInput
            id={`${prefix}-width`} measurementLabel={isSpandrel ? "combined width to cover" : "total deck width"}
            max={limits.panelWidthM} value={panel.widthM} required
            title={`Maximum ${limits.panelWidthM} m per ${isSpandrel ? "spandrel" : "decking"} entry. Use at most three decimal places.`}
            decimalPlaces={3}
            onValueChange={(widthM) => onChange({ ...panel, widthM })}
            {...panelFieldFeedback(prefix, issues, "widthM")}
            aria-describedby={[isSpandrel ? `${prefix}-width-help` : null, panelFieldFeedback(prefix, issues, "widthM")["aria-describedby"]].filter(Boolean).join(" ") || undefined}
          />
          {isSpandrel ? <p id={`${prefix}-width-help`} className="text-xs text-muted-foreground">
            Enter the combined width for panels of the same length.
          </p> : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${prefix}-length`}>Panel length (m) <span aria-hidden>*</span></Label>
          <EstimatorLengthInput
            id={`${prefix}-length`} measurementLabel="panel length" max={limits.panelLengthM}
            value={panel.panelLengthM} required
            title={`Maximum ${limits.panelLengthM} m per ${isSpandrel ? "spandrel" : "decking"} panel. Use at most three decimal places.`}
            decimalPlaces={3}
            onValueChange={(panelLengthM) => onChange({ ...panel, panelLengthM })}
            {...panelFieldFeedback(prefix, issues, "panelLengthM")}
            aria-describedby={`${prefix}-length-help${panelFieldFeedback(prefix, issues, "panelLengthM")["aria-invalid"] ? ` ${prefix}-errors` : ""}`}
          />
          <p id={`${prefix}-length-help`} className="text-xs text-muted-foreground">
            Required length of each panel.
          </p>
        </div>
      </div>
      {material ? (
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{material.effectiveCoverage} m effective coverage</Badge>
          <Badge variant="outline">₱{material.unitPrice.toLocaleString("en-PH")} / linear meter</Badge>
        </div>
      ) : null}
    </div>
  );
}
