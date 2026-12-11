"use client";

import { useState } from "react";
import { useBusinessRules } from "@/components/business-rules-provider";
import { MaterialCoverageField, MaterialProfileField, MaterialMouldingLengthField } from "@/components/material-panel-fields";
import { MaterialMinimumField } from "@/components/material-minimum-field";
import { MaterialEstimatorFields } from "@/components/material-estimator-fields";
import { parseMaterialCoverage, parseMouldingUsableLength, parseSaleQuantityLimits } from "@/lib/catalog/material-input";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Plus } from "lucide-react";
import {
  CATALOG_CATEGORIES,
  CATALOG_CATEGORY_LABELS,
  CATALOG_UNIT_LABELS,
  CATALOG_UNIT_TYPES,
  FULFILLMENT_MODE_LABELS,
  FULFILLMENT_MODES,
  defaultCanSellDirectly,
  SPANDREL_PANEL_PROFILE,
  SPANDREL_MOULDING_PROFILE,
  supportsFfdConfiguration,
  supportsMouldingConfiguration,
  supportsDirectPanelCuts,
  formatStockUnitLabel,
} from "@/lib/catalog/constants";

export function AddMaterialDialog({
  onMaterialAdded,
}: {
  onMaterialAdded: () => void;
}) {
  const rules = useBusinessRules();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("product");
  const [category, setCategory] = useState("ROOFING");
  const [unitType, setUnitType] = useState("METER");
  const [profile, setProfile] = useState("");
  const [fulfillmentMode, setFulfillmentMode] = useState("STOCKED");
  const [ffdEligible, setFfdEligible] = useState(false);
  const [directOverride, setDirectOverride] = useState<boolean | null>(null);
  const canSellDirectly = directOverride ?? defaultCanSellDirectly(category, unitType);
  const cuttingAvailable = supportsFfdConfiguration(category, unitType);
  const optimizeCuts = cuttingAvailable && ffdEligible;

  function changeCategory(next: string) {
    setCategory(next);
    setProfile(next === "SPANDREL" && unitType === "METER" ? SPANDREL_PANEL_PROFILE : "");
    if (next === "STEEL_DECKING") setUnitType("METER");
    if (!supportsFfdConfiguration(next, unitType)) setFfdEligible(false);
  }

  function changeUnit(next: string) {
    setUnitType(next);
    if (category === "SPANDREL") setProfile(next === "METER" ? SPANDREL_PANEL_PROFILE : "");
    if (!supportsFfdConfiguration(category, next)) setFfdEligible(false);
  }

  function changeProfile(next: string) {
    setProfile(next);
    if (next === SPANDREL_PANEL_PROFILE) setUnitType("METER");
    if (next === SPANDREL_MOULDING_PROFILE) setUnitType("PIECE");
    setFfdEligible(false);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rules) { toast.error("Business defaults are unavailable. Refresh the page before adding a product."); return; }

    const formData = new FormData(e.currentTarget);
    const formFields = Object.fromEntries(formData);
    const coverage = parseMaterialCoverage(formFields.effectiveCoverage, category, unitType);
    if (!coverage.ok) {
      setActiveTab("product");
      toast.error(coverage.error);
      return;
    }
    const mouldingLength = supportsMouldingConfiguration(category, unitType, profile)
      ? parseMouldingUsableLength(formFields.mouldingUsableLengthM) : undefined;
    if (mouldingLength && !mouldingLength.ok) {
      setActiveTab("product");
      toast.error(mouldingLength.error);
      return;
    }
    if (optimizeCuts) {
      const stockLength = String(formFields.stockLengthMm || "").trim();
      const overlap = String(formFields.overlapMm || "").trim();
      const remainder = String(
        formFields.minimumReusableOffcutMm || "",
      ).trim();
      if (!stockLength || overlap === "" || !remainder) {
        setActiveTab("estimator");
        toast.error(
          "Enter standard length, overlap, and minimum reusable remainder to optimize cuts.",
        );
        return;
      }
    }

    setLoading(true);
    const optionalNumber = (name: string) => {
      const raw = String(formFields[name] || "").trim();
      return raw ? Number(raw) : null;
    };

    const limits = parseSaleQuantityLimits(formFields, unitType);
    if (!limits.ok) { toast.error(limits.error); setLoading(false); return; }
    const payload = {
      ...formFields,
      pricePerMeter: parseFloat(String(formFields.pricePerMeter)),
      effectiveCoverage: coverage.value,
      ...(mouldingLength?.ok ? { mouldingUsableLengthMm: mouldingLength.value } : {}),
      stockQuantity: parseFloat(String(formFields.stockQuantity || "0")),
      reorderLevel: parseFloat(String(formFields.reorderLevel || rules.defaultLowStockLevel)),
      sku: formFields.sku ? String(formFields.sku).trim() : null,
      category,
      profile: profile || null,
      unitType,
      minimumSaleQuantity: limits.minimum,
      maximumSaleQuantity: limits.maximum,
      fulfillmentMode,
      allowedColors: String(formFields.allowedColors || ""),
      widthMm: optionalNumber("widthMm"),
      thicknessMm: optionalNumber("thicknessMm"),
      ...(cuttingAvailable ? {
        stockLengthMm: optionalNumber("stockLengthMm"),
        overlapMm: optionalNumber("overlapMm"),
        minimumReusableOffcutMm: optionalNumber("minimumReusableOffcutMm"),
      } : {}),
      ffdEligible: optimizeCuts,
      canSellDirectly,
    };

    try {
      const res = await fetch("/api/materials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        toast.success("Material added");
        setOpen(false);
        onMaterialAdded();
      } else {
        const errData = await res.json();
        toast.error(errData.error || "Database declined adding material profile.");
      }
    } catch {
      toast.error("Network communication interface fault.");
    } finally {
      setLoading(false);
    }
  }

  function handleInvalid(event: React.FormEvent<HTMLFormElement>) {
    const field = event.target;
    if (!(field instanceof HTMLElement)) {
      return;
    }
    const tab = field
      .closest("[data-material-tab]")
      ?.getAttribute("data-material-tab");
    if (tab === "product" || tab === "estimator") {
      setActiveTab(tab);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setActiveTab("product");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
        >
          <Plus className="size-4" /> Add material
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-6 pt-6 pr-12 pb-4">
          <DialogTitle className="text-xl font-semibold tracking-tight">
            Add material
          </DialogTitle>
          <DialogDescription>
            Add catalog details, stock, and optional estimator settings.
          </DialogDescription>
        </DialogHeader>

        <form
          onSubmit={onSubmit}
          onInvalid={handleInvalid}
          className="flex min-h-0 flex-1 flex-col"
        >
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="shrink-0 px-6">
              <TabsList className="grid h-9 w-full grid-cols-2 dark:bg-surface-pressed dark:ring-1 dark:ring-line">
                <TabsTrigger value="product">Product & stock</TabsTrigger>
                <TabsTrigger value="estimator">Estimator settings</TabsTrigger>
              </TabsList>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <TabsContent
                value="product"
                forceMount
                data-material-tab="product"
                className="mt-0 space-y-4 data-[state=inactive]:hidden"
              >
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="add-canSellDirectly"
                    aria-describedby={supportsDirectPanelCuts({ category, unitType }) ? "add-direct-panels-help" : undefined}
                    checked={canSellDirectly}
                    onCheckedChange={(checked) => setDirectOverride(checked === true)}
                  />
                  <Label htmlFor="add-canSellDirectly">Can sell directly at POS</Label>
                </div>
                {supportsDirectPanelCuts({ category, unitType }) && (
                  <p id="add-direct-panels-help" className="text-sm text-ink-muted">
                    At POS, enter panel counts and lengths in meters. The unit price applies per meter.
                    {category === "SPANDREL" && " Add mouldings separately by piece."}
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label
                      htmlFor="add-name"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Material name
                    </Label>
                    <Input
                      id="add-name"
                      name="name"
                      required
                      className="h-9 border-control text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-sku"
                      className="text-xs font-semibold text-ink-body"
                    >
                      SKU
                    </Label>
                    <Input
                      id="add-sku"
                      name="sku"
                      className="h-9 border-control font-mono text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-pricePerMeter"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Unit price (₱ per {formatStockUnitLabel(unitType, 1)})
                    </Label>
                    <NumberInput
                      id="add-pricePerMeter"
                      name="pricePerMeter"
                      numberLabel="unit price"
                      min="0.01"
                      step="0.01"
                      placeholder="0.00"
                      required
                      className="h-9 border-control text-sm"
                    />
                  </div>

                  <MaterialMinimumField id="add-minimumSaleQuantity" unitType={unitType} />
                  <MaterialCoverageField id="add-effectiveCoverage" category={category} unitType={unitType} profile={profile} key={`${category}-${unitType}`} />
                  <MaterialMouldingLengthField id="add-mouldingUsableLengthM" category={category} unitType={unitType} profile={profile} />

                  {fulfillmentMode === "STOCKED" ? (
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="add-reorderLevel"
                        className="text-xs font-semibold text-ink-body"
                      >
                        Low-stock level
                      </Label>
                      <NumberInput
                        id="add-reorderLevel"
                        name="reorderLevel"
                        numberLabel="low-stock level"
                        increment={unitType === "METER" ? 0.01 : 1}
                        step="any"
                        defaultValue={rules?.defaultLowStockLevel ?? ""}
                        required
                        className="h-9 border-control text-sm"
                      />
                    </div>
                  ) : (
                    <p className="self-end text-xs text-ink-muted">
                      Stock is not tracked for supplier orders.
                    </p>
                  )}

                  {fulfillmentMode === "STOCKED" ? (
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label
                        htmlFor="add-stockQuantity"
                        className="text-xs font-semibold text-ink-body"
                      >
                        Starting stock
                      </Label>
                      <NumberInput
                        id="add-stockQuantity"
                        name="stockQuantity"
                        numberLabel="stock quantity"
                        increment={unitType === "METER" ? 0.01 : 1}
                        step="any"
                        placeholder="Defaults to 0 if left unconfigured"
                        className="h-9 border-control text-sm"
                      />
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-unitType"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Unit
                    </Label>
                    <Select value={unitType} onValueChange={changeUnit}>
                      <SelectTrigger
                        id="add-unitType"
                        className="h-9 border-control bg-surface text-sm"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CATALOG_UNIT_TYPES.map((unit) => (
                          <SelectItem key={unit} value={unit} disabled={category === "STEEL_DECKING" && unit !== "METER"}>
                            {CATALOG_UNIT_LABELS[unit]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-category"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Category
                    </Label>
                    <Select value={category} onValueChange={changeCategory}>
                      <SelectTrigger
                        id="add-category"
                        className="h-9 border-control bg-surface text-sm"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CATALOG_CATEGORIES.map((value) => (
                          <SelectItem key={value} value={value}>
                            {CATALOG_CATEGORY_LABELS[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <MaterialProfileField id="add-profile" category={category} unitType={unitType} profile={profile} onChange={changeProfile} />

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-fulfillmentMode"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Stock handling
                    </Label>
                    <Select
                      value={fulfillmentMode}
                      onValueChange={setFulfillmentMode}
                    >
                      <SelectTrigger
                        id="add-fulfillmentMode"
                        className="h-9 border-control bg-surface text-sm"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FULFILLMENT_MODES.map((mode) => (
                          <SelectItem key={mode} value={mode}>
                            {FULFILLMENT_MODE_LABELS[mode]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="add-allowedColors"
                      className="text-xs font-semibold text-ink-body"
                    >
                      Available colors
                    </Label>
                    <Input
                      id="add-allowedColors"
                      name="allowedColors"
                      className="h-9 border-control text-sm"
                    />
                  </div>
                </div>
              </TabsContent>

              <TabsContent
                value="estimator"
                forceMount
                data-material-tab="estimator"
                className="mt-0 space-y-4 data-[state=inactive]:hidden"
              >
                <MaterialEstimatorFields idPrefix="add" cuttingAvailable={cuttingAvailable}
                  optimizeCuts={optimizeCuts} onOptimizeCutsChange={setFfdEligible} />
              </TabsContent>
            </div>
          </Tabs>

          <DialogFooter className="mx-0 mb-0 shrink-0">
            <Button
              type="submit"
              variant="brand" className="h-10 w-full font-semibold shadow-sm sm:w-auto"
              disabled={loading}
            >
              {loading ? "Saving..." : "Add material"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
