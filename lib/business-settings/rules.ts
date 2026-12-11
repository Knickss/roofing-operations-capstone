import type { RoofLengthMode } from "@/lib/estimator/types";
import type { QuotationLifecycleView } from "@/lib/quotation-types";

export const SUPPORTED_PAYMENT_METHODS = ["CASH", "GCASH", "BANK_TRANSFER"] as const;
export type AcceptedPaymentMethod = (typeof SUPPORTED_PAYMENT_METHODS)[number];

export type PaymentTerms = {
  initialPaymentPercent: number;
  balanceDueDays: number;
};

export type BusinessRules = PaymentTerms & {
  acceptedPaymentMethods: AcceptedPaymentMethod[];
  defaultDeliveryFee: number;
  quotationValidityDays: number;
  defaultLowStockLevel: number;
  // Legacy persistence/audit fields; application workflow reads UserPreferences.
  estimatorPitchDegrees: number;
  estimatorLengthMode: RoofLengthMode;
  estimatorRedirectToDrafts: boolean;
  quotationsDefaultTab: QuotationLifecycleView;
  posQuotationsDefaultTab: "approved" | "outstanding";
};

export const DEFAULT_BUSINESS_RULES: BusinessRules = {
  initialPaymentPercent: 25,
  balanceDueDays: 30,
  acceptedPaymentMethods: [...SUPPORTED_PAYMENT_METHODS],
  defaultDeliveryFee: 0,
  quotationValidityDays: 0,
  defaultLowStockLevel: 10,
  estimatorPitchDegrees: 15,
  estimatorLengthMode: "HORIZONTAL_RUN",
  estimatorRedirectToDrafts: false,
  quotationsDefaultTab: "active",
  posQuotationsDefaultTab: "approved",
};

export class BusinessRuleValidationError extends Error {
  constructor(message: string, readonly field: string) { super(message); }
}

function number(value: unknown, field: string, minimum: number, maximum: number, integer = false): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum ||
      (integer && !Number.isSafeInteger(value))) {
    throw new BusinessRuleValidationError(`Enter ${integer ? "a whole number" : "a number"} from ${minimum} to ${maximum}.`, field);
  }
  return value;
}

function decimal(value: unknown, field: string, minimum: number, maximum: number): number {
  const result = number(value, field, minimum, maximum);
  if (Math.abs(result * 100 - Math.round(result * 100)) > 0.000001) {
    throw new BusinessRuleValidationError("Use at most two decimal places.", field);
  }
  return result;
}

export function parseBusinessRules(value: unknown): BusinessRules {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new BusinessRuleValidationError("Enter the business operating defaults.", "operatingDefaults");
  }
  const rules = value as Record<string, unknown>;
  if (Object.keys(rules).some((key) => !Object.hasOwn(DEFAULT_BUSINESS_RULES, key))) {
    throw new BusinessRuleValidationError("Unsupported operating default.", "operatingDefaults");
  }
  const methods = rules.acceptedPaymentMethods;
  if (!Array.isArray(methods) || methods.length < 1 || methods.length > 3 ||
      new Set(methods).size !== methods.length || methods.some((method) => !SUPPORTED_PAYMENT_METHODS.includes(method))) {
    throw new BusinessRuleValidationError("Choose at least one supported payment method without duplicates.", "acceptedPaymentMethods");
  }
  if (rules.estimatorLengthMode !== "HORIZONTAL_RUN" && rules.estimatorLengthMode !== "SLOPE_LENGTH") {
    throw new BusinessRuleValidationError("Choose horizontal run or slope length.", "estimatorLengthMode");
  }
  // Settings saved before navigation defaults were introduced keep their behavior.
  const estimatorRedirectToDrafts = rules.estimatorRedirectToDrafts === undefined ? DEFAULT_BUSINESS_RULES.estimatorRedirectToDrafts : rules.estimatorRedirectToDrafts;
  const quotationsDefaultTab = rules.quotationsDefaultTab === undefined ? DEFAULT_BUSINESS_RULES.quotationsDefaultTab : rules.quotationsDefaultTab;
  const posQuotationsDefaultTab = rules.posQuotationsDefaultTab === undefined ? DEFAULT_BUSINESS_RULES.posQuotationsDefaultTab : rules.posQuotationsDefaultTab;
  if (typeof estimatorRedirectToDrafts !== "boolean") {
    throw new BusinessRuleValidationError("Choose whether to open Drafts after saving an estimate.", "estimatorRedirectToDrafts");
  }
  if (quotationsDefaultTab !== "drafts" && quotationsDefaultTab !== "active" && quotationsDefaultTab !== "sold" && quotationsDefaultTab !== "rejected" && quotationsDefaultTab !== "archived") {
    throw new BusinessRuleValidationError("Choose a supported Quotations tab.", "quotationsDefaultTab");
  }
  if (posQuotationsDefaultTab !== "approved" && posQuotationsDefaultTab !== "outstanding") {
    throw new BusinessRuleValidationError("Choose Accepted quotations or Outstanding balances.", "posQuotationsDefaultTab");
  }
  return {
    initialPaymentPercent: decimal(rules.initialPaymentPercent, "initialPaymentPercent", 0.01, 100),
    balanceDueDays: number(rules.balanceDueDays, "balanceDueDays", 1, 3650, true),
    acceptedPaymentMethods: SUPPORTED_PAYMENT_METHODS.filter((method) => methods.includes(method)),
    defaultDeliveryFee: decimal(rules.defaultDeliveryFee, "defaultDeliveryFee", 0, 1000000),
    quotationValidityDays: number(rules.quotationValidityDays, "quotationValidityDays", 0, 3650, true),
    defaultLowStockLevel: number(rules.defaultLowStockLevel, "defaultLowStockLevel", 0, 1000000),
    estimatorPitchDegrees: number(rules.estimatorPitchDegrees, "estimatorPitchDegrees", 0, 88.99),
    estimatorLengthMode: rules.estimatorLengthMode,
    estimatorRedirectToDrafts,
    quotationsDefaultTab,
    posQuotationsDefaultTab,
  };
}

export function resolveBusinessRules(value: unknown): BusinessRules {
  return parseBusinessRules(value ?? DEFAULT_BUSINESS_RULES);
}

export function capturePaymentTerms(rules: PaymentTerms) {
  return { version: 1 as const, initialPaymentPercent: rules.initialPaymentPercent, balanceDueDays: rules.balanceDueDays };
}

export function resolvePaymentTerms(value: unknown): PaymentTerms {
  // Quotations issued before configurable rules keep the original agreement.
  if (value == null) return capturePaymentTerms(DEFAULT_BUSINESS_RULES);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid saved payment terms.");
  const terms = value as Record<string, unknown>;
  if (terms.version !== 1) throw new Error("Unsupported saved payment terms.");
  return {
    initialPaymentPercent: decimal(terms.initialPaymentPercent, "initialPaymentPercent", 0.01, 100),
    balanceDueDays: number(terms.balanceDueDays, "balanceDueDays", 1, 3650, true),
  };
}

export function quotationValidUntil(issuedAt: Date, days: number): Date | null {
  return days === 0 ? null : new Date(issuedAt.getTime() + days * 86400000);
}

export function isQuotationExpired(quotation: { validUntil?: Date | string | null }, now = new Date()): boolean {
  if (!quotation.validUntil) return false;
  const expiry = new Date(quotation.validUntil).getTime();
  return !Number.isFinite(expiry) || now.getTime() >= expiry;
}
