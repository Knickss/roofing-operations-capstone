import { PanelDetails, PanelQuantity } from "@/components/panel-requirement";
import { RoofSheetDetails, RoofSheetQuantity } from "@/components/roof-sheet-requirement";
import { commercialSourceLabel } from "@/lib/quotation-preview";
import { readSaleItemOrder, type SaleItemOrder } from "@/lib/sales/item-order";
import type { RoofSheetRequirement } from "@/lib/roof-sheet-requirements";

type OrderItem = SaleItemOrder & {
  readonly materialId: string;
  readonly selectedColor?: string | null;
  readonly quantity: number;
  readonly unitTypeSnapshot?: string | null;
  readonly roofSheetRequirement?: RoofSheetRequirement | null;
};

export function SaleItemDetails({ item, includePanelLengths = true }: {
  readonly item: OrderItem;
  readonly includePanelLengths?: boolean;
}) {
  const order = readSaleItemOrder(item);
  return <>
    {order.commercialSourceSnapshot ? <p className="mt-1 break-words text-xs text-muted-foreground">{commercialSourceLabel(order.commercialSourceSnapshot.source)}</p> : null}
    {order.panelRequirementSnapshot && !order.commercialSourceSnapshot ? <p className="mt-1 text-xs text-muted-foreground">{order.panelRequirementSnapshot.kind === "SPANDREL" ? "Spandrel panels" : "Decking panels"}</p> : null}
    {order.panelRequirementSnapshot ? (includePanelLengths ? <PanelDetails requirement={order.panelRequirementSnapshot} /> : null) :
      order.panelDetailsMissing ? <p className="mt-1 text-xs text-muted-foreground">Panel details not recorded</p> :
      <RoofSheetDetails requirement={item.roofSheetRequirement} quantity={item.quantity} />}
  </>;
}

export function SaleItemQuantity({ item }: { readonly item: OrderItem }) {
  const order = readSaleItemOrder(item);
  return order.panelRequirementSnapshot || order.panelDetailsMissing
    ? <PanelQuantity requirement={order.panelRequirementSnapshot} quantity={item.quantity} />
    : <RoofSheetQuantity requirement={item.roofSheetRequirement} quantity={item.quantity} unit={item.unitTypeSnapshot} />;
}
