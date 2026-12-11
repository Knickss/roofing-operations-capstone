"use client";

import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EstimatorLengthInput, EstimatorNumberInput } from "./estimator-number-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import type { RoofDraft } from "./estimator-form";
import { materialLabel } from "./estimator-form";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";
import { roofSlopeLengthM } from "@/lib/estimator/roof-takeoff";

interface RoofTakeoffEditorProps {
  readonly materials: readonly EstimatorMaterial[];
  readonly roofTakeoffs: readonly RoofDraft[];
  readonly onAdd: () => void;
  readonly onChange: (roofTakeoff: RoofDraft) => void;
  readonly onRemove: (roofTakeoffId: string) => void;
}

export function RoofTakeoffEditor({
  materials,
  roofTakeoffs,
  onAdd,
  onChange,
  onRemove,
}: RoofTakeoffEditorProps) {
  const materialById = new Map(
    materials.map((material) => [material.id, material] as const),
  );

  return (
    <div className="space-y-4">
      {roofTakeoffs.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          Add a roofing product to calculate its material takeoff.
        </p>
      ) : (
        roofTakeoffs.map((roofTakeoff, index) => {
          const material = materialById.get(roofTakeoff.materialId);
          const prefix = `roof-takeoff-${roofTakeoff.id}`;
          const pitch = Number(roofTakeoff.pitchDegrees);
          const validPitch = roofTakeoff.lengthMode === "SLOPE_LENGTH" ||
            (roofTakeoff.pitchDegrees.trim() !== "" && Number.isFinite(pitch) && pitch >= 0 && pitch < 89);
          const slopeLength = roofSlopeLengthM({ ...roofTakeoff, widthM: Number(roofTakeoff.widthM),
            lengthM: Number(roofTakeoff.lengthM), pitchDegrees: pitch });
          const lengthNotice = validPitch && slopeLength > limits.roofSlopeLengthM
            ? `Actual roof slope length must not exceed ${limits.roofSlopeLengthM} m per roof entry. Horizontal run is adjusted by pitch.` : null;

          return (
            <fieldset
              key={roofTakeoff.id}
              className="rounded-xl border bg-muted/20 p-4"
            >
              <legend className="sr-only">{roofTakeoff.label}</legend>
              <div className="mb-4 flex items-center justify-between gap-3">
                <Badge variant="outline">Roof product {index + 1}</Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${roofTakeoff.label}`}
                  onClick={() => onRemove(roofTakeoff.id)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>

              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor={`${prefix}-material`}>
                    Roofing product <span aria-hidden>*</span>
                  </Label>
                  <Select
                    value={roofTakeoff.materialId}
                    onValueChange={(materialId) =>
                      onChange({
                        ...roofTakeoff,
                        materialId,
                        selectedColor: "",
                      })
                    }
                  >
                    <SelectTrigger id={`${prefix}-material`} className="h-9 w-full">
                      <SelectValue placeholder="Select eligible roofing product" />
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

                {material?.allowedColors.length ? (
                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-color`}>
                      Color <span aria-hidden>*</span>
                    </Label>
                    <Select
                      value={roofTakeoff.selectedColor}
                      onValueChange={(selectedColor) =>
                        onChange({ ...roofTakeoff, selectedColor })
                      }
                    >
                      <SelectTrigger id={`${prefix}-color`} className="h-9 w-full">
                        <SelectValue placeholder="Select required color" />
                      </SelectTrigger>
                      <SelectContent>
                        {material.allowedColors.map((color) => (
                          <SelectItem key={color} value={color}>
                            {color}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-width`}>
                    Total roof width (m) <span aria-hidden>*</span>
                  </Label>
                  <EstimatorLengthInput
                    id={`${prefix}-width`}
                    measurementLabel="total roof width"
                    max={limits.roofWidthM}
                    title={`Maximum ${limits.roofWidthM} m per roof entry.`}
                    value={roofTakeoff.widthM}
                    onValueChange={(widthM) =>
                      onChange({ ...roofTakeoff, widthM })
                    }
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-length-mode`}>
                    Roof length mode <span aria-hidden>*</span>
                  </Label>
                  <Select
                    value={roofTakeoff.lengthMode}
                    onValueChange={(lengthMode: RoofDraft["lengthMode"]) =>
                      onChange({ ...roofTakeoff, lengthMode })
                    }
                  >
                    <SelectTrigger id={`${prefix}-length-mode`} className="h-9 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="HORIZONTAL_RUN">Horizontal run</SelectItem>
                      <SelectItem value="SLOPE_LENGTH">Measured slope length</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`${prefix}-length`}>
                    {roofTakeoff.lengthMode === "HORIZONTAL_RUN"
                      ? "Horizontal run (m)"
                      : "Measured slope length (m)"}{" "}
                    <span aria-hidden>*</span>
                  </Label>
                  <EstimatorLengthInput
                    id={`${prefix}-length`}
                    measurementLabel={roofTakeoff.lengthMode === "HORIZONTAL_RUN" ? "horizontal run" : "measured slope length"}
                    max={limits.roofSlopeLengthM}
                    title={`Actual slope length: maximum ${limits.roofSlopeLengthM} m. Horizontal run is adjusted by pitch.`}
                    value={roofTakeoff.lengthM}
                    limitNotice={lengthNotice}
                    onValueChange={(lengthM) =>
                      onChange({ ...roofTakeoff, lengthM })
                    }
                    required
                  />
                </div>

                {roofTakeoff.lengthMode === "HORIZONTAL_RUN" ? (
                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-pitch`}>
                      Roof pitch (degrees) <span aria-hidden>*</span>
                    </Label>
                    <EstimatorNumberInput
                      id={`${prefix}-pitch`}
                      numberLabel="roof pitch"
                      inputMode="decimal"
                      min="0"
                      max="88.999"
                      title="Roof pitch must be at least 0° and less than 89°."
                      step="0.1"
                      value={roofTakeoff.pitchDegrees}
                      onValueChange={(value) =>
                        onChange({
                          ...roofTakeoff,
                          pitchDegrees: value,
                        })
                      }
                      required
                    />
                  </div>
                ) : (
                  <div className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                    Pitch is not reapplied to a length already measured along the
                    roof slope.
                  </div>
                )}

                {material ? (
                  <div className="flex flex-wrap items-end gap-2 md:col-span-2 xl:col-span-3">
                    <Badge variant="secondary">
                      {material.effectiveCoverage} m effective coverage
                    </Badge>
                    <Badge variant="outline">
                      ₱{material.unitPrice.toLocaleString("en-PH")} / meter
                    </Badge>
                  </div>
                ) : null}
              </div>
            </fieldset>
          );
        })
      )}

      <Button
        type="button"
        variant="outline"
        onClick={onAdd}
        disabled={materials.length === 0}
      >
        <Plus aria-hidden />
        Add roofing product
      </Button>
    </div>
  );
}
