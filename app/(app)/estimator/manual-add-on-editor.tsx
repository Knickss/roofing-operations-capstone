"use client";

import { minimumQuantityIssues, saleMinimum, saleQuantityHint } from "@/lib/catalog/sale-minimum";
import { Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CATALOG_UNIT_LABELS,
  MANUAL_ADD_ON_CATEGORIES,
  formatCategoryLabel,
  isCatalogUnitType,
} from "@/lib/catalog/constants";
import { formatCurrency } from "@/lib/formatters";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import type { ManualAddOnDraft } from "./estimator-form";
import { materialLabel } from "./estimator-form";
import { ESTIMATOR_LIMITS as limits } from "@/lib/estimator/limits";

interface ManualAddOnEditorProps {
  readonly materials: readonly EstimatorMaterial[];
  readonly addOns: readonly ManualAddOnDraft[];
  readonly additionalLines?: readonly { materialId: string; quantity: number }[];
  readonly onAdd: () => void;
  readonly onChange: (addOn: ManualAddOnDraft) => void;
  readonly onRemove: (addOnId: string) => void;
}

function unitLabel(unitType: string | undefined): string {
  return isCatalogUnitType(unitType)
    ? CATALOG_UNIT_LABELS[unitType].toLowerCase()
    : "unit";
}

export function ManualAddOnEditor({
  materials,
  addOns,
  additionalLines = [],
  onAdd,
  onChange,
  onRemove,
}: ManualAddOnEditorProps) {
  const materialById = new Map(
    materials.map((material) => [material.id, material] as const),
  );
  const groupedMaterials = MANUAL_ADD_ON_CATEGORIES.map((category) => ({
    category,
    materials: materials.filter((material) => material.category === category),
  })).filter((group) => group.materials.length > 0);

  const minimumIssues = minimumQuantityIssues([...addOns.map((line) => ({ materialId: line.materialId, quantity: Number(line.quantity) })), ...additionalLines], materials);
  return (
    <div className="space-y-4">
      {addOns.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          Add optional catalog products by piece or box to the quotation.
        </p>
      ) : (
        <div className="space-y-4">
          {addOns.map((addOn, index) => {
            const material = materialById.get(addOn.materialId);
            const colors = material?.allowedColors ?? [];
            const prefix = `manual-add-on-${addOn.id}`;
            const quantity = Number(addOn.quantity);
            const catalogSubtotal =
              material && Number.isSafeInteger(quantity) && quantity > 0
                ? quantity * material.unitPrice
                : null;

            return (
              <fieldset
                key={addOn.id}
                className="rounded-xl border bg-muted/20 p-4"
              >
                <legend className="sr-only">{`Manual add-on ${index + 1}`}</legend>
                <div className="mb-4 flex items-center justify-between gap-3">
                  <Badge variant="outline">Add-on {index + 1}</Badge>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove add-on ${index + 1}`}
                    onClick={() => onRemove(addOn.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>

                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
                  <div className="space-y-2 md:col-span-2 xl:col-span-3">
                    <Label htmlFor={`${prefix}-material`}>
                      Catalog product <span aria-hidden>*</span>
                    </Label>
                    <Select
                      value={addOn.materialId}
                      onValueChange={(materialId) =>
                        onChange({
                          ...addOn,
                          materialId,
                          quantity: String((addOns.some((line) => line.id !== addOn.id && line.materialId === materialId) || additionalLines.some((line) => line.materialId === materialId)) ? 1 : saleMinimum(materialById.get(materialId) ?? {}) ?? 1),
                          selectedColor: "",
                        })
                      }
                    >
                      <SelectTrigger
                        id={`${prefix}-material`}
                        className="h-9 w-full"
                        aria-label={`Material for add-on ${index + 1}`}
                      >
                        <SelectValue placeholder="Select piece or box product" />
                      </SelectTrigger>
                      <SelectContent>
                        {groupedMaterials.map((group) => (
                          <SelectGroup key={group.category}>
                            <SelectLabel>
                              {group.category === "SPANDREL"
                                ? "Spandrel accessories"
                                : formatCategoryLabel(group.category)}
                            </SelectLabel>
                            {group.materials.map((option) => (
                              <SelectItem key={option.id} value={option.id}>
                                {materialLabel(option)}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${prefix}-quantity`}>
                      Quantity
                      {material ? ` (${unitLabel(material.unitType)})` : ""}{" "}
                      <span aria-hidden>*</span>
                    </Label>
                    <NumberInput
                      id={`${prefix}-quantity`}
                      numberLabel="add-on quantity"
                      max={limits.manualAddOnQuantity}
                      title={`Maximum ${limits.manualAddOnQuantity} per line.`}
                      inputMode="numeric"
                      min="1"
                      step="1"
                      value={addOn.quantity}
                      required
                      onValueChange={(value) =>
                        onChange({ ...addOn, quantity: value })
                      }
                    />
                  </div>

                  {colors.length > 0 ? (
                    <div className="space-y-2 md:col-span-2 xl:col-span-2">
                      <Label htmlFor={`${prefix}-color`}>
                        Color <span aria-hidden>*</span>
                      </Label>
                      <Select
                        value={addOn.selectedColor}
                        onValueChange={(selectedColor) =>
                          onChange({ ...addOn, selectedColor })
                        }
                      >
                        <SelectTrigger
                          id={`${prefix}-color`}
                          className="h-9 w-full"
                          aria-label={`Color for add-on ${index + 1}`}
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
                    <div className="flex flex-wrap items-end gap-2 md:col-span-2 xl:col-span-6">
                      {saleQuantityHint(material) ? <p className="w-full text-xs text-ink-muted">{saleQuantityHint(material)}</p> : null}
                      {minimumIssues.filter((issue) => issue.materialId === material.id).map((issue) => <p key={issue.materialId} role="alert" className="w-full text-sm text-danger-strong">{issue.message}</p>)}
                      <Badge variant="secondary">
                        {formatCurrency(material.unitPrice)} /{" "}
                        {unitLabel(material.unitType)}
                      </Badge>
                      {catalogSubtotal !== null ? (
                        <Badge variant="outline">
                          Catalog subtotal {formatCurrency(catalogSubtotal)}
                        </Badge>
                      ) : null}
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
        Add catalog product
      </Button>
    </div>
  );
}
