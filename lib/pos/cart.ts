import { minimumQuantityIssues, quotationMinimumMessage, readMinimumSnapshot } from "@/lib/catalog/sale-minimum";
import {
  canProcessQuotationSale,
  isConvertedQuotationStatus,
  type Quotation,
} from "@/lib/quotation-types";
import { canSellMaterialDirectly, isActiveMaterial, isArchivedMaterial, isStockedMaterial } from "@/lib/catalog/constants";
import { DEFAULT_BUSINESS_RULES, isQuotationExpired, type PaymentTerms } from "@/lib/business-settings/rules";
import type { SaleFulfillment } from "@/lib/sales/checkout";
import type { RoofingCut } from "@/lib/roof-sheet-requirements";
import { isStoredMoneyAmount, roundMoney } from "@/lib/sales/money";
import { buildQuotationItemPreview } from "@/lib/quotation-preview";
import { readSaleItemOrder, type SaleItemOrder } from "@/lib/sales/item-order";
import { formatBillingUnit, normalizeRoofColor, resolveQuotationRoofSheets, roofingCutsSnapshot, type RoofSheetRequirement, type RoofSheetSnapshot } from "@/lib/roof-sheet-requirements";
import { assertDirectPanelBasketLimits, panelCutsSnapshot, parsePanelCuts, type PanelCut } from "@/lib/direct-panel-requirements";
import { aggregateSaleStockQuantities, availableSaleStock } from "@/lib/sales/stock-quantities";
import { resolveBusinessDocument, type BusinessDocumentSnapshot } from "@/lib/business-settings/types";
import {
  calculateRemainingBalance,
  deriveCollectionState,
  type SaleCollectionState,
} from "@/lib/sales/payment-status";
import {
  calculateMinimumInitialPayment,
  calculatePaymentDueAt,
  meetsMinimumInitialPayment,
} from "@/lib/sales/payment-terms";
import {
  cashierLabel,
  type SaleActor,
  type SalePaymentDto,
  type SaleStatus,
  type SaleDetail,
} from "@/lib/sales/types";

export const POS_QUOTATION_SALES_PATH = "/pos/quotations";
export const POS_HISTORY_PATH = "/pos/history";
export const POS_OUTSTANDING_PATH = `${POS_QUOTATION_SALES_PATH}?tab=outstanding`;

export interface POSMaterial {
  minimumSaleQuantity?: number | null;
  maximumSaleQuantity?: number | null;
  canSellDirectly?: boolean;
  profile?: string | null;
  thicknessMm?: number | null;
  widthMm?: number | null;
  stockLengthMm?: number | null;
  id: string;
  name: string;
  pricePerMeter: number;
  unitType?: string;
  category?: string;
  stockQuantity?: number;
  sku?: string | null;
  reorderLevel?: number;
  fulfillmentMode?: string;
  allowedColors?: readonly string[];
  availability?: string;
}

export interface CartItem extends SaleItemOrder {
  quotationItemId?: string;
  quotedSubtotal?: number;
  roofingCuts?: readonly RoofingCut[];
  panelCuts?: readonly PanelCut[];
  roofSheetRequirement?: RoofSheetRequirement | null;
  material: POSMaterial;
  quantity: number;
  customPrice: number;
  selectedColor: string | null;
}

export type CompletedSale = {
  customerPhone?: string | null;
  documentSnapshot?: BusinessDocumentSnapshot | null;
  invoiceNumber: string;
  createdAt: string;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  changeDue: number;
  fulfillment?: SaleFulfillment;
  deliveryFee?: number;
  quotationId?: string | null;
  quotation?: { id: string; clientName: string } | null;
  status?: SaleStatus;
  paymentDueAt?: string | null;
  remainingBalance?: number;
  collectionState?: SaleCollectionState;
  createdBy?: SaleActor | null;
  payments?: SalePaymentDto[];
  items: Array<SaleItemOrder & {
    materialId: string;
    quantity: number;
    subtotal: number;
    selectedColor?: string | null;
    nameSnapshot?: string | null;
    skuSnapshot?: string | null;
    unitTypeSnapshot?: string | null;
    priceSold?: number;
    fulfillmentModeSnapshot?: string | null;
    roofSheetSnapshot?: RoofSheetSnapshot | null;
    roofSheetRequirement?: RoofSheetRequirement | null;
  }>;
};

export type PaymentReceipt = {
  documentSnapshot?: BusinessDocumentSnapshot | null;
  invoiceNumber: string;
  paymentNumber: string;
  paidAt: string;
  staffName: string;
  paymentMethod: string;
  amountApplied: number;
  amountTendered: number;
  changeDue: number;
  cumulativePaid: number;
  remainingBalance: number;
  totalAmount: number;
  paymentDueAt: string | null;
  collectionState: SaleCollectionState;
  customerName: string;
};

/** History and outstanding-sale reprints carry the complete frozen item DTO. */
export function saleDetailToCompletedSale(sale: SaleDetail): CompletedSale {
  return sale;
}

export type QuotationPaymentPreview = {
  invoiceTotal: number;
  minimumInitialPayment: number;
  amountEntered: number | null;
  amountApplied: number;
  changeDue: number;
  remainingBalance: number;
  paymentDueAt: Date;
  missingAmount: boolean;
  invalidAmount: boolean;
  belowMinimum: boolean;
  exceedsBalance: boolean;
};

export type InstallmentPaymentPreview = {
  remainingBalance: number;
  amountEntered: number | null;
  amountApplied: number;
  changeDue: number;
  nextRemainingBalance: number;
  missingAmount: boolean;
  invalidAmount: boolean;
  exceedsBalance: boolean;
  belowMinimum: boolean;
};

export const POS_QUOTATION_SALES_TABS = ["approved", "outstanding"] as const;
export type PosQuotationSalesTab = (typeof POS_QUOTATION_SALES_TABS)[number];

export function posQuotationCheckoutHref(quotationId: string): string {
  return `${POS_QUOTATION_SALES_PATH}?quotationId=${encodeURIComponent(quotationId)}`;
}

export function posQuotationSalesHref(options?: {
  tab?: PosQuotationSalesTab;
  quotationId?: string;
  saleId?: string;
}): string {
  const params = new URLSearchParams();
  if (options?.saleId) params.set("tab", "outstanding");
  else if (options?.tab) params.set("tab", options.tab);
  if (options?.quotationId) {
    params.set("quotationId", options.quotationId);
  }
  if (options?.saleId) {
    params.set("saleId", options.saleId);
  }
  return params.size > 0
    ? `${POS_QUOTATION_SALES_PATH}?${params}`
    : POS_QUOTATION_SALES_PATH;
}

export function posQuotationCollectionHref(saleId: string): string {
  return posQuotationSalesHref({ tab: "outstanding", saleId });
}

export function posSaleHistoryHref(saleId: string): string {
  return `${POS_HISTORY_PATH}?saleId=${encodeURIComponent(saleId)}`;
}

export function resolvePosQuotationSalesTab(input: {
  tab: string | null;
  quotationId: string | null;
  saleId: string | null;
  defaultTab?: PosQuotationSalesTab;
}): PosQuotationSalesTab {
  if (input.quotationId) return "approved";
  if (input.saleId || input.tab === "outstanding") return "outstanding";
  if (input.tab === "approved") return "approved";
  return input.defaultTab ?? "approved";
}

export function outstandingSaleMatchesQuery(
  sale: {
    customerName: string;
    invoiceNumber: string;
    quotation: { clientName: string } | null;
  },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    sale.customerName.toLowerCase().includes(needle) ||
    sale.invoiceNumber.toLowerCase().includes(needle) ||
    (sale.quotation?.clientName.toLowerCase().includes(needle) ?? false)
  );
}

export function canCollectInstallment(sale: {
  status?: string | null;
  remainingBalance: number;
}): boolean {
  return sale.status !== "VOIDED" && sale.remainingBalance > 0;
}

export function buildInstallmentPaymentPayload(input: {
  paymentMethod: string;
  amount: number;
  idempotencyKey: string;
}) {
  return {
    paymentMethod: input.paymentMethod,
    amount: input.amount,
    idempotencyKey: input.idempotencyKey,
  };
}

export function cartLineKey(materialId: string, selectedColor?: string | null) {
  return `${materialId}::${selectedColor ?? ""}`;
}

export function getCartLineSubtotal(item: CartItem): number {
  return item.quotationItemId && item.quotedSubtotal !== undefined
    ? item.quotedSubtotal
    : roundMoney(item.quantity * item.customPrice);
}

export function getCartQuantityError(
  cart: readonly CartItem[],
  lineKey: string,
  quantity: number,
): string | null {
  const item = cart.find((line) => cartLineKey(line.material.id, line.selectedColor) === lineKey);
  if (!item || item.roofingCuts || item.panelCuts) return "This basket quantity cannot be edited.";
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > Number.MAX_SAFE_INTEGER) {
    return "Enter a positive quantity.";
  }
  if (item.material.unitType !== "METER" && !Number.isSafeInteger(quantity)) {
    return "Enter a whole number for pieces and boxes.";
  }
  if (isStockedMaterial(item.material.fulfillmentMode)) {
    const otherQuantity = cart.reduce((sum, line) =>
      line.material.id === item.material.id && cartLineKey(line.material.id, line.selectedColor) !== lineKey
        ? sum + line.quantity
        : sum, 0);
    const available = Math.max(0, (item.material.stockQuantity ?? 0) - otherQuantity);
    if (quantity > available) {
      return `Only ${available} ${formatBillingUnit(item.material.unitType, available)} available${otherQuantity > 0 ? " after other basket items" : ""}.`;
    }
  }
  return null;
}

export function getCartMinimumIssues(cart: readonly CartItem[]) {
  const direct = cart.filter((line) => !line.quotationItemId);
  return minimumQuantityIssues(direct.map((line) => ({ materialId: line.material.id, quantity: line.quantity })),
    [...new Map(direct.map((line) => [line.material.id, line.material])).values()]);
}

export function getCartStockError(cart: readonly CartItem[]): string | null {
  const quantities = new Map(aggregateSaleStockQuantities(cart.map((item) => ({
    materialId: item.material.id,
    selectedColor: item.selectedColor,
    quantity: item.quantity,
    unitTypeSnapshot: item.material.unitType,
    panelRequirementSnapshot: item.panelRequirementSnapshot,
  }))).map((item) => [item.materialId, item]));
  for (const item of cart) {
    if (!isStockedMaterial(item.material.fulfillmentMode)) continue;
    const stock = quantities.get(item.material.id);
    const quantity = stock?.quantity ?? 0;
    const available = availableSaleStock(item.material.stockQuantity ?? 0, stock?.panelPrecision ?? false);
    if (quantity > available) return `Only ${available} ${formatBillingUnit(item.material.unitType, available)} of ${item.material.name} available across all colors.`;
  }
  return null;
}

export function upsertRoofingCartLine(
  cart: readonly CartItem[],
  product: POSMaterial,
  cuts: readonly RoofingCut[],
  selectedColor: string | null,
  editingKey?: string,
): CartItem[] {
  const targetKey = cartLineKey(product.id, selectedColor);
  const remaining = cart.filter(
    (item) => cartLineKey(item.material.id, item.selectedColor) !== editingKey,
  );
  const existing = remaining.find(
    (item) => cartLineKey(item.material.id, item.selectedColor) === targetKey,
  );
  const combined = [...(existing?.roofingCuts ?? []), ...cuts];
  const snapshot = roofingCutsSnapshot(product.id, selectedColor, combined);
  const next: CartItem = {
    material: product,
    selectedColor,
    roofingCuts: combined,
    quantity: snapshot.totalLinearMeters,
    customPrice: product.pricePerMeter,
    roofSheetRequirement: { snapshot, evidence: "ITEM_SNAPSHOT" },
  };
  const updated = [
    ...remaining.filter(
      (item) => cartLineKey(item.material.id, item.selectedColor) !== targetKey,
    ),
    next,
  ];
  assertDirectPanelBasketLimits(updated);
  return updated;
}

/** Replace the edited line first, then merge any destination color/product collision once. */
export function upsertPanelCartLine(
  cart: readonly CartItem[],
  product: POSMaterial,
  cuts: readonly PanelCut[],
  selectedColor: string | null,
  editingKey?: string,
): CartItem[] {
  if (!isActiveMaterial(product.availability)) throw new Error("This product is archived and cannot be sold.");
  if (!canSellMaterialDirectly(product)) throw new Error("This product is disabled for direct POS sales.");
  const colors = (product.allowedColors ?? []).map((color) => color.trim().replace(/\s+/g, " ")).filter(Boolean);
  const color = colors.length > 0
    ? colors.find((value) => normalizeRoofColor(value) === normalizeRoofColor(selectedColor))
    : null;
  if (color === undefined || (colors.length === 0 && selectedColor?.trim())) {
    throw new Error("Select a catalog-listed color for this product.");
  }
  if (editingKey !== undefined && !cart.some((item) =>
    cartLineKey(item.material.id, item.selectedColor) === editingKey && item.panelCuts && !item.quotationItemId)) {
    throw new Error("This panel order is no longer in the basket. Open the order again.");
  }
  const targetKey = cartLineKey(product.id, color);
  const remaining = cart.filter((item) => cartLineKey(item.material.id, item.selectedColor) !== editingKey);
  const existing = remaining.find((item) => cartLineKey(item.material.id, item.selectedColor) === targetKey);
  if (existing && (!existing.panelCuts || existing.quotationItemId)) {
    throw new Error("This basket line cannot be merged with a direct panel order.");
  }
  const combined = parsePanelCuts([...(existing?.panelCuts ?? []), ...parsePanelCuts(cuts)]);
  const snapshot = panelCutsSnapshot(product, color, combined);
  const next: CartItem = {
    material: product,
    selectedColor: color,
    panelCuts: combined,
    panelRequirementSnapshot: snapshot,
    quantity: snapshot.totalLinearMeters,
    customPrice: product.pricePerMeter,
  };
  const updated = [...remaining.filter((item) => cartLineKey(item.material.id, item.selectedColor) !== targetKey), next];
  assertDirectPanelBasketLimits(updated);
  const stockError = getCartStockError(updated);
  if (stockError) throw new Error(stockError);
  return updated;
}

export function formatCartItemName(name: string, selectedColor?: string | null) {
  return selectedColor ? `${name} (${selectedColor})` : name;
}

export function quotationHasQuotedPrices(quotation: Quotation): boolean {
  return quotation.items.every(
    (item) =>
      item.unitPriceSnapshot != null &&
      Number.isFinite(item.unitPriceSnapshot) &&
      item.unitPriceSnapshot > 0,
  );
}

export function getQuotationCheckoutBlocker(
  quotation: Quotation,
): string | null {
  if (!quotation.sale && isQuotationExpired(quotation)) return "This quotation has expired. Issue a new quotation before checkout.";
  const minimumMessage = quotationMinimumMessage(quotation);
  if (minimumMessage) return minimumMessage;
  if (!canProcessQuotationSale(quotation)) {
    if (quotation.archivedAt) {
      return "Archived quotations cannot be processed as a sale. Restore the quotation first.";
    }
    if (quotation.sale || isConvertedQuotationStatus(quotation.status)) {
      return quotation.sale
        ? `This quotation was already converted to invoice ${quotation.sale.invoiceNumber}.`
        : "This quotation has already been converted to a sale.";
    }
    if (quotation.supersededById) return "This quotation was superseded by an accepted replacement.";
    if (quotation.status.trim().toLowerCase() === "approved" && !quotation.effectiveAcceptanceId) return "Customer acceptance not recorded. Record the customer's acceptance in Quotations before checkout.";
    return "Only accepted quotations can be processed as a sale.";
  }

  if (!quotationHasQuotedPrices(quotation)) {
    return "This quotation is missing a quoted unit price and cannot be converted.";
  }

  for (const item of quotation.items) {
    if (!isStoredMoneyAmount(item.subtotal)) {
      return "A quoted item has an invalid subtotal. Issue a replacement quotation.";
    }
    const order = readSaleItemOrder(item);
    if (order.panelDetailsMissing || (item.commercialSourceSnapshot != null && !order.commercialSourceSnapshot) ||
        (order.commercialSourceSnapshot?.source === "SPANDREL_MOULDING" && item.unitTypeSnapshot !== "PIECE")) {
      return "A quoted item has invalid saved order details. Issue a replacement quotation.";
    }
    if (!["METER", "PIECE", "BOX"].includes(item.unitTypeSnapshot ?? "") || item.unitTypeSnapshot !== item.material.unitType) {
      return `${item.material.name} has a missing or changed quoted unit. Issue a replacement quotation.`;
    }
    if (!Number.isFinite(item.quantity) || item.quantity <= 0 || (item.unitTypeSnapshot !== "METER" && !Number.isSafeInteger(item.quantity))) {
      return `${item.material.name} has an invalid quoted quantity. Pieces and boxes require positive safe integers. Issue a replacement quotation.`;
    }
  }

  if (!isStoredMoneyAmount(quotation.totalAmount) || quotation.totalAmount <= 0 ||
      roundMoney(quotation.items.reduce((sum, item) => sum + item.subtotal, 0)) !== quotation.totalAmount) {
    return "Quoted subtotals do not match the saved quotation total. Issue a replacement quotation.";
  }
  const archivedItem = quotation.items.find((item) =>
    isArchivedMaterial(item.material.availability),
  );
  if (archivedItem) {
    return `${archivedItem.material.name} is archived and cannot be sold. Restore it from inventory first.`;
  }

  return null;
}

export function quotationToCartItems(quotation: Quotation): CartItem[] {
  const event = quotation.customerEvents?.find((event) => event.id === quotation.effectiveAcceptanceId);
  const acceptedMinimums = readMinimumSnapshot(event?.minimumQuantitySnapshot);
  return quotation.items.map((item) => {
    const preview = buildQuotationItemPreview(item, quotation.calculationSnapshot, quotation.items);
    const quotedPrice =
      item.unitPriceSnapshot ?? item.material.pricePerMeter;
    return {
      ...readSaleItemOrder(item),
      quotationItemId: item.id,
      quotedSubtotal: item.subtotal,
      material: {
        ...(item.unitTypeSnapshot === "PIECE" || item.unitTypeSnapshot === "BOX" ? {
          minimumSaleQuantity: quotation.effectiveAcceptanceId
            ? acceptedMinimums?.find((group) => group.materialId === item.materialId)?.minimum ?? 1
            : item.material.minimumSaleQuantity,
          maximumSaleQuantity: quotation.effectiveAcceptanceId
            ? acceptedMinimums?.find((group) => group.materialId === item.materialId)?.maximum ?? null
            : item.material.maximumSaleQuantity,
        } : {}),
        id: item.material.id,
        name: preview.materialName,
        pricePerMeter: quotedPrice,
        unitType: item.unitTypeSnapshot ?? item.material.unitType ?? undefined,
        category: item.material.category ?? undefined,
        stockQuantity: item.material.stockQuantity ?? undefined,
        sku: preview.sku ?? null,
        fulfillmentMode: item.material.fulfillmentMode ?? undefined,
        allowedColors: item.material.allowedColors ?? [],
        availability: item.material.availability ?? undefined,
      },
      quantity: item.quantity,
      customPrice: quotedPrice,
      roofSheetRequirement: resolveQuotationRoofSheets(item, quotation.calculationSnapshot, quotation.items),
      selectedColor: item.selectedColor ?? null,
    };
  });
}

export function createPosCheckoutIdempotencyKey(): string {
  return crypto.randomUUID();
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveCheckoutAmountPaid({
  invoiceTotal,
  paymentMethod,
  paymentOption,
  amountPaid,
}: {
  invoiceTotal: number;
  paymentMethod: string;
  paymentOption: "FULL" | "DEPOSIT" | "PARTIAL";
  amountPaid: number | "";
}): number | "" {
  return paymentOption === "FULL" &&
    (paymentMethod === "GCASH" || paymentMethod === "BANK_TRANSFER")
    ? roundMoney(invoiceTotal)
    : amountPaid;
}

export function previewQuotationInitialPayment({
  invoiceTotal,
  paymentMethod,
  amountPaid,
  now = new Date(),
  paymentTerms = DEFAULT_BUSINESS_RULES,
  paymentOption = "DEPOSIT",
}: {
  invoiceTotal: number;
  paymentMethod: string;
  amountPaid: number | "";
  now?: Date;
  paymentTerms?: PaymentTerms;
  paymentOption?: "FULL" | "DEPOSIT";
}): QuotationPaymentPreview {
  const total = roundMoney(invoiceTotal);
  const minimumInitialPayment = paymentOption === "FULL"
    ? total
    : calculateMinimumInitialPayment(total, paymentTerms);
  const paymentDueAt = calculatePaymentDueAt(now, paymentTerms);
  const empty: Omit<
    QuotationPaymentPreview,
    "missingAmount" | "invalidAmount" | "belowMinimum" | "exceedsBalance"
  > = {
    invoiceTotal: total,
    minimumInitialPayment,
    amountEntered: null,
    amountApplied: 0,
    changeDue: 0,
    remainingBalance: total,
    paymentDueAt,
  };

  if (amountPaid === "") {
    return {
      ...empty,
      missingAmount: true,
      invalidAmount: false,
      belowMinimum: false,
      exceedsBalance: false,
    };
  }

  if (!Number.isFinite(amountPaid) || !Number.isFinite(roundMoney(amountPaid)) || roundMoney(amountPaid) <= 0) {
    return {
      ...empty,
      amountEntered: Number.isFinite(amountPaid) ? roundMoney(amountPaid) : null,
      missingAmount: false,
      invalidAmount: true,
      belowMinimum: false,
      exceedsBalance: false,
    };
  }

  const tendered = roundMoney(amountPaid);

  if (paymentMethod === "CASH") {
    const amountApplied = roundMoney(Math.min(tendered, total));
    return {
      ...empty,
      amountEntered: tendered,
      amountApplied,
      changeDue: roundMoney(tendered - amountApplied),
      remainingBalance: calculateRemainingBalance(total, amountApplied),
      missingAmount: false,
      invalidAmount: false,
      belowMinimum: paymentOption === "FULL"
        ? amountApplied < total
        : !meetsMinimumInitialPayment(amountApplied, total, paymentTerms),
      exceedsBalance: false,
    };
  }

  if (tendered > total) {
    return {
      ...empty,
      amountEntered: tendered,
      missingAmount: false,
      invalidAmount: false,
      belowMinimum: false,
      exceedsBalance: true,
    };
  }

  return {
    ...empty,
    amountEntered: tendered,
    amountApplied: tendered,
    changeDue: 0,
    remainingBalance: calculateRemainingBalance(total, tendered),
    missingAmount: false,
    invalidAmount: false,
    belowMinimum: paymentOption === "FULL"
      ? tendered < total
      : !meetsMinimumInitialPayment(tendered, total, paymentTerms),
    exceedsBalance: false,
  };
}

export function previewInstallmentPayment({
  remainingBalance,
  paymentMethod,
  amount,
  paymentOption = "PARTIAL",
}: {
  remainingBalance: number;
  paymentMethod: string;
  amount: number | "";
  paymentOption?: "FULL" | "PARTIAL";
}): InstallmentPaymentPreview {
  const remaining = roundMoney(remainingBalance);
  const empty: Omit<
    InstallmentPaymentPreview,
    "missingAmount" | "invalidAmount" | "exceedsBalance"
  > = {
    remainingBalance: remaining,
    amountEntered: null,
    amountApplied: 0,
    changeDue: 0,
    nextRemainingBalance: remaining,
    belowMinimum: false,
  };

  if (amount === "") {
    return {
      ...empty,
      missingAmount: true,
      invalidAmount: false,
      exceedsBalance: false,
    };
  }

  if (!Number.isFinite(amount) || !Number.isFinite(roundMoney(amount)) || roundMoney(amount) <= 0) {
    return {
      ...empty,
      amountEntered: Number.isFinite(amount) ? roundMoney(amount) : null,
      missingAmount: false,
      invalidAmount: true,
      exceedsBalance: false,
    };
  }

  const tendered = roundMoney(amount);

  if (paymentMethod === "CASH") {
    const amountApplied = roundMoney(Math.min(tendered, remaining));
    return {
      remainingBalance: remaining,
      amountEntered: tendered,
      amountApplied,
      changeDue: roundMoney(tendered - amountApplied),
      nextRemainingBalance: calculateRemainingBalance(remaining, amountApplied),
      belowMinimum: paymentOption === "FULL" && amountApplied < remaining,
      missingAmount: false,
      invalidAmount: false,
      exceedsBalance: false,
    };
  }

  if (tendered > remaining) {
    return {
      ...empty,
      amountEntered: tendered,
      missingAmount: false,
      invalidAmount: false,
      exceedsBalance: true,
    };
  }

  return {
    remainingBalance: remaining,
    amountEntered: tendered,
    amountApplied: tendered,
    changeDue: 0,
    nextRemainingBalance: calculateRemainingBalance(remaining, tendered),
    belowMinimum: paymentOption === "FULL" && tendered < remaining,
    missingAmount: false,
    invalidAmount: false,
    exceedsBalance: false,
  };
}

export function toPaymentReceiptFromCompletedSale(
  sale: CompletedSale,
  now = new Date(),
): PaymentReceipt | null {
  if (!sale.invoiceNumber) return null;

  const payment = sale.payments?.find((payment) => payment.sequence === 1);
  if (sale.payments?.length && !payment) return null;
  const totalAmount = Number(sale.totalAmount);
  const amountPaid = Number(sale.amountPaid);
  const paymentDueAt = toIsoString(sale.paymentDueAt ?? null);
  const remainingBalance =
    sale.remainingBalance ??
    calculateRemainingBalance(totalAmount, amountPaid);
  const collectionState =
    sale.collectionState ??
    deriveCollectionState({
      saleStatus: sale.status ?? "COMPLETED",
      totalAmount,
      amountPaid,
      paymentDueAt: paymentDueAt ? new Date(paymentDueAt) : null,
      now,
    });

  return {
    invoiceNumber: sale.invoiceNumber,
    paymentNumber: payment?.paymentNumber ?? "",
    documentSnapshot: resolveBusinessDocument(sale.documentSnapshot),
    paidAt: toIsoString(payment?.paidAt) ?? sale.createdAt,
    staffName: cashierLabel(payment?.recordedBy ?? sale.createdBy ?? null),
    paymentMethod: payment?.paymentMethod ?? sale.paymentMethod,
    amountApplied: Number(payment?.amountApplied ?? amountPaid),
    amountTendered: Number(
      payment?.amountTendered ?? sale.amountPaid,
    ),
    changeDue: Number(payment?.changeDue ?? sale.changeDue),
    cumulativePaid: amountPaid,
    remainingBalance,
    totalAmount,
    paymentDueAt,
    collectionState,
    customerName: sale.customerName,
  };
}

export function toPaymentReceiptFromRecordedPayment(
  payment: SalePaymentDto,
  sale: {
    documentSnapshot?: BusinessDocumentSnapshot | null;
    invoiceNumber: string;
    customerName: string;
    totalAmount: number;
    amountPaid: number;
    remainingBalance?: number;
    paymentDueAt?: string | null;
    collectionState?: SaleCollectionState;
    status?: SaleStatus;
  },
  now = new Date(),
): PaymentReceipt {
  const totalAmount = Number(sale.totalAmount);
  const amountPaid = Number(sale.amountPaid);
  const paymentDueAt = toIsoString(sale.paymentDueAt ?? null);
  const remainingBalance =
    sale.remainingBalance ??
    calculateRemainingBalance(totalAmount, amountPaid);
  const collectionState =
    sale.collectionState ??
    deriveCollectionState({
      saleStatus: sale.status ?? "COMPLETED",
      totalAmount,
      amountPaid,
      paymentDueAt: paymentDueAt ? new Date(paymentDueAt) : null,
      now,
    });

  return {
    invoiceNumber: sale.invoiceNumber,
    paymentNumber: payment.paymentNumber,
    documentSnapshot: resolveBusinessDocument(sale.documentSnapshot),
    paidAt: toIsoString(payment.paidAt) ?? payment.paidAt,
    staffName: cashierLabel(payment.recordedBy),
    paymentMethod: payment.paymentMethod,
    amountApplied: Number(payment.amountApplied),
    amountTendered: Number(payment.amountTendered),
    changeDue: Number(payment.changeDue),
    cumulativePaid: amountPaid,
    remainingBalance,
    totalAmount,
    paymentDueAt,
    collectionState,
    customerName: sale.customerName,
  };
}

export function buildSaleCheckoutPayload({
  quotationCheckoutActive,
  quotationId,
  expectedUpdatedAt,
  paymentMethod,
  amountPaid,
  fulfillment,
  deliveryFee,
  customerName,
  cart,
  idempotencyKey,
  customerPhone,
  paymentOption = "FULL",
}: {
  quotationCheckoutActive: boolean;
  quotationId: string | null;
  expectedUpdatedAt?: string;
  paymentMethod: string;
  amountPaid: number | "";
  fulfillment: SaleFulfillment;
  deliveryFee: number | "";
  customerName: string;
  cart: readonly CartItem[];
  idempotencyKey?: string;
  customerPhone?: string;
  paymentOption?: "FULL" | "DEPOSIT";
}) {
  if (quotationCheckoutActive && quotationId) {
    return {
      quotationId,
      expectedUpdatedAt,
      customerPhone,
      paymentOption,
      paymentMethod,
      amountPaid: Number(amountPaid),
      fulfillment,
      deliveryFee: fulfillment === "DELIVERY" ? Number(deliveryFee) : 0,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };
  }

  assertDirectPanelBasketLimits(cart);
  return {
    customerName,
    customerPhone,
    paymentOption,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    paymentMethod,
    amountPaid: paymentMethod === "CASH" || paymentOption === "DEPOSIT" ? Number(amountPaid) : undefined,
    fulfillment,
    deliveryFee: fulfillment === "DELIVERY" ? Number(deliveryFee) : 0,
    items: cart.map((item) => ({
      materialId: item.material.id,
      expectedUnitPrice: item.customPrice,
      expectedUnitType: item.material.unitType,
      ...(item.panelCuts ? { panelCuts: parsePanelCuts(item.panelCuts) }
        : item.roofingCuts ? { roofingCuts: item.roofingCuts } : { quantity: item.quantity }),
      selectedColor: item.selectedColor,
    })),
  };
}
