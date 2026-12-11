"use client";

import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EstimatorMaterial, EstimatorValidationIssue } from "@/lib/estimator/types";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { materialLabel, type SpandrelDraft } from "./estimator-form";
import { PanelEntryFeedback, PanelSelectField, PanelTakeoffFields, changePanelRows, panelEntryIssues, panelFieldFeedback } from "./panel-takeoff-fields";

// Catalog IDs are UUIDs; this value represents omission, never a material ID.
const NO_MOULDING = "none";

export function SpandrelTakeoffEditor({ materials, mouldingMaterials, takeoffs, issues = [], onAdd, onChange, onRemove }: {
  readonly materials: readonly EstimatorMaterial[];
  readonly mouldingMaterials: readonly EstimatorMaterial[];
  readonly takeoffs: readonly SpandrelDraft[];
  readonly issues?: readonly EstimatorValidationIssue[];
  readonly onAdd: () => void;
  readonly onChange: (panel: SpandrelDraft) => void;
  readonly onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-4" data-panel-editor>
      {takeoffs.length === 0 ? <p className="py-2 text-sm text-muted-foreground">Add a spandrel product to enter its width and panel length.</p> : null}
      {takeoffs.map((panel, index) => {
        const prefix = `spandrel-takeoff-${panel.id}`;
        const label = panel.label.trim() || `Spandrel takeoff ${index + 1}`;
        const entryIssues = panelEntryIssues(issues, panel, index);
        const moulding = mouldingMaterials.find((material) => material.id === panel.moulding?.materialId);
        return (
          <fieldset key={panel.id} className="min-w-0 rounded-xl border bg-muted/20 p-4" aria-describedby={entryIssues.length ? `${prefix}-errors` : undefined}>
            <legend className="sr-only">{label}</legend>
            <div className="mb-4 flex items-center justify-between gap-3">
              <Badge variant="outline">{label.replace("takeoff", "product")}</Badge>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={(event) => changePanelRows(event, () => onRemove(panel.id), index)}><Trash2 aria-hidden /></Button>
            </div>
            <PanelTakeoffFields panel={panel} prefix={prefix} materials={materials} issues={entryIssues} onChange={onChange} />
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="min-w-0">
                <PanelSelectField
                  id={`${prefix}-moulding`} label="Moulding product" value={panel.moulding?.materialId ?? NO_MOULDING}
                  placeholder="Select moulding or no moulding"
                  options={[{ value: NO_MOULDING, label: "No moulding" }, ...mouldingMaterials.map((material) => ({ value: material.id, label: materialLabel(material) }))]}
                  onChange={(materialId) => {
                    const { moulding: previousMoulding, ...withoutMoulding } = panel;
                    void previousMoulding;
                    onChange(materialId === NO_MOULDING ? withoutMoulding : { ...panel, moulding: { materialId, selectedColor: "" } });
                  }}
                  feedback={panelFieldFeedback(prefix, entryIssues, "moulding.materialId")}
                />
              </div>
              {moulding?.allowedColors.length && panel.moulding ? (
                <PanelSelectField
                  id={`${prefix}-moulding-color`} label="Moulding color" value={panel.moulding.selectedColor}
                  placeholder="Select required moulding color" required
                  options={moulding.allowedColors.map((color) => ({ value: color, label: color }))}
                  onChange={(selectedColor) => onChange({ ...panel, moulding: { materialId: moulding.id, selectedColor } })}
                  feedback={panelFieldFeedback(prefix, entryIssues, "moulding.selectedColor")}
                />
              ) : null}
              {moulding ? (
                <div className="flex flex-wrap gap-2 md:col-span-2">
                  <Badge variant="secondary">{moulding.mouldingUsableLengthMm == null
                    ? "Usable moulding length not configured"
                    : `${moulding.mouldingUsableLengthMm / 1000} m usable moulding length`}</Badge>
                  <Badge variant="outline">₱{moulding.unitPrice.toLocaleString("en-PH")} / piece</Badge>
                </div>
              ) : null}
            </div>
            <PanelEntryFeedback prefix={prefix} issues={entryIssues} />
          </fieldset>
        );
      })}
      <Button type="button" variant="outline" data-panel-add onClick={(event) => changePanelRows(event, onAdd, takeoffs.length)} disabled={materials.length === 0 || takeoffs.length >= limits.panelTakeoffs}>
        <Plus aria-hidden />Add spandrel product
      </Button>
      {takeoffs.length >= limits.panelTakeoffs ? <p className="text-xs text-muted-foreground">Maximum {limits.panelTakeoffs} spandrel entries per estimate.</p> : null}
    </div>
  );
}
