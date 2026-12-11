"use client";

import { NumberInput } from "@/components/length-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DECKING_PROFILES,
  SPANDREL_MOULDING_PROFILE,
  requiresPanelCoverage,
  supportsMouldingConfiguration,
} from "@/lib/catalog/constants";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";

export function MaterialProfileField({
  id, category, unitType, profile, unitLocked = false, onChange,
}: {
  id: string;
  category: string;
  unitType: string;
  profile: string;
  unitLocked?: boolean;
  onChange: (profile: string) => void;
}) {
  if (category !== "SPANDREL" && category !== "STEEL_DECKING") return null;
  const unitHelp = unitLocked
    ? " The unit is locked because this product has stock or quotation/sale records. Create a separate product for a different unit."
    : " Change the Unit field to configure a different spandrel product type.";
  if (category === "SPANDREL" && unitType !== "PIECE") {
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id} className="text-xs font-semibold text-ink-body">Spandrel product</Label>
        <Input id={id} value={unitType === "METER" ? "Spandrel panel" : "Other spandrel accessory"}
          readOnly aria-describedby={`${id}-help`} className="h-9 border-control bg-muted/30 text-sm" />
        <p id={`${id}-help`} className="text-xs leading-5 text-ink-muted">
          {unitType === "METER"
            ? "Linear-meter spandrel products with valid Effective coverage are available for panel estimation. Mouldings require the Piece unit."
            : "Box-priced spandrel accessories are entered manually; automatic panel and moulding estimation is unavailable."}
          {unitHelp}
        </p>
      </div>
    );
  }
  const options = category === "SPANDREL"
    ? [
        { value: SPANDREL_MOULDING_PROFILE, label: "Spandrel moulding", unit: "PIECE" },
      ]
    : DECKING_PROFILES.map((value) => ({ value, label: value === "WEBDECK" ? "Webdeck" : "Flatdeck", unit: "METER" }));
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold text-ink-body">
        {category === "SPANDREL" ? "Spandrel product" : "Decking profile"}
      </Label>
      <Select value={profile || "UNSPECIFIED"} onValueChange={(value) => onChange(value === "UNSPECIFIED" ? "" : value)}>
        <SelectTrigger id={id} className="h-9 border-control bg-surface text-sm" aria-describedby={`${id}-help`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="UNSPECIFIED">{category === "SPANDREL" ? "Other spandrel accessory" : "Unspecified profile"}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={unitLocked && option.unit !== unitType}>
              {option.label}
            </SelectItem>
          ))}
          {profile && !options.some((option) => option.value === profile) ? (
            <SelectItem value={profile}>Existing profile: {profile}</SelectItem>
          ) : null}
        </SelectContent>
      </Select>
      <p id={`${id}-help`} className="text-xs leading-5 text-ink-muted">
        {category === "SPANDREL"
          ? `Only Spandrel moulding enables automatic perimeter estimation. Other accessories are entered manually. Panels require Linear meter.${unitHelp}`
          : "Profile identifies the product. Enter its installed coverage separately."}
      </p>
    </div>
  );
}

export function MaterialCoverageField({
  id, category, unitType, profile, defaultValue = "", legacyMissing = false,
}: {
  id: string;
  category: string;
  unitType: string;
  profile: string;
  defaultValue?: number | string;
  legacyMissing?: boolean;
}) {
  const usesPanelPrecision = unitType === "METER" && (category === "SPANDREL" || category === "STEEL_DECKING");
  if (category === "SPANDREL" && profile === SPANDREL_MOULDING_PROFILE) {
    return (
      <p className="self-end text-xs leading-5 text-ink-muted">
        Mouldings are sold per piece. Perimeter estimation uses the configured usable moulding length,
        including the lapping allowance. Cutting optimization is off.
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold text-ink-body">Effective coverage (m)</Label>
      <NumberInput
        id={id}
        name="effectiveCoverage"
        numberLabel="effective coverage"
        min="0"
        max={usesPanelPrecision ? limits.panelCoverageM : undefined}
        increment={0.01}
        step={usesPanelPrecision ? "0.001" : "any"}
        required={requiresPanelCoverage(category, unitType)}
        defaultValue={defaultValue}
        aria-describedby={`${id}-help`}
        className="h-9 border-control text-sm"
      />
      <p id={`${id}-help`} className="text-xs leading-5 text-ink-muted">
        {requiresPanelCoverage(category, unitType)
          ? "Installed width covered by one panel, used to calculate panel count. Separate from Nominal width (mm)."
          : "Not used for automatic estimation with this category and unit. Leave blank unless retaining existing catalog coverage."}
        {usesPanelPrecision ? ` Estimator maximum: ${limits.panelCoverageM} m, with at most three decimal places.` : null}
        {legacyMissing && requiresPanelCoverage(category, unitType)
          ? " This panel has no coverage. Confirm it before saving changes."
          : null}
      </p>
    </div>
  );
}

export function MaterialMouldingLengthField({ id, category, unitType, profile, defaultValue = "" }: {
  id: string;
  category: string;
  unitType: string;
  profile: string;
  defaultValue?: number | string;
}) {
  const enabled = supportsMouldingConfiguration(category, unitType, profile);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={`text-xs font-semibold ${enabled ? "text-ink-body" : "text-ink-muted"}`}>
        Usable moulding length (m)
      </Label>
      <NumberInput id={id} name="mouldingUsableLengthM" numberLabel="usable moulding length"
        min="0.001" max={limits.panelLengthM} step="0.001" increment={0.01}
        disabled={!enabled} required={enabled} defaultValue={defaultValue} placeholder="e.g. 2.25"
        aria-describedby={`${id}-help`} className="h-9 border-control text-sm disabled:bg-muted/30" />
      <p id={`${id}-help`} className="text-xs leading-5 text-ink-muted">
        {enabled
          ? `Length covered by one piece after allowing for lapping. For the current business mouldings, enter 2.25 m. Maximum ${limits.panelLengthM} m, with at most three decimal places.`
          : "Available for spandrel mouldings sold by the piece."}
      </p>
    </div>
  );
}
