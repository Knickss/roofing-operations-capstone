import { formatPanelRequirement, formatPanelRequirementBatch, type PanelRequirementSnapshot } from "@/lib/panel-requirements";
import { formatEstimatorDecimal } from "@/lib/formatters";
import { formatBillingUnit } from "@/lib/roof-sheet-requirements";

export function PanelQuantity({ requirement, quantity }: {
  readonly requirement: PanelRequirementSnapshot | null;
  readonly quantity: number;
}) {
  const text = requirement ? formatPanelRequirement(requirement) : null;
  return (
    <div className="whitespace-normal tabular-nums">
      <p className="font-semibold">{text?.physicalQuantityText ?? `${formatEstimatorDecimal(quantity)} ${formatBillingUnit("METER", quantity)} billed`}</p>
      {text ? <p className="mt-1 text-xs font-normal text-muted-foreground">{text.billingQuantityText}</p> : null}
    </div>
  );
}

export function PanelDetails({ requirement }: { readonly requirement: PanelRequirementSnapshot }) {
  return (
    <div className="mt-1 space-y-0.5 whitespace-normal break-words text-xs text-muted-foreground" data-panel-details>
      {requirement.batches.map((batch) => (
        <p key={batch.sourceTakeoffId}>{batch.sourceTakeoffLabel}: {formatPanelRequirementBatch(batch)}</p>
      ))}
    </div>
  );
}
