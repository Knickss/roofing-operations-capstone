"use client";

import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EstimatorMaterial, EstimatorValidationIssue } from "@/lib/estimator/types";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import type { DeckingDraft } from "./estimator-form";
import { PanelEntryFeedback, PanelTakeoffFields, changePanelRows, panelEntryIssues } from "./panel-takeoff-fields";

export function DeckingTakeoffEditor({ materials, takeoffs, issues = [], onAdd, onChange, onRemove }: {
  readonly materials: readonly EstimatorMaterial[];
  readonly takeoffs: readonly DeckingDraft[];
  readonly issues?: readonly EstimatorValidationIssue[];
  readonly onAdd: () => void;
  readonly onChange: (panel: DeckingDraft) => void;
  readonly onRemove: (id: string) => void;
}) {
  return (
    <div className="space-y-4" data-panel-editor>
      {takeoffs.length === 0 ? <p className="py-2 text-sm text-muted-foreground">Add a decking variant to enter its width and panel length.</p> : null}
      {takeoffs.map((panel, index) => {
        const prefix = `decking-takeoff-${panel.id}`;
        const label = panel.label.trim() || `Decking takeoff ${index + 1}`;
        const entryIssues = panelEntryIssues(issues, panel, index);
        return (
          <fieldset key={panel.id} className="min-w-0 rounded-xl border bg-muted/20 p-4" aria-describedby={entryIssues.length ? `${prefix}-errors` : undefined}>
            <legend className="sr-only">{label}</legend>
            <div className="mb-4 flex items-center justify-between gap-3">
              <Badge variant="outline">{label.replace("takeoff", "product")}</Badge>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${label}`} onClick={(event) => changePanelRows(event, () => onRemove(panel.id), index)}><Trash2 aria-hidden /></Button>
            </div>
            <PanelTakeoffFields panel={panel} prefix={prefix} materials={materials} issues={entryIssues} onChange={onChange} />
            <PanelEntryFeedback prefix={prefix} issues={entryIssues} />
          </fieldset>
        );
      })}
      <Button type="button" variant="outline" data-panel-add onClick={(event) => changePanelRows(event, onAdd, takeoffs.length)} disabled={materials.length === 0 || takeoffs.length >= limits.panelTakeoffs}>
        <Plus aria-hidden />Add decking product
      </Button>
      {takeoffs.length >= limits.panelTakeoffs ? <p className="text-xs text-muted-foreground">Maximum {limits.panelTakeoffs} decking entries per estimate.</p> : null}
    </div>
  );
}
