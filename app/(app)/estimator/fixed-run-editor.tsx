"use client";

import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EstimatorNumberInput } from "./estimator-number-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import type { FixedRunDraft } from "./estimator-form";
import { materialLabel } from "./estimator-form";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";

interface FixedRunEditorProps {
  readonly materials: readonly EstimatorMaterial[];
  readonly runs: readonly FixedRunDraft[];
  readonly onAdd: () => void;
  readonly onChange: (run: FixedRunDraft) => void;
  readonly onRemove: (runId: string) => void;
}

export function FixedRunEditor({
  materials,
  runs,
  onAdd,
  onChange,
  onRemove,
}: FixedRunEditorProps) {
  const materialById = new Map(
    materials.map((material) => [material.id, material] as const),
  );

  return (
    <div className="space-y-4">
      {runs.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          Add a gutter or flashing run to enter its installed length.
        </p>
      ) : (
        <div className="space-y-4">
          {runs.map((run, index) => {
            const material = materialById.get(run.materialId);
            const colors = material?.allowedColors ?? [];
            const prefix = `fixed-run-${run.id}`;

            return (
              <fieldset
                key={run.id}
                className="rounded-xl border bg-muted/20 p-4"
              >
                <legend className="sr-only">{`Run ${index + 1}`}</legend>
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">Run {index + 1}</Badge>
                    {material?.stockLengthMm ? (
                      <span className="text-xs text-muted-foreground">
                        Stock: {(material.stockLengthMm / 1000).toFixed(3)} m
                      </span>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove run ${index + 1}`}
                    onClick={() => onRemove(run.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>

                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor={`${prefix}-material`}>
                      Gutter / flashing material <span aria-hidden>*</span>
                    </Label>
                    <Select
                      value={run.materialId}
                      onValueChange={(materialId) =>
                        onChange({
                          ...run,
                          materialId,
                          selectedColor: "",
                        })
                      }
                    >
                      <SelectTrigger
                        id={`${prefix}-material`}
                        className="h-9 w-full"
                        aria-label={`Material for run ${index + 1}`}
                      >
                        <SelectValue placeholder="Select gutter / flashing material" />
                      </SelectTrigger>
                      <SelectContent>
                        {materials.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {materialLabel(option)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-length`}>
                      Length (m) <span aria-hidden>*</span>
                    </Label>
                    <EstimatorNumberInput
                      id={`${prefix}-length`}
                      numberLabel="run length"
                      max={limits.runLengthMm / 1000}
                      title={`Maximum ${limits.runLengthMm / 1000} m per run.`}
                      increment={0.01}
                      inputMode="decimal"
                      min="0.001"
                      step="0.001"
                      value={run.lengthM}
                      required
                      onValueChange={(value) =>
                        onChange({ ...run, lengthM: value })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-quantity`}>
                      Quantity <span aria-hidden>*</span>
                    </Label>
                    <EstimatorNumberInput
                      id={`${prefix}-quantity`}
                      numberLabel="run quantity"
                      max={limits.runCopies}
                      title={`Combined estimate: at most ${limits.runCopies} copies and ${limits.cuts} cuts.`}
                      inputMode="numeric"
                      min="1"
                      step="1"
                      value={run.quantity}
                      required
                      onValueChange={(value) =>
                        onChange({ ...run, quantity: value })
                      }
                    />
                  </div>

                  {colors.length > 0 ? (
                    <div className="space-y-2 md:col-span-2 xl:col-span-2">
                      <Label htmlFor={`${prefix}-color`}>
                        Color <span aria-hidden>*</span>
                      </Label>
                      <Select
                        value={run.selectedColor}
                        onValueChange={(selectedColor) =>
                          onChange({ ...run, selectedColor })
                        }
                      >
                        <SelectTrigger
                          id={`${prefix}-color`}
                          className="h-9 w-full"
                          aria-label={`Color for run ${index + 1}`}
                        >
                          <SelectValue placeholder="Select required color" />
                        </SelectTrigger>
                        <SelectContent>
                          {colors.map((color) => (
                            <SelectItem key={color} value={color}>
                              {color}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}

                  {material ? (
                    <div className="flex flex-wrap items-end gap-2 md:col-span-2 xl:col-span-4">
                      <Badge variant="secondary">
                        ₱{material.unitPrice.toLocaleString("en-PH")} / piece
                      </Badge>
                      <Badge variant="outline">
                        {material.overlapMm ?? "—"} mm catalog overlap
                      </Badge>
                      <Badge variant="outline">
                        {material.minimumReusableOffcutMm ?? "—"} mm catalog
                        reusable threshold
                      </Badge>
                      <p className="basis-full text-xs text-muted-foreground">
                        These are catalog-configured defaults for this product.
                        Verify overlap and reuse against the selected profile
                        and manufacturer specification before quoting.
                      </p>
                    </div>
                  ) : null}
                </div>
              </fieldset>
            );
          })}
        </div>
      )}

      <Button
        type="button"
        variant="outline"
        onClick={onAdd}
        disabled={materials.length === 0}
      >
        <Plus aria-hidden />
        Add gutter / flashing run
      </Button>
    </div>
  );
}
