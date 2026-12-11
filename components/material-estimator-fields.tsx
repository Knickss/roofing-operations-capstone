"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/length-input";

type MaterialSpecifications = {
  widthMm?: number | null;
  thicknessMm?: number | null;
  stockLengthMm?: number | null;
  overlapMm?: number | null;
  minimumReusableOffcutMm?: number | null;
};

export function MaterialEstimatorFields({
  idPrefix, cuttingAvailable, optimizeCuts, onOptimizeCutsChange, defaults = {},
}: {
  idPrefix: string;
  cuttingAvailable: boolean;
  optimizeCuts: boolean;
  onOptimizeCutsChange: (enabled: boolean) => void;
  defaults?: MaterialSpecifications;
}) {
  const fieldId = (name: string) => `${idPrefix}-${name}`;
  const cuttingHelpId = fieldId("cutting-help");
  return (
    <div className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-ink">Product specifications</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={fieldId("widthMm")} className="text-xs font-semibold text-ink-body">
              Nominal width (mm)
            </Label>
            <NumberInput id={fieldId("widthMm")} name="widthMm" numberLabel="nominal width in millimeters"
              min="0.01" step="0.01" defaultValue={defaults.widthMm ?? ""}
              aria-describedby={fieldId("width-help")} className="h-9 border-control text-sm" />
            <p id={fieldId("width-help")} className="text-xs leading-5 text-ink-muted">
              Physical product width. Panel quantities use Effective coverage instead.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={fieldId("thicknessMm")} className="text-xs font-semibold text-ink-body">
              Thickness (mm)
            </Label>
            <NumberInput id={fieldId("thicknessMm")} name="thicknessMm" numberLabel="thickness in millimeters"
              min="0.01" step="0.01" defaultValue={defaults.thicknessMm ?? ""}
              aria-describedby={fieldId("thickness-help")} className="h-9 border-control text-sm" />
            <p id={fieldId("thickness-help")} className="text-xs leading-5 text-ink-muted">
              Product thickness. Changing this value does not automatically change the unit price.
            </p>
          </div>
        </div>
      </fieldset>

      <section className="space-y-3" aria-labelledby={fieldId("cutting-heading")}>
        <p id={fieldId("cutting-heading")} className="text-sm font-semibold text-ink">Cutting optimization</p>
        <p id={cuttingHelpId} className="text-xs leading-5 text-ink-muted">
          {cuttingAvailable
            ? "Pack required lengths into stock pieces. Enabling Optimize cuts requires all three cutting values below."
            : "Available for gutters / flashings sold by the piece. Select that category and the Piece unit to enable these controls."}
        </p>
        <fieldset disabled={!cuttingAvailable} className="space-y-3">
          <legend className="sr-only">Gutter / flashing cutting rules</legend>
          <div className="flex items-start gap-2 rounded-md border border-line bg-surface p-3">
            <Checkbox id={fieldId("ffdEligible")} checked={cuttingAvailable && optimizeCuts}
              disabled={!cuttingAvailable} aria-describedby={cuttingHelpId}
              onCheckedChange={(checked) => onOptimizeCutsChange(checked === true)} />
            <Label htmlFor={fieldId("ffdEligible")}
              className={`text-xs font-semibold ${cuttingAvailable ? "text-ink-label" : "text-ink-muted"}`}>
              Optimize cuts
            </Label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor={fieldId("stockLengthMm")} className={`text-xs font-semibold ${cuttingAvailable ? "text-ink-body" : "text-ink-muted"}`}>
                Standard stock length (mm)
              </Label>
              <NumberInput id={fieldId("stockLengthMm")} name="stockLengthMm" numberLabel="standard stock length in millimeters"
                min="1" step="1" required={cuttingAvailable && optimizeCuts} disabled={!cuttingAvailable}
                defaultValue={defaults.stockLengthMm ?? ""} aria-describedby={`${fieldId("stockLength-help")} ${cuttingHelpId}`}
                className="h-9 border-control text-sm" />
              <p id={fieldId("stockLength-help")} className="text-xs leading-5 text-ink-muted">Length of one uncut gutter / flashing piece.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fieldId("overlapMm")} className={`text-xs font-semibold ${cuttingAvailable ? "text-ink-body" : "text-ink-muted"}`}>
                Overlap per join (mm)
              </Label>
              <NumberInput id={fieldId("overlapMm")} name="overlapMm" numberLabel="overlap per join in millimeters"
                min="0" step="1" required={cuttingAvailable && optimizeCuts} disabled={!cuttingAvailable}
                defaultValue={defaults.overlapMm ?? ""} aria-describedby={`${fieldId("overlap-help")} ${cuttingHelpId}`}
                className="h-9 border-control text-sm" />
              <p id={fieldId("overlap-help")} className="text-xs leading-5 text-ink-muted">Length allowed for overlap when joining sections.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={fieldId("minimumReusableOffcutMm")} className={`text-xs font-semibold ${cuttingAvailable ? "text-ink-body" : "text-ink-muted"}`}>
                Minimum reusable remainder (mm)
              </Label>
              <NumberInput id={fieldId("minimumReusableOffcutMm")} name="minimumReusableOffcutMm" numberLabel="minimum reusable remainder in millimeters"
                min="1" step="1" required={cuttingAvailable && optimizeCuts} disabled={!cuttingAvailable}
                defaultValue={defaults.minimumReusableOffcutMm ?? ""} aria-describedby={`${fieldId("remainder-help")} ${cuttingHelpId}`}
                className="h-9 border-control text-sm" />
              <p id={fieldId("remainder-help")} className="text-xs leading-5 text-ink-muted">Minimum leftover length considered reusable. Shorter remnants are classified as scrap.</p>
            </div>
          </div>
        </fieldset>
      </section>
    </div>
  );
}
