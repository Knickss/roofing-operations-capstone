import { DEFAULT_BUSINESS_SETTINGS } from "@/lib/business-settings/types";
import { resolvePaymentTerms } from "@/lib/business-settings/rules";
import { formatStockUnitLabel } from "@/lib/catalog/constants";
import { formatEstimatorDecimal } from "@/lib/formatters";
import { formatPanelRequirement, formatPanelRequirementBatch } from "@/lib/panel-requirements";
import { buildQuotationItemPreview } from "@/lib/quotation-preview";
import { splitQuotationItems, type Quotation, type QuotationItem } from "@/lib/quotation-types";
import { formatBillingUnit, formatRoofSheetBatch, formatRoofSheetRequirement } from "@/lib/roof-sheet-requirements";

/** Customer-facing ordering evidence only; calculation/cutting-plan audit stays internal. */
export interface QuotationDocumentItem {
  readonly id: string;
  readonly materialName: string;
  readonly sku: string | null;
  readonly selectedColor: string | null;
  readonly sourceLabel: string;
  readonly quantityText: string;
  readonly billingQuantityText: string | null;
  readonly evidenceText: string | null;
  readonly unitPrice: number;
  readonly billingUnit: string;
  readonly subtotal: number;
  readonly batches: readonly { readonly id: string; readonly text: string }[];
  readonly mouldingLabels: readonly string[];
}

export function buildQuotationDocumentItem(item: QuotationItem, quotation: Quotation): QuotationDocumentItem {
  const preview = buildQuotationItemPreview(item, quotation.calculationSnapshot, quotation.items);
  const panel = preview.panelRequirement ? formatPanelRequirement(preview.panelRequirement) : null;
  const roof = preview.roofRequirement ? formatRoofSheetRequirement(preview.roofRequirement, item.quantity) : null;
  const missingPanelBilling = preview.panelDetailsMissing
    ? `${formatEstimatorDecimal(item.quantity)} ${formatBillingUnit(preview.unit, item.quantity)} billed` : null;
  return {
    id: item.id,
    materialName: preview.materialName,
    sku: preview.sku ?? null,
    selectedColor: item.selectedColor ?? null,
    sourceLabel: preview.sourceLabel,
    quantityText: panel?.physicalQuantityText ?? missingPanelBilling ?? roof?.physicalQuantityText ?? roof?.billingQuantityText ??
      `${formatEstimatorDecimal(item.quantity)} ${formatStockUnitLabel(preview.unit, item.quantity)}`,
    billingQuantityText: panel?.billingQuantityText ?? (roof?.physicalQuantityText ? roof.billingQuantityText : null),
    evidenceText: preview.panelDetailsMissing ? "Panel details not recorded" : roof?.evidenceText ?? null,
    unitPrice: preview.unitPrice,
    billingUnit: formatBillingUnit(preview.unit),
    subtotal: item.subtotal,
    batches: preview.panelRequirement?.batches.map((batch) => ({
      id: batch.sourceTakeoffId,
      text: `${batch.sourceTakeoffLabel}: ${formatPanelRequirementBatch(batch)} each; ${formatEstimatorDecimal(batch.totalLinearMeters)} ${formatBillingUnit("METER", batch.totalLinearMeters)} billed`,
    })) ?? roof?.batches.map((batch) => ({ id: batch.sourceRoofId,
      text: `${batch.sourceRoofLabel}: ${formatRoofSheetBatch(batch)}` })) ?? [],
    mouldingLabels: preview.mouldingLabels,
  };
}

export function buildQuotationDocumentItems(quotation: Quotation) {
  const { calculatedItems, addOnItems } = splitQuotationItems(quotation);
  return {
    calculatedItems: calculatedItems.map((item) => buildQuotationDocumentItem(item, quotation)),
    addOnItems: addOnItems.map((item) => buildQuotationDocumentItem(item, quotation)),
  };
}

export function formatQuotationPaymentTerms(quotation: Pick<Quotation, "paymentTermsSnapshot">): string | null {
  if (!quotation.paymentTermsSnapshot) return null;
  const { initialPaymentPercent, balanceDueDays } = resolvePaymentTerms(quotation.paymentTermsSnapshot);
  return `Payment terms: Minimum ${initialPaymentPercent}% downpayment. Balance payable within ${balanceDueDays} ${balanceDueDays === 1 ? "day" : "days"} after the first payment.`;
}

const MANILA_TIME_ZONE = "Asia/Manila";

export const QUOTATION_ISSUER = {
  legalName: DEFAULT_BUSINESS_SETTINGS.legalName,
  tradeName: DEFAULT_BUSINESS_SETTINGS.tradeName,
  tagline: DEFAULT_BUSINESS_SETTINGS.tagline,
  addressLines: DEFAULT_BUSINESS_SETTINGS.addressLines as readonly string[],
  phone: DEFAULT_BUSINESS_SETTINGS.phone || null,
  email: DEFAULT_BUSINESS_SETTINGS.email || null,
  taxId: DEFAULT_BUSINESS_SETTINGS.taxId || null,
};

export function formatQuotationNumber(quotation: {
  readonly id: string;
  readonly createdAt: string;
}): string {
  const ymd = formatManilaYmd(quotation.createdAt);
  const suffix =
    quotation.id.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() ||
    "0000";
  return `QT-${ymd}-${suffix}`;
}

export function formatQuotationDocumentDate(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-PH", {
    timeZone: MANILA_TIME_ZONE,
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function quotationIssuerContactLines(
  issuer = QUOTATION_ISSUER,
): readonly string[] {
  const lines = [...issuer.addressLines];
  if (issuer.phone?.trim()) lines.push(issuer.phone.trim());
  if (issuer.email?.trim()) lines.push(issuer.email.trim());
  if (issuer.taxId?.trim()) lines.push(`TIN ${issuer.taxId.trim()}`);
  return lines;
}

export const QUOTATION_TERMS = DEFAULT_BUSINESS_SETTINGS.quotationTerms;

export function formatQuotationPdfFileName(quotation: {
  readonly id: string;
  readonly createdAt: string;
  readonly clientName: string;
}): string {
  const client =
    quotation.clientName
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^\w.-]/g, "") || "quotation";
  return `${formatQuotationNumber(quotation)}-${client}.pdf`;
}

function formatManilaYmd(value: string | Date): string {
  const { year, month, day } = manilaDateParts(value);
  return `${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}`;
}

function manilaDateParts(value: string | Date): {
  year: number;
  month: number;
  day: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: MANILA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const lookup = Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
  };
}
