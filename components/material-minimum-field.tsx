import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { MAX_SALE_MINIMUM } from "@/lib/catalog/sale-minimum";

export function MaterialMinimumField({ id, unitType, defaultValue, maximumDefaultValue }: { id: string; unitType: string; defaultValue?: number | null; maximumDefaultValue?: number | null }) {
  if (unitType !== "PIECE" && unitType !== "BOX") return null;
  return <div className="space-y-3 sm:col-span-2">
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={id}>Minimum sale quantity</Label>
        <NumberInput id={id} name="minimumSaleQuantity" numberLabel="minimum sale quantity" min={1} max={MAX_SALE_MINIMUM} step={1} required defaultValue={defaultValue ?? 1} aria-describedby={`${id}-help`} />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-maximum`}>Maximum sale quantity <span className="font-normal text-ink-muted">(optional)</span></Label>
        <NumberInput id={`${id}-maximum`} name="maximumSaleQuantity" numberLabel="maximum sale quantity" min={1} max={MAX_SALE_MINIMUM} step={1} defaultValue={maximumDefaultValue ?? ""} placeholder="No maximum" aria-describedby={`${id}-help`} />
      </div>
    </div>
    <p id={`${id}-help`} className="text-xs text-ink-muted">Whole {unitType === "BOX" ? "boxes" : "pieces"}, combined across all colors and lines per order. Leave maximum blank for no limit.</p>
  </div>;
}
