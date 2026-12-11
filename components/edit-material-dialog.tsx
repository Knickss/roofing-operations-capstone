"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Edit, Trash2 } from "lucide-react";
import { MaterialCoverageField, MaterialProfileField, MaterialMouldingLengthField } from "@/components/material-panel-fields";
import { MaterialMinimumField } from "@/components/material-minimum-field";
import { MaterialEstimatorFields } from "@/components/material-estimator-fields";
import { parseMaterialCoverage, parseMouldingUsableLength, parseSaleQuantityLimits } from "@/lib/catalog/material-input";
import {
  CATALOG_CATEGORIES,
  CATALOG_CATEGORY_LABELS,
  CATALOG_UNIT_LABELS,
  CATALOG_UNIT_TYPES,
  FULFILLMENT_MODE_LABELS,
  FULFILLMENT_MODES,
  canSellMaterialDirectly,
  SPANDREL_PANEL_PROFILE,
  SPANDREL_MOULDING_PROFILE,
  supportsFfdConfiguration,
  supportsMouldingConfiguration,
  supportsDirectPanelCuts,
  formatStockUnitLabel,
} from "@/lib/catalog/constants";
import {
  MATERIAL_UNIT_LOCKED_MESSAGE,
  isMaterialUnitLocked,
  describeMaterialDeletionBlock,
  isMaterialDeletionBlocked,
  type MaterialUsageCounts,
} from "@/lib/catalog/material-usage";
import { getApiErrorMessage } from "@/lib/fetch-json";
import { StockReasonFields } from "@/components/stock-reason-fields";
import { parseStockReason } from "@/lib/catalog/stock-adjustment";

type EditableMaterial = {
  canSellDirectly?: boolean;
  id: string;
  name: string;
  pricePerMeter: number;
  effectiveCoverage?: number | null;
  sku?: string | null;
  stockQuantity?: number;
  reorderLevel?: number;
  minimumSaleQuantity?: number | null;
  maximumSaleQuantity?: number | null;
  unitType?: string;
  category?: string;
  profile?: string | null;
  fulfillmentMode?: string;
  allowedColors?: string[];
  widthMm?: number | null;
  thicknessMm?: number | null;
  stockLengthMm?: number | null;
  overlapMm?: number | null;
  minimumReusableOffcutMm?: number | null;
  mouldingUsableLengthMm?: number | null;
  ffdEligible?: boolean;
} & Partial<MaterialUsageCounts>;

export function EditMaterialDialog({
  material,
  onUpdated,
}: {
  material: EditableMaterial;
  onUpdated: () => void;
}) {
  const fieldId = (name: string) => `edit-${material.id}-${name}`;
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("product");
  const [category, setCategory] = useState(material.category || "ROOFING");
  const [unitType, setUnitType] = useState(material.unitType || "METER");
  const [profile, setProfile] = useState(material.profile || "");
  const [fulfillmentMode, setFulfillmentMode] = useState(
    material.fulfillmentMode || "STOCKED",
  );
  const [ffdEligible, setFfdEligible] = useState(material.ffdEligible ?? false);
  const [canSellDirectly, setCanSellDirectly] = useState(canSellMaterialDirectly(material));
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stockQuantity, setStockQuantity] = useState(String(material.stockQuantity ?? 0));
  const [reasonCode, setReasonCode] = useState("");
  const [otherReason, setOtherReason] = useState("");
  const stockDelta = Number(stockQuantity) - (material.stockQuantity ?? 0);
  const manualStockChange = fulfillmentMode === "STOCKED" && stockDelta !== 0;
  const deletionBlocked = isMaterialDeletionBlocked(material);
  const deletionBlockReason = describeMaterialDeletionBlock(material);
  const unitLocked = isMaterialUnitLocked(material.stockQuantity ?? 0, material);
  const cuttingAvailable = supportsFfdConfiguration(category, unitType);
  const optimizeCuts = cuttingAvailable && ffdEligible;

  function changeCategory(next: string) {
    setCategory(next);
    setProfile(next === "SPANDREL" && unitType === "METER" ? SPANDREL_PANEL_PROFILE : "");
    if (next === "STEEL_DECKING" && !unitLocked) setUnitType("METER");
    if (!supportsFfdConfiguration(next, unitType)) setFfdEligible(false);
  }

  function changeUnit(next: string) {
    if (unitLocked) return;
    setUnitType(next);
    if (category === "SPANDREL") setProfile(next === "METER" ? SPANDREL_PANEL_PROFILE : "");
    if (!supportsFfdConfiguration(category, next)) setFfdEligible(false);
  }

  function changeProfile(next: string) {
    const nextUnit = next === SPANDREL_PANEL_PROFILE ? "METER" : next === SPANDREL_MOULDING_PROFILE ? "PIECE" : unitType;
    if (unitLocked && nextUnit !== unitType) return;
    setProfile(next);
    setUnitType(nextUnit);
    setFfdEligible(false);
  }

  async function deleteMaterial() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/materials/${material.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        toast.success("Product deleted");
        setDeleteConfirmOpen(false);
        setOpen(false);
        onUpdated();
        return;
      }

      const errData = await res.json().catch(() => null);
      toast.error(getApiErrorMessage(errData, "Failed to delete product"));
    } catch {
      toast.error("Network error while deleting product");
    } finally {
      setDeleting(false);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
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
    const optionalNumber = (name: string) => {
      const raw = String(formFields[name] || "").trim();
      return raw ? Number(raw) : null;
    };

    const reason = manualStockChange ? parseStockReason({ reasonCode, ...(reasonCode === "OTHER" ? { otherReason } : {}) }, stockDelta) : null;
    if (reason && !reason.ok) {
      setActiveTab("product");
      toast.error(reason.error);
      return;
    }
    const limits = parseSaleQuantityLimits(formFields, unitType, material);
    if (!limits.ok) { toast.error(limits.error); return; }
    const payload = {
      ...formFields,
      id: material.id,
      pricePerMeter: Number(formFields.pricePerMeter),
      effectiveCoverage: coverage.value,
      ...(mouldingLength?.ok ? { mouldingUsableLengthMm: mouldingLength.value } : {}),
      // Omit an unchanged quantity so a details-only save cannot overwrite a
      // concurrent adjustment with the quantity originally displayed here.
      ...(manualStockChange ? { stockQuantity: Number(stockQuantity), ...(reason?.ok ? reason.data : {}) } : {}),
      reorderLevel:
        fulfillmentMode === "STOCKED"
          ? Number(formFields.reorderLevel || material.reorderLevel || 10)
          : 0,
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
      // Disabled controls are excluded from FormData; preserve saved cutting metadata.
      ...(cuttingAvailable ? {
        stockLengthMm: optionalNumber("stockLengthMm"),
        overlapMm: optionalNumber("overlapMm"),
        minimumReusableOffcutMm: optionalNumber("minimumReusableOffcutMm"),
      } : {}),
      ffdEligible: optimizeCuts,
      canSellDirectly,
    };

    const res = await fetch(`/api/materials/${material.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      toast.success("Material profile updated");
      setOpen(false);
      onUpdated();
    } else {
      const errData = await res.json();
      toast.error(errData.error || "Failed to update profile changes");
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
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setActiveTab("product");
          setCategory(material.category || "ROOFING");
          setUnitType(material.unitType || "METER");
          setProfile(material.profile || "");
          setFulfillmentMode(material.fulfillmentMode || "STOCKED");
          setFfdEligible(material.ffdEligible ?? false);
          setCanSellDirectly(canSellMaterialDirectly(material));
          setStockQuantity(String(material.stockQuantity ?? 0));
          setReasonCode("");
          setOtherReason("");
        } else {
          setDeleteConfirmOpen(false);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          aria-label="Edit material"
          className="hover:border-brand-line hover:text-brand-text"
        >
          <Edit className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 px-6 pt-6 pr-12 pb-4">
          <DialogTitle className="text-xl font-semibold tracking-tight">
            Edit material
          </DialogTitle>
          <DialogDescription>
            Update catalog details, stock, and optional estimator settings.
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
                    id={fieldId("canSellDirectly")}
                    aria-describedby={supportsDirectPanelCuts({ category, unitType }) ? fieldId("direct-panels-help") : undefined}
                    checked={canSellDirectly}
                    onCheckedChange={(checked) => setCanSellDirectly(checked === true)}
                  />
                  <Label htmlFor={fieldId("canSellDirectly")}>Can sell directly at POS</Label>
                </div>
                {supportsDirectPanelCuts({ category, unitType }) && (
                  <p id={fieldId("direct-panels-help")} className="text-sm text-ink-muted">
                    At POS, enter panel counts and lengths in meters. The unit price applies per meter.
                    {category === "SPANDREL" && " Add mouldings separately by piece."}
                  </p>
                )}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label
                      htmlFor={fieldId("name")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Material name
                    </Label>
                    <Input
                      id={fieldId("name")}
                      name="name"
                      defaultValue={material.name}
                      required
                      className="h-9 border-control text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={fieldId("sku")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      SKU
                    </Label>
                    <Input
                      id={fieldId("sku")}
                      name="sku"
                      defaultValue={material.sku || ""}
                      className="h-9 border-control font-mono text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={fieldId("pricePerMeter")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Unit price (₱ per {formatStockUnitLabel(unitType, 1)})
                    </Label>
                    <NumberInput
                      id={fieldId("pricePerMeter")}
                      name="pricePerMeter"
                      numberLabel="unit price"
                      min="0.01"
                      step="0.01"
                      placeholder="0.00"
                      defaultValue={material.pricePerMeter}
                      required
                      className="h-9 border-control text-sm"
                    />
                  </div>

                  <MaterialMinimumField id={fieldId("minimumSaleQuantity")} unitType={unitType} defaultValue={material.minimumSaleQuantity} maximumDefaultValue={material.maximumSaleQuantity} />
                  <MaterialCoverageField id={fieldId("effectiveCoverage")} category={category} unitType={unitType} profile={profile}
                    defaultValue={material.effectiveCoverage ?? ""} legacyMissing={material.effectiveCoverage == null} />
                  <MaterialMouldingLengthField id={fieldId("mouldingUsableLengthM")} category={category} unitType={unitType} profile={profile}
                    defaultValue={material.mouldingUsableLengthMm == null ? "" : material.mouldingUsableLengthMm / 1000} />

                  {fulfillmentMode === "STOCKED" ? (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor={fieldId("stockQuantity")}>Stock quantity</Label>
                        <NumberInput id={fieldId("stockQuantity")} numberLabel="stock quantity" increment={unitType === "METER" ? 0.01 : 1} min="0" step="any" required
                          value={stockQuantity} onValueChange={(value) => setStockQuantity(value)}
                          className="h-9 border-control text-sm" />
                      </div>
                      {manualStockChange && <StockReasonFields id={fieldId("stock")} delta={stockDelta}
                        reasonCode={reasonCode} onReasonChange={setReasonCode}
                        otherReason={otherReason} onOtherReasonChange={setOtherReason} />}
                      <div className="space-y-1.5">
                        <Label
                          htmlFor={fieldId("reorderLevel")}
                          className="text-xs font-semibold text-ink-body"
                        >
                          Low-stock level
                        </Label>
                        <NumberInput
                          id={fieldId("reorderLevel")}
                          name="reorderLevel"
                          numberLabel="low-stock level"
                          increment={unitType === "METER" ? 0.01 : 1}
                          step="any"
                          defaultValue={material.reorderLevel ?? 10}
                          required
                          className="h-9 border-control text-sm"
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="self-end text-xs text-ink-muted">
                      Stock is not tracked for supplier orders.
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={fieldId("unitType")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Unit
                    </Label>
                    <Select value={unitType} onValueChange={changeUnit} disabled={unitLocked}>
                      <SelectTrigger
                        id={fieldId("unitType")}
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
                      {unitLocked ? <p className="text-xs text-ink-muted">{MATERIAL_UNIT_LOCKED_MESSAGE}</p> : null}
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={fieldId("category")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Category
                    </Label>
                    <Select value={category} onValueChange={changeCategory}>
                      <SelectTrigger
                        id={fieldId("category")}
                        className="h-9 border-control bg-surface text-sm"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CATALOG_CATEGORIES.map((value) => (
                          <SelectItem key={value} value={value} disabled={value === "STEEL_DECKING" && unitLocked && unitType !== "METER"}>
                            {CATALOG_CATEGORY_LABELS[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <MaterialProfileField id={fieldId("profile")} category={category} unitType={unitType} profile={profile} unitLocked={unitLocked} onChange={changeProfile} />

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={fieldId("fulfillmentMode")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Stock handling
                    </Label>
                    <Select
                      value={fulfillmentMode}
                      onValueChange={setFulfillmentMode}
                    >
                      <SelectTrigger
                        id={fieldId("fulfillmentMode")}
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
                      htmlFor={fieldId("allowedColors")}
                      className="text-xs font-semibold text-ink-body"
                    >
                      Available colors
                    </Label>
                    <Input
                      id={fieldId("allowedColors")}
                      name="allowedColors"
                      defaultValue={(material.allowedColors ?? []).join(", ")}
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
                <MaterialEstimatorFields idPrefix={`edit-${material.id}`} cuttingAvailable={cuttingAvailable}
                  optimizeCuts={optimizeCuts} onOptimizeCutsChange={setFfdEligible} defaults={material} />
              </TabsContent>
            </div>
          </Tabs>

          <div className="shrink-0 border-t bg-muted/50">
            <div className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-md">
                {deletionBlocked ? (
                  <div>
                    <p className="text-xs font-semibold text-ink-emphasis">
                      Delete unavailable
                    </p>
                    <p
                      id={`delete-unavailable-${material.id}`}
                      className="mt-1 text-xs leading-5 text-ink-muted"
                    >
                      {deletionBlockReason}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      disabled
                      aria-describedby={`delete-unavailable-${material.id}`}
                      className="mt-2 h-9 border-line text-ink-faint"
                    >
                      <Trash2 className="size-4" />
                      Delete product
                    </Button>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs font-semibold text-ink-emphasis">
                      Danger zone
                    </p>
                    <p className="mt-1 text-xs leading-5 text-ink-muted">
                      Permanently remove this unused product from the catalog.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-2 h-9 border-brand-line text-brand-text hover:bg-brand-soft hover:text-brand-emphasis"
                      disabled={deleting}
                      onClick={() => setDeleteConfirmOpen(true)}
                    >
                      <Trash2 className="size-4" />
                      Delete product
                    </Button>
                  </div>
                )}
              </div>
              <Button
                type="submit"
                disabled={deleting}
                variant="brand" className="h-10 w-full font-semibold shadow-sm sm:w-auto"
              >
                Save changes
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>

    <CatalogConfirmDialog
      open={deleteConfirmOpen}
      pending={deleting}
      title="Delete product"
      description={`This will permanently remove ${material.name} from the catalog. This cannot be undone.`}
      confirmLabel="Delete product"
      pendingLabel="Deleting..."
      confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDeleteConfirmOpen(false);
      }}
      onConfirm={() => {
        void deleteMaterial();
      }}
    />
    </>
  );
}
