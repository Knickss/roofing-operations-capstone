import { formatRoofSheetBatch, formatRoofSheetRequirement, type RoofSheetRequirement as Requirement } from "@/lib/roof-sheet-requirements";
import { formatEstimatorDecimal } from "@/lib/formatters";
import { formatStockUnitLabel } from "@/lib/catalog/constants";

export function RoofSheetQuantity({ requirement, quantity, unit }: {
  requirement?: Requirement | null; quantity: number; unit?: string | null;
}) {
  const text = requirement ? formatRoofSheetRequirement(requirement, quantity) : null;
  return <div className="whitespace-normal tabular-nums">
    <p className="font-semibold">{text?.physicalQuantityText ?? text?.billingQuantityText ?? `${formatEstimatorDecimal(quantity)} ${formatStockUnitLabel(unit, quantity)}`}</p>
    {text?.physicalQuantityText ? <p className="mt-1 text-xs font-normal text-muted-foreground">{text.billingQuantityText}</p> : null}
  </div>;
}

export function RoofSheetDetails({ requirement, quantity, calculationDetails = false }: {
  requirement?: Requirement | null; quantity: number; calculationDetails?: boolean;
}) {
  if (!requirement) return null;
  const text = formatRoofSheetRequirement(requirement, quantity);
  return <div className="mt-1 space-y-0.5 whitespace-normal break-words text-xs text-muted-foreground" data-roof-sheet-details>
    {text.batches.map((batch) => <p key={batch.sourceRoofId}>
      {batch.sourceRoofLabel}: {formatRoofSheetBatch(batch)}
    </p>)}
    {text.evidenceText ? <p>{text.evidenceText}</p> : null}
    {calculationDetails && text.roundingText ? <p>{text.roundingText}</p> : null}
  </div>;
}
