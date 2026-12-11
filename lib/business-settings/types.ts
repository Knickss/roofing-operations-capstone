import { DEFAULT_BUSINESS_RULES, type BusinessRules } from "./rules";

export type BusinessDocumentValues = {
  legalName: string;
  tradeName: string;
  tagline: string;
  addressLines: string[];
  phone: string;
  email: string;
  taxId: string;
  logoDataUrl: string | null;
  quotationTerms: string[];
  paymentInstructions: string;
  receiptFooter: string;
};

export type BusinessSettingsValues = BusinessDocumentValues & { operatingDefaults: BusinessRules };
export type EditableBusinessSettings = Pick<BusinessSettingsValues,
  "addressLines" | "phone" | "email" | "quotationTerms" | "paymentInstructions" | "receiptFooter" | "operatingDefaults">;

export type BusinessSettingsDto = BusinessSettingsValues & {
  version: number;
  updatedAt: string | null;
};

export type BusinessDocumentSnapshot = BusinessDocumentValues & { version: 1 };

// Historical fallback: never substitute today's settings into an old document.
export const DEFAULT_BUSINESS_SETTINGS: BusinessSettingsValues = {
  legalName: "Demo Roofing Supply",
  tradeName: "Roofing Operations",
  tagline: "Roofing materials and accessories",
  addressLines: [],
  phone: "",
  email: "",
  taxId: "",
  logoDataUrl: null,
  quotationTerms: [
    "Prices are in Philippine Pesos (PHP) and cover materials only. Delivery, installation, and labor are not included unless listed as line items above.",
    "Quantities estimated from roof measurements are subject to site verification. Actual billed quantities may differ.",
    "This document is a price quotation, not a sales invoice. Payment terms will be arranged upon confirmation.",
  ],
  paymentInstructions: "",
  receiptFooter: "",
  operatingDefaults: DEFAULT_BUSINESS_RULES,
};

export const BUSINESS_SETTINGS_LIMITS = {
  legalName: 200, tradeName: 200, tagline: 200, phone: 50, email: 254, taxId: 50,
  addressLines: 6, addressLine: 100, quotationTerms: 8, quotationTerm: 600,
  paymentInstructions: 2000, receiptFooter: 500, logoBytes: 200 * 1024,
} as const;

export function createBusinessDocumentSnapshot(values: BusinessDocumentValues): BusinessDocumentSnapshot {
  const { legalName, tradeName, tagline, phone, email, taxId, logoDataUrl, paymentInstructions, receiptFooter } = values;
  return { legalName, tradeName, tagline, phone, email, taxId, logoDataUrl, paymentInstructions, receiptFooter,
    addressLines: [...values.addressLines], quotationTerms: [...values.quotationTerms], version: 1 };
}

export function resolveBusinessDocument(value: unknown): BusinessDocumentSnapshot {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (record.version === 1 &&
        ["legalName", "tradeName", "tagline", "phone", "email", "taxId", "paymentInstructions", "receiptFooter"].every((key) => typeof record[key] === "string") &&
        (record.logoDataUrl === null || (typeof record.logoDataUrl === "string" && /^data:image\/(png|jpeg);base64,/.test(record.logoDataUrl))) &&
        Array.isArray(record.addressLines) && record.addressLines.every((line) => typeof line === "string") &&
        Array.isArray(record.quotationTerms) && record.quotationTerms.every((line) => typeof line === "string")) {
      return createBusinessDocumentSnapshot(record as BusinessDocumentValues);
    }
  }
  return createBusinessDocumentSnapshot(DEFAULT_BUSINESS_SETTINGS);
}

export function businessContactLines(values: BusinessDocumentValues): string[] {
  return [...values.addressLines, values.phone, values.email, values.taxId ? `TIN ${values.taxId}` : ""].filter(Boolean);
}
