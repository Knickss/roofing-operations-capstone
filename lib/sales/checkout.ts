import { minimumQuantityIssues, quantityRevisionLabel } from "@/lib/catalog/sale-minimum";
import {
  canSellMaterialDirectly,
  supportsRoofingCuts,
  supportsDirectPanelCuts,
  isStockedMaterial,
} from "@/lib/catalog/constants";
import {
  canProcessQuotationSale,
  isApprovedQuotationStatus,
  isConvertedQuotationStatus,
} from "@/lib/quotation-types";
import { isStoredMoneyAmount, roundMoney } from "./money";
import { readSaleItemOrder, type SaleItemOrder } from "./item-order";
import { aggregateSaleStockQuantities, availableSaleStock } from "./stock-quantities";
import { parseRoofSheetSnapshot, parseRoofingCuts, roofingCutsSnapshot, MAX_ROOF_SHEET_BATCHES, type RoofingCut, type RoofSheetSnapshot } from "@/lib/roof-sheet-requirements";
import { assertDirectPanelBasketLimits, panelCutsSnapshot, parsePanelCuts, type PanelCut } from "@/lib/direct-panel-requirements";
import {
  calculateMinimumInitialPayment,
  calculatePaymentDueAt,
  meetsMinimumInitialPayment,
} from "./payment-terms";
import { SALE_PAYMENT_ERROR_CODES } from "./payment-status";
import { DEFAULT_BUSINESS_RULES, SUPPORTED_PAYMENT_METHODS, isQuotationExpired, type PaymentTerms } from "@/lib/business-settings/rules";

export const SALE_PAYMENT_METHODS = SUPPORTED_PAYMENT_METHODS;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

export const SALE_FULFILLMENTS = ["PICKUP", "DELIVERY"] as const;
export type SaleFulfillment = (typeof SALE_FULFILLMENTS)[number];

export class SaleCheckoutError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 400, code = "INVALID_CHECKOUT") {
    super(message);
    this.name = "SaleCheckoutError";
    this.status = status;
    this.code = code;
  }
}

export type DirectSaleItemInput = {
  readonly materialId: string;
  readonly quantity?: number;
  readonly roofingCuts?: readonly RoofingCut[];
  readonly panelCuts?: readonly PanelCut[];
  readonly selectedColor?: string | null;
  readonly expectedUnitPrice?: number;
  readonly expectedUnitType?: string;
};

export type DirectSaleCheckoutInput = {
  readonly mode: "DIRECT";
  readonly paymentOption: "FULL" | "DEPOSIT";
  readonly customerPhone: string | null;
  readonly idempotencyKey: string | null;
  readonly customerName: string;
  readonly paymentMethod: SalePaymentMethod;
  readonly amountPaid: number | undefined;
  readonly fulfillment: SaleFulfillment;
  readonly deliveryFee: number;
  readonly items: readonly DirectSaleItemInput[];
};

export type QuotationSaleCheckoutInput = {
  readonly mode: "QUOTATION";
  readonly quotationId: string;
  readonly expectedUpdatedAt?: string;
  readonly customerPhone: string | null;
  readonly paymentOption?: "FULL" | "DEPOSIT";
  readonly paymentMethod: SalePaymentMethod;
  readonly amountPaid: number;
  readonly idempotencyKey: string | null;
  readonly fulfillment: SaleFulfillment;
  readonly deliveryFee: number;
};

export type SaleCheckoutInput =
  | DirectSaleCheckoutInput
  | QuotationSaleCheckoutInput;

export type CheckoutMaterial = {
  readonly minimumSaleQuantity?: number | null;
  readonly maximumSaleQuantity?: number | null;
  readonly canSellDirectly?: boolean;
  readonly id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly pricePerMeter: number;
  readonly unitType: string;
  readonly category: string;
  readonly stockQuantity: number;
  readonly fulfillmentMode: string;
  readonly availability: string;
  readonly allowedColors: readonly string[];
};

export type QuotedCheckoutLine = SaleItemOrder & {
  /** Frozen subtotal loaded from the approved quotation, never the checkout request. */
  readonly subtotal: number;
  readonly nameSnapshot?: string;
  readonly skuSnapshot?: string | null;
  readonly roofSheetSnapshot?: RoofSheetSnapshot | null;
  readonly materialId: string;
  readonly quantity: number;
  readonly unitPriceSnapshot: number | null;
  readonly unitTypeSnapshot?: string | null;
  readonly selectedColor?: string | null;
  readonly material: CheckoutMaterial;
};

export type PreparedSaleLine = SaleItemOrder & {
  readonly fulfillmentModeSnapshot: "STOCKED" | "MADE_TO_ORDER";
  readonly roofSheetSnapshot?: RoofSheetSnapshot | null;
  readonly materialId: string;
  readonly quantity: number;
  readonly priceSold: number;
  readonly subtotal: number;
  readonly selectedColor: string | null;
  readonly name: string;
  readonly sku: string | null;
  readonly unitType: string;
};

export type SettledPayment = {
  readonly amountTendered: number;
  readonly amountApplied: number;
  readonly changeDue: number;
};

export type PreparedSale = {
  readonly customerPhone: string | null;
  readonly paymentTermsSnapshot: PaymentTerms;
  readonly customerName: string;
  readonly paymentMethod: SalePaymentMethod;
  readonly amountPaid: number;
  readonly amountTendered: number;
  readonly amountApplied: number;
  readonly changeDue: number;
  readonly merchandiseTotal: number;
  readonly deliveryFee: number;
  readonly fulfillment: SaleFulfillment;
  readonly totalAmount: number;
  readonly quotationId: string | null;
  readonly paymentDueAt: Date | null;
  readonly paidAt: Date;
  readonly items: readonly PreparedSaleLine[];
};

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeColor(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function normalizeSelectedColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length > 0 ? trimmed : null;
}

function requiredString(
  object: JsonObject,
  key: string,
  field: string,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new SaleCheckoutError(`"${field}" must be a nonblank string.`);
  }
  return value.trim();
}

function optionalFiniteNumber(
  object: JsonObject,
  key: string,
  field: string,
): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(object, key) || object[key] === undefined) {
    return undefined;
  }
  const value = object[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SaleCheckoutError(`"${field}" must be a finite number.`);
  }
  return value;
}

export function parseOptionalIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new SaleCheckoutError(
      "Idempotency key must be a string.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw new SaleCheckoutError(
      `Idempotency key cannot exceed ${IDEMPOTENCY_KEY_MAX_LENGTH} characters.`,
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }
  return trimmed;
}

function parsePaymentMethod(value: unknown): SalePaymentMethod {
  if (
    typeof value !== "string" ||
    !SALE_PAYMENT_METHODS.includes(value as SalePaymentMethod)
  ) {
    throw new SaleCheckoutError(
      "Payment method must be CASH, GCASH, or BANK_TRANSFER.",
    );
  }
  return value as SalePaymentMethod;
}

function parseFulfillment(value: unknown): SaleFulfillment {
  if (value === undefined || value === null || value === "") {
    return "PICKUP";
  }
  if (
    typeof value === "string" &&
    SALE_FULFILLMENTS.includes(value as SaleFulfillment)
  ) {
    return value as SaleFulfillment;
  }
  throw new SaleCheckoutError("Fulfillment must be PICKUP or DELIVERY.");
}

function parseDeliveryFee(
  object: JsonObject,
  fulfillment: SaleFulfillment,
): number {
  const fee = optionalFiniteNumber(object, "deliveryFee", "deliveryFee");
  if (fulfillment === "PICKUP") {
    if (fee !== undefined && fee !== 0) {
      throw new SaleCheckoutError(
        "Pickup orders cannot include a delivery fee.",
      );
    }
    return 0;
  }
  if (fee === undefined || fee <= 0) {
    throw new SaleCheckoutError(
      "Enter a delivery fee greater than zero.",
      400,
      "DELIVERY_FEE_REQUIRED",
    );
  }
  return roundMoney(fee);
}

function parseDirectItems(value: unknown): readonly DirectSaleItemInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new SaleCheckoutError(
      "Select at least one product before checkout.",
      400,
      "EMPTY_BASKET",
    );
  }

  if (value.length > MAX_ROOF_SHEET_BATCHES) throw new SaleCheckoutError("Too many basket lines.");
  return value.map((source, index) => {
    if (!isObject(source)) {
      throw new SaleCheckoutError(`items[${index}] must be an object.`);
    }
    const quantity = source.quantity;
    let roofingCuts: RoofingCut[] | undefined;
    let panelCuts: readonly PanelCut[] | undefined;
    if (source.panelCuts !== undefined) {
      if (source.roofingCuts !== undefined) throw new SaleCheckoutError("Panel and roofing cuts cannot be combined.");
      if (quantity !== undefined) throw new SaleCheckoutError("Panel cuts cannot include a billing quantity.");
      try { panelCuts = parsePanelCuts(source.panelCuts); }
      catch (error) { throw new SaleCheckoutError(error instanceof Error ? error.message : "Invalid panel cuts."); }
    }
    if (source.roofingCuts !== undefined) {
      if (quantity !== undefined) throw new SaleCheckoutError("Roofing cuts cannot include a billing quantity.");
      try { roofingCuts = parseRoofingCuts(source.roofingCuts); }
      catch (error) { throw new SaleCheckoutError(error instanceof Error ? error.message : "Invalid roofing cuts."); }
    }
    if (!roofingCuts && !panelCuts && (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0)) {
      throw new SaleCheckoutError(
        `items[${index}].quantity must be greater than zero.`,
      );
    }
    return {
      materialId: requiredString(source, "materialId", `items[${index}].materialId`),
      ...(source.expectedUnitType === undefined ? {} : { expectedUnitType: requiredString(source, "expectedUnitType", `items[${index}].expectedUnitType`) }),
      ...(source.expectedUnitPrice === undefined ? {} : { expectedUnitPrice: optionalFiniteNumber(source, "expectedUnitPrice", `items[${index}].expectedUnitPrice`) }),
      // Omit the new property entirely for legacy request fingerprints.
      ...(panelCuts ? { panelCuts } : roofingCuts ? { roofingCuts } : { quantity: quantity as number }),
      selectedColor: normalizeSelectedColor(source.selectedColor),
    };
  });
}

export function parseSaleCheckoutRequest(value: unknown): SaleCheckoutInput {
  if (!isObject(value)) {
    throw new SaleCheckoutError("Request body must be a JSON object.");
  }

  const hasQuotationId =
    Object.prototype.hasOwnProperty.call(value, "quotationId") &&
    value.quotationId !== undefined &&
    value.quotationId !== null &&
    value.quotationId !== "";
  const hasItems = Object.prototype.hasOwnProperty.call(value, "items");

  if (hasQuotationId && hasItems) {
    throw new SaleCheckoutError(
      "Quotation checkout cannot include a separate item list.",
      400,
      "MIXED_CHECKOUT",
    );
  }

  const paymentMethod = parsePaymentMethod(value.paymentMethod);
  const amountPaid = optionalFiniteNumber(value, "amountPaid", "amountPaid");
  const fulfillment = parseFulfillment(value.fulfillment);
  const deliveryFee = parseDeliveryFee(value, fulfillment);
  if (value.customerPhone != null && typeof value.customerPhone !== "string") throw new SaleCheckoutError("Customer phone must be text.");
  const customerPhone = typeof value.customerPhone === "string" ? value.customerPhone.trim() || null : null;
  if (customerPhone && !isValidCustomerPhone(customerPhone)) throw new SaleCheckoutError(CUSTOMER_MOBILE_ERROR);
  if (value.paymentOption != null && value.paymentOption !== "FULL" && value.paymentOption !== "DEPOSIT") throw new SaleCheckoutError("Payment option must be FULL or DEPOSIT.");

  if (hasQuotationId) {
    if (amountPaid === undefined) {
      throw new SaleCheckoutError(
        "Quotation checkout requires an explicit payment amount.",
        400,
        SALE_PAYMENT_ERROR_CODES.MISSING_QUOTATION_PAYMENT,
      );
    }
    return {
      mode: "QUOTATION",
      quotationId: requiredString(value, "quotationId", "quotationId"),
      ...(value.expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt: requiredString(value, "expectedUpdatedAt", "expectedUpdatedAt") }),
      customerPhone,
      paymentOption: value.paymentOption ?? undefined,
      paymentMethod,
      amountPaid,
      idempotencyKey: parseOptionalIdempotencyKey(value.idempotencyKey),
      fulfillment,
      deliveryFee,
    };
  }

  const paymentOption = value.paymentOption ?? "FULL";
  if (paymentOption !== "FULL" && paymentOption !== "DEPOSIT") throw new SaleCheckoutError("Payment option must be FULL or DEPOSIT.");
  if (paymentOption === "DEPOSIT" && amountPaid === undefined) throw new SaleCheckoutError("Deposits require an explicit collected amount.");
  const customerName = typeof value.customerName === "string" && value.customerName.trim() ? value.customerName.trim() : DEFAULT_CUSTOMER_NAME;
  const customerNameError = getCustomerNameError(customerName);
  if (customerNameError) throw new SaleCheckoutError(customerNameError);
  return {
    mode: "DIRECT",
    customerName,
    customerPhone,
    paymentOption,
    idempotencyKey: parseOptionalIdempotencyKey(value.idempotencyKey),
    paymentMethod,
    amountPaid,
    fulfillment,
    deliveryFee,
    items: parseDirectItems(value.items),
  };
}

function resolveSelectedColor(
  material: CheckoutMaterial,
  selectedColor: string | null,
  directSale = false,
): string | null {
  const allowedColors = material.allowedColors
    .map((color) => color.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  if (allowedColors.length === 0) {
    if (directSale && selectedColor) throw new SaleCheckoutError(`"${material.name}" does not support a color selection.`, 400, "INVALID_COLOR");
    return selectedColor;
  }

  const canonical = allowedColors.find(
    (color) => normalizeColor(color) === normalizeColor(selectedColor ?? ""),
  );
  if (!canonical) {
    throw new SaleCheckoutError(
      `Color is required for "${material.name}". Choose one of: ${allowedColors.join(", ")}.`,
      400,
      "COLOR_REQUIRED",
    );
  }
  return canonical;
}

function assertMaterialAvailable(material: CheckoutMaterial): void {
  if (material.availability !== "AVAILABLE") {
    throw new SaleCheckoutError(
      `${material.name} is unavailable and cannot be sold.`,
      400,
      "MATERIAL_UNAVAILABLE",
    );
  }
}

function assertStockAvailable(
  material: CheckoutMaterial,
  quantity: number,
  panelPrecision: boolean,
): void {
  if (!isStockedMaterial(material.fulfillmentMode)) return;
  const available = availableSaleStock(material.stockQuantity, panelPrecision);
  if (available < quantity) {
    throw new SaleCheckoutError(
      `Stock shortfall for item: "${material.name}". Requested: ${quantity}, available: ${available}.`,
      400,
      "INSUFFICIENT_STOCK",
    );
  }
}

function assertAggregatedStock(
  lines: readonly {
    readonly materialId: string;
    readonly quantity: number;
    readonly material: CheckoutMaterial;
    readonly panelRequirementSnapshot?: unknown;
    readonly unitTypeSnapshot?: string | null;
    readonly selectedColor?: string | null;
  }[],
): void {
  const materialById = new Map(lines.map((line) => [line.materialId, line.material]));
  for (const { materialId, quantity, panelPrecision } of aggregateSaleStockQuantities(lines)) {
    assertStockAvailable(materialById.get(materialId)!, quantity, panelPrecision);
  }
}

function assertPositivePrice(price: number, materialName: string): void {
  if (!Number.isFinite(price) || price <= 0) {
    throw new SaleCheckoutError(
      `${materialName} requires a positive finite unit price.`,
      400,
      "MISSING_UNIT_PRICE",
    );
  }
}

export function applyTenderToBalance(input: {
  remainingBalance: number;
  paymentMethod: SalePaymentMethod;
  amount: number;
}): SettledPayment {
  const remaining = roundMoney(input.remainingBalance);
  const amount = roundMoney(input.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new SaleCheckoutError(
      "Payment amount must be a positive number.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }

  if (input.paymentMethod === "CASH") {
    const amountApplied = roundMoney(Math.min(amount, remaining));
    if (amountApplied <= 0) {
      throw new SaleCheckoutError(
        "Payment amount must be a positive number.",
        400,
        SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
      );
    }
    return {
      amountTendered: amount,
      amountApplied,
      changeDue: roundMoney(amount - amountApplied),
    };
  }

  if (amount > remaining) {
    throw new SaleCheckoutError(
      "Payment exceeds the remaining balance.",
      400,
      SALE_PAYMENT_ERROR_CODES.PAYMENT_EXCEEDS_BALANCE,
    );
  }

  return {
    amountTendered: amount,
    amountApplied: amount,
    changeDue: 0,
  };
}

export function settleDirectPayment(
  totalAmount: number,
  paymentMethod: SalePaymentMethod,
  amountPaid: number | undefined,
): SettledPayment {
  const invoiceTotal = roundMoney(totalAmount);

  if (paymentMethod === "CASH") {
    const tendered = amountPaid ?? 0;
    if (!Number.isFinite(tendered) || tendered <= 0) {
      throw new SaleCheckoutError(
        "Payment amount must be a positive number.",
        400,
        SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
      );
    }
    if (roundMoney(tendered) < invoiceTotal) {
      throw new SaleCheckoutError(
        "Insufficient amount paid to cover the invoice total.",
        400,
        "INSUFFICIENT_PAYMENT",
      );
    }
    return applyTenderToBalance({
      remainingBalance: invoiceTotal,
      paymentMethod,
      amount: tendered,
    });
  }

  const tendered = amountPaid ?? invoiceTotal;
  if (!Number.isFinite(tendered) || tendered <= 0) {
    throw new SaleCheckoutError(
      "Payment amount must be a positive number.",
      400,
      SALE_PAYMENT_ERROR_CODES.INVALID_PAYMENT,
    );
  }
  if (roundMoney(tendered) < invoiceTotal) {
    throw new SaleCheckoutError(
      "Insufficient amount paid to cover the invoice total.",
      400,
      "INSUFFICIENT_PAYMENT",
    );
  }

  return applyTenderToBalance({
    remainingBalance: invoiceTotal,
    paymentMethod,
    amount: tendered,
  });
}

export function settleQuotationInitialPayment(
  totalAmount: number,
  paymentMethod: SalePaymentMethod,
  amountPaid: number,
  terms: PaymentTerms = DEFAULT_BUSINESS_RULES,
): SettledPayment {
  const invoiceTotal = roundMoney(totalAmount);
  const payment = applyTenderToBalance({
    remainingBalance: invoiceTotal,
    paymentMethod,
    amount: amountPaid,
  });

  if (!meetsMinimumInitialPayment(payment.amountApplied, invoiceTotal, terms)) {
    const minimum = calculateMinimumInitialPayment(invoiceTotal, terms);
    throw new SaleCheckoutError(
      `Initial payment must be at least ${terms.initialPaymentPercent}% of the invoice total (${minimum.toFixed(2)}).`,
      400,
      SALE_PAYMENT_ERROR_CODES.INITIAL_PAYMENT_BELOW_MINIMUM,
    );
  }

  return payment;
}

/** Direct sales require full settlement. Prefer settleDirectPayment for new code. */
export function settlePayment(
  totalAmount: number,
  paymentMethod: SalePaymentMethod,
  amountPaid: number | undefined,
): SettledPayment {
  return settleDirectPayment(totalAmount, paymentMethod, amountPaid);
}

function toPreparedSale(options: {
  customerPhone?: string | null;
  customerName: string;
  paymentMethod: SalePaymentMethod;
  amountPaid: number | undefined;
  quotationId: string | null;
  fulfillment?: SaleFulfillment;
  deliveryFee?: number;
  items: readonly PreparedSaleLine[];
  settlement: "DIRECT" | "QUOTATION" | "DEPOSIT";
  paymentTerms?: PaymentTerms;
  now?: Date;
}): PreparedSale {
  if (options.items.length === 0) {
    throw new SaleCheckoutError(
      "Select at least one product before checkout.",
      400,
      "EMPTY_BASKET",
    );
  }

  const fulfillment = options.fulfillment ?? "PICKUP";
  const deliveryFee =
    fulfillment === "DELIVERY" ? roundMoney(options.deliveryFee ?? 0) : 0;
  if (fulfillment === "DELIVERY" && deliveryFee <= 0) {
    throw new SaleCheckoutError(
      "Enter a delivery fee greater than zero.",
      400,
      "DELIVERY_FEE_REQUIRED",
    );
  }

  const merchandiseTotal = roundMoney(
    options.items.reduce((sum, item) => sum + item.subtotal, 0),
  );
  const totalAmount = roundMoney(merchandiseTotal + deliveryFee);
  if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > Number.MAX_SAFE_INTEGER / 100) throw new SaleCheckoutError("Invoice total is invalid or too large.");
  const paidAt = options.now ?? new Date();
  if (options.settlement !== "DIRECT" && options.amountPaid === undefined) {
    throw new SaleCheckoutError(
      "Quotation checkout requires an explicit payment amount.",
      400,
      SALE_PAYMENT_ERROR_CODES.MISSING_QUOTATION_PAYMENT,
    );
  }
  const payment =
    options.settlement !== "DIRECT"
      ? settleQuotationInitialPayment(
          totalAmount,
          options.paymentMethod,
          options.amountPaid as number,
          options.paymentTerms,
        )
      : settleDirectPayment(
          totalAmount,
          options.paymentMethod,
          options.amountPaid,
        );

  return {
    customerPhone: options.customerPhone ?? null,
    paymentTermsSnapshot: options.paymentTerms ?? DEFAULT_BUSINESS_RULES,
    customerName: options.customerName,
    paymentMethod: options.paymentMethod,
    amountPaid: payment.amountApplied,
    amountTendered: payment.amountTendered,
    amountApplied: payment.amountApplied,
    changeDue: payment.changeDue,
    merchandiseTotal,
    deliveryFee,
    fulfillment,
    totalAmount,
    quotationId: options.quotationId,
    paymentDueAt:
      options.settlement !== "DIRECT" ? calculatePaymentDueAt(paidAt, options.paymentTerms) : null,
    paidAt,
    items: options.items,
  };
}

export function prepareDirectSale(options: {
  readonly customerPhone?: string | null;
  readonly paymentOption?: "FULL" | "DEPOSIT";
  readonly paymentTerms?: PaymentTerms;
  readonly customerName: string;
  readonly paymentMethod: SalePaymentMethod;
  readonly amountPaid: number | undefined;
  readonly items: readonly DirectSaleItemInput[];
  readonly materials: readonly CheckoutMaterial[];
  readonly fulfillment?: SaleFulfillment;
  readonly deliveryFee?: number;
  readonly now?: Date;
}): PreparedSale {
  const materialById = new Map(
    options.materials.map((material) => [material.id, material] as const),
  );

  if (options.items.length > MAX_ROOF_SHEET_BATCHES) throw new SaleCheckoutError("Too many basket lines.");
  const orders = options.items.map((item) => {
    const material = materialById.get(item.materialId);
    if (!material) {
      throw new SaleCheckoutError(
        `Product reference ID [${item.materialId}] not found in records.`,
        400,
        "MATERIAL_NOT_FOUND",
      );
    }
    assertMaterialAvailable(material);
    if (!canSellMaterialDirectly(material)) {
      throw new SaleCheckoutError(
        `"${material.name}" cannot be sold at the counter.`,
        400,
        "CATEGORY_NOT_ALLOWED",
      );
    }
    if (item.expectedUnitType !== undefined && item.expectedUnitType !== material.unitType) {
      throw new SaleCheckoutError(`The unit of "${material.name}" changed. Remove this line and re-add the quantity in the current unit.`, 409, "MATERIAL_UNIT_CHANGED");
    }
    assertPositivePrice(material.pricePerMeter, material.name);
    if (item.expectedUnitPrice !== undefined && item.expectedUnitPrice !== material.pricePerMeter) {
      throw new SaleCheckoutError(`The price of "${material.name}" changed. Review the updated basket before checkout.`, 409, "PRICE_CHANGED");
    }
    const selectedColor = resolveSelectedColor(
      material,
      normalizeSelectedColor(item.selectedColor),
      true,
    );
    if ([item.quantity, item.roofingCuts, item.panelCuts].filter((value) => value !== undefined).length !== 1) {
      throw new SaleCheckoutError("Enter either a quantity, roofing cuts or panel cuts for each product.");
    }
    if (supportsDirectPanelCuts(material)) {
      if (item.panelCuts === undefined) {
        throw new SaleCheckoutError(`Enter panel counts and lengths for "${material.name}" before starting a new checkout.`, 400, "PANEL_CUTS_REQUIRED");
      }
    } else if (item.panelCuts !== undefined) {
      throw new SaleCheckoutError("This product does not support panel cuts.");
    }
    // Validate each submitted count before duplicate/color merging can hide fractions.
    if (item.quantity !== undefined && material.unitType !== "METER" && (item.quantity <= 0 || !Number.isSafeInteger(item.quantity))) {
      throw new SaleCheckoutError("Piece and box quantities must be positive safe integers.");
    }
    return { item: { ...item, selectedColor }, material };
  });

  // Resolve catalog colors before merging. Only direct panel lines use this
  // final product/color rounding convention; quoted subtotals remain frozen.
  const mergedOrders: typeof orders = [];
  const panelOrderByKey = new Map<string, number>();
  for (const order of orders) {
    if (order.item.panelCuts !== undefined) {
      const key = JSON.stringify([order.material.id, order.item.selectedColor]);
      const existingIndex = panelOrderByKey.get(key);
      if (existingIndex !== undefined) {
        const existing = mergedOrders[existingIndex];
        mergedOrders[existingIndex] = { ...existing, item: { ...existing.item,
          panelCuts: [...existing.item.panelCuts!, ...order.item.panelCuts] } };
        continue;
      }
      panelOrderByKey.set(key, mergedOrders.length);
    }
    mergedOrders.push(order);
  }
  try { assertDirectPanelBasketLimits(mergedOrders.map(({ item }) => item)); }
  catch (error) { throw new SaleCheckoutError(error instanceof Error ? error.message : "Invalid panel basket."); }

  const items = mergedOrders.map(({ item, material }): PreparedSaleLine => {
    const selectedColor = item.selectedColor;
    let panelRequirementSnapshot: PreparedSaleLine["panelRequirementSnapshot"];
    if (item.panelCuts !== undefined) {
      try { panelRequirementSnapshot = panelCutsSnapshot(material, selectedColor, item.panelCuts); }
      catch (error) { throw new SaleCheckoutError(error instanceof Error ? error.message : "Invalid panel cuts."); }
    }
    let roofSheetSnapshot: RoofSheetSnapshot | undefined;
    if (supportsRoofingCuts(material)) {
      try { roofSheetSnapshot = roofingCutsSnapshot(material.id, selectedColor, item.roofingCuts); }
      catch (error) { throw new SaleCheckoutError(error instanceof Error ? error.message : "Invalid roofing cuts."); }
    } else if (item.roofingCuts !== undefined) throw new SaleCheckoutError("This product does not support roofing cuts.");
    const quantity = panelRequirementSnapshot?.totalLinearMeters ?? roofSheetSnapshot?.totalLinearMeters ?? item.quantity;
    if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0 ||
        (material.unitType !== "METER" && !Number.isSafeInteger(quantity))) throw new SaleCheckoutError("Piece and box quantities must be positive safe integers.");

    return {
      fulfillmentModeSnapshot: material.fulfillmentMode === "MADE_TO_ORDER" ? "MADE_TO_ORDER" : "STOCKED",
      roofSheetSnapshot,
      ...(panelRequirementSnapshot ? { panelRequirementSnapshot } : {}),
      materialId: material.id,
      quantity,
      priceSold: material.pricePerMeter,
      subtotal: roundMoney(quantity * material.pricePerMeter),
      selectedColor,
      name: material.name,
      sku: material.sku,
      unitType: material.unitType,
    };
  });

  if (options.fulfillment === "DELIVERY" || options.paymentOption === "DEPOSIT" || items.some((item) => item.fulfillmentModeSnapshot === "MADE_TO_ORDER")) {
    if (!options.customerName.trim() || options.customerName.trim().toLowerCase() === "walk-in customer" || !isValidCustomerPhone(options.customerPhone)) {
      throw new SaleCheckoutError(`A customer name and mobile number are required for deliveries, deposits, and supplier orders. ${CUSTOMER_MOBILE_ERROR}`, 400, "CUSTOMER_REQUIRED");
    }
  }

  const minimumIssues = minimumQuantityIssues(items, options.materials);
  if (minimumIssues.length) throw new SaleCheckoutError(minimumIssues.map((issue) => issue.message).join(" "), 409, minimumIssues[0].code);
  assertAggregatedStock(
    items.map((item) => ({
      materialId: item.materialId,
      quantity: item.quantity,
      panelRequirementSnapshot: item.panelRequirementSnapshot,
      unitTypeSnapshot: item.unitType,
      selectedColor: item.selectedColor,
      material: materialById.get(item.materialId)!,
    })),
  );

  return toPreparedSale({
    customerPhone: options.customerPhone,
    paymentTerms: options.paymentTerms,
    customerName: options.customerName,
    paymentMethod: options.paymentMethod,
    amountPaid: options.amountPaid,
    quotationId: null,
    fulfillment: options.fulfillment,
    deliveryFee: options.deliveryFee,
    items,
    settlement: options.paymentOption === "DEPOSIT" ? "DEPOSIT" : "DIRECT",
    now: options.now,
  });
}

export function assertQuotationConvertible(quotation: import("@/lib/quotations/revision-state").RevisionState & {
  readonly effectiveAcceptanceId?: string | null;
  readonly supersededById?: string | null;
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
  readonly validUntil?: Date | string | null;
  readonly now?: Date;
}): void {
  if (isQuotationExpired(quotation, quotation.now)) {
    throw new SaleCheckoutError("This quotation has expired. Issue a new quotation before checkout.", 409, "QUOTATION_EXPIRED");
  }
  if (quotation.archivedAt != null) {
    throw new SaleCheckoutError(
      "Archived quotations cannot be processed as a sale. Restore the quotation first.",
      409,
      "QUOTATION_ARCHIVED",
    );
  }
  if (quotation.sale || isConvertedQuotationStatus(quotation.status)) {
    throw new SaleCheckoutError(
      "This quotation has already been converted to a sale.",
      409,
      "QUOTATION_ALREADY_CONVERTED",
    );
  }
  if (quotation.activeRevision || quotation.revisionDrafts?.length || quotation.revisions?.length) {
    throw new SaleCheckoutError("This quotation is on hold while a revision is in progress. Resume or cancel the revision before checkout.", 409, "QUOTATION_UNDER_REVISION");
  }
  if (!isApprovedQuotationStatus(quotation.status)) {
    throw new SaleCheckoutError(
      "Only accepted quotations can be processed as a sale.",
      409,
      "QUOTATION_NOT_APPROVED",
    );
  }
  if (!canProcessQuotationSale(quotation)) {
    throw new SaleCheckoutError(quotation.supersededById ? "This quotation was superseded by an accepted replacement." :
      "Customer acceptance not recorded. Record the customer's acceptance in Quotations before checkout.", 409, "QUOTATION_ACCEPTANCE_REQUIRED");
  }
}

export function prepareQuotationSale(options: {
  readonly activeRevision?: import("@/lib/quotations/revision-state").ActiveRevision | null;
  readonly effectiveAcceptanceId?: string | null;
  readonly supersededById?: string | null;
  readonly quotedTotalAmount: number;
  readonly clientName: string;
  readonly customerPhone?: string | null;
  readonly paymentOption?: "FULL" | "DEPOSIT";
  readonly quotationId: string;
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
  readonly validUntil?: Date | string | null;
  readonly paymentTerms?: PaymentTerms;
  readonly paymentMethod: SalePaymentMethod;
  readonly amountPaid: number;
  readonly lines: readonly QuotedCheckoutLine[];
  readonly fulfillment?: SaleFulfillment;
  readonly deliveryFee?: number;
  readonly now?: Date;
}): PreparedSale {
  if (!options.effectiveAcceptanceId) {
    const materials = [...new Map(options.lines.map((line) => [line.material.id, line.material])).values()];
    const minimumIssues = minimumQuantityIssues(options.lines, materials);
    if (minimumIssues.length) throw new SaleCheckoutError(`${quantityRevisionLabel(minimumIssues)}. ${minimumIssues.map((issue) => issue.message).join(" ")}`, 409, minimumIssues[0].code);
  }
  assertQuotationConvertible(options);

  const items = options.lines.map((line): PreparedSaleLine => {
    const material = line.material;
    assertMaterialAvailable(material);
    const unitPrice = line.unitPriceSnapshot;
    if (unitPrice === null || unitPrice === undefined) {
      throw new SaleCheckoutError(
        `"${material.name}" is missing a quoted unit price and cannot be converted.`,
        400,
        "MISSING_UNIT_PRICE",
      );
    }
    assertPositivePrice(unitPrice, material.name);
    if (!["METER", "PIECE", "BOX"].includes(line.unitTypeSnapshot ?? "") || line.unitTypeSnapshot !== material.unitType) {
      throw new SaleCheckoutError(`"${material.name}" has a missing or changed quoted unit. Issue a replacement quotation.`, 409, "QUOTATION_UNIT_MISMATCH");
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0 ||
        (line.unitTypeSnapshot !== "METER" && !Number.isSafeInteger(line.quantity))) {
      throw new SaleCheckoutError(
        `"${material.name}" has an invalid quoted quantity. Pieces and boxes require positive safe integers; issue a replacement quotation.`,
        409, "INVALID_QUOTED_QUANTITY",
      );
    }
    if (!isStoredMoneyAmount(line.subtotal)) {
      throw new SaleCheckoutError(`"${material.name}" has an invalid quoted subtotal. Issue a replacement quotation.`, 409, "INVALID_QUOTED_AMOUNT");
    }
    const selectedColor = resolveSelectedColor(
      material,
      normalizeSelectedColor(line.selectedColor),
    );
    const order = readSaleItemOrder(line);
    if ((line.panelRequirementSnapshot != null && !order.panelRequirementSnapshot) ||
        (line.commercialSourceSnapshot != null && !order.commercialSourceSnapshot) || order.panelDetailsMissing ||
        (order.commercialSourceSnapshot?.source === "SPANDREL_MOULDING" && line.unitTypeSnapshot !== "PIECE")) {
      throw new SaleCheckoutError(`"${material.name}" has invalid saved order details. Issue a replacement quotation.`, 409, "INVALID_QUOTED_ORDER");
    }

    return {
      fulfillmentModeSnapshot: material.fulfillmentMode === "MADE_TO_ORDER" ? "MADE_TO_ORDER" : "STOCKED",
      materialId: material.id,
      quantity: line.quantity,
      priceSold: unitPrice,
      // Takeoffs were rounded independently before merging when quoted.
      subtotal: line.subtotal,
      selectedColor,
      name: line.nameSnapshot ?? material.name,
      sku: line.skuSnapshot !== undefined ? line.skuSnapshot : material.sku,
      unitType: line.unitTypeSnapshot?.trim() || material.unitType,
      ...order,
      roofSheetSnapshot: parseRoofSheetSnapshot(line.roofSheetSnapshot, {
        ...line, selectedColor, unitTypeSnapshot: line.unitTypeSnapshot?.trim() || material.unitType,
      }),
    };
  });

  if (!isStoredMoneyAmount(options.quotedTotalAmount) || options.quotedTotalAmount <= 0 ||
      roundMoney(items.reduce((sum, item) => sum + item.subtotal, 0)) !== options.quotedTotalAmount) {
    throw new SaleCheckoutError("Quoted subtotals do not match the saved quotation total. Issue a replacement quotation.", 409, "INVALID_QUOTED_AMOUNT");
  }
  assertAggregatedStock(options.lines);

  const prepared = toPreparedSale({
    customerPhone: options.customerPhone,
    customerName: options.clientName,
    paymentMethod: options.paymentMethod,
    amountPaid: options.amountPaid,
    quotationId: options.quotationId,
    fulfillment: options.fulfillment,
    deliveryFee: options.deliveryFee,
    items,
    settlement: options.paymentOption === "FULL" ? "DIRECT" : "QUOTATION",
    paymentTerms: options.paymentTerms,
    now: options.now,
  });
  if (options.customerPhone && !isValidCustomerPhone(options.customerPhone)) {
    throw new SaleCheckoutError(CUSTOMER_MOBILE_ERROR);
  }
  // Requests predating paymentOption still identify deposits by the balance.
  const requiresCustomer = options.fulfillment === "DELIVERY" || options.paymentOption === "DEPOSIT" || prepared.amountApplied < prepared.totalAmount ||
    items.some((item) => item.fulfillmentModeSnapshot === "MADE_TO_ORDER");
  if (requiresCustomer && (!options.clientName.trim() || options.clientName.trim().toLowerCase() === "walk-in customer" || !isValidCustomerPhone(options.customerPhone))) {
    throw new SaleCheckoutError(`A customer name and mobile number are required for deliveries, deposits, and supplier orders. ${CUSTOMER_MOBILE_ERROR}`, 400, "CUSTOMER_REQUIRED");
  }
  return prepared;
}

export function generateInvoiceNumber(now = new Date()): string {
  const timestamp = now.toISOString().slice(0, 10).replace(/-/g, "");
  const uniqueSalt = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `INV-${timestamp}-${uniqueSalt}`;
}

export const DEFAULT_CUSTOMER_NAME = "Walk-in Customer";
export const MAX_CUSTOMER_NAME_LENGTH = 200;

export function getCustomerNameError(value: string, required = false): string | null {
  const name = value.trim();
  if (name.length > MAX_CUSTOMER_NAME_LENGTH || /[\u0000-\u001f\u007f]/u.test(name)) {
    return `Customer name must be at most ${MAX_CUSTOMER_NAME_LENGTH} characters without control characters.`;
  }
  if (required && (!name || name.toLowerCase() === DEFAULT_CUSTOMER_NAME.toLowerCase())) {
    return "Enter a customer name other than Walk-in Customer.";
  }
  return null;
}

export const CUSTOMER_MOBILE_ERROR = "Enter an 11-digit mobile number starting with 09 (e.g. 09123456789).";

export function isValidCustomerPhone(value: string | null | undefined): boolean {
  return typeof value === "string" && /^09\d{9}$/.test(value.trim());
}
