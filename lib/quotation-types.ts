import type {
  CalculationSnapshot,
  CommercialLine,
  CommercialLineSource,
  RoofLengthMode,
} from "@/lib/estimator/types";
import type { SaleCollectionState } from "@/lib/sales/payment-status";
import type { SaleStatus } from "@/lib/sales/types";
import type { BusinessDocumentSnapshot } from "@/lib/business-settings/types";
import type { RoofSheetSnapshot } from "@/lib/roof-sheet-requirements";
import { activeRevision, type ActiveRevision, type RevisionState } from "@/lib/quotations/revision-state";
import type { PanelRequirementSnapshot } from "@/lib/panel-requirements";
import { isCommercialLineSource, parseCommercialSourceSnapshot, type CommercialSourceSnapshot } from "@/lib/estimator/commercial-source";
import { normalizeRoofColor } from "@/lib/roof-sheet-requirements";
import { parsePanelRequirementSnapshot } from "@/lib/panel-requirements";
import { isQuotationExpired, type PaymentTerms } from "@/lib/business-settings/rules";

export interface QuotationMaterial {
  id: string;
  name: string;
  minimumSaleQuantity?: number | null;
  maximumSaleQuantity?: number | null;
  pricePerMeter: number;
  effectiveCoverage?: number | null;
  unitType?: string | null;
  sku?: string | null;
  availability?: string | null;
  allowedColors?: string[] | null;
  category?: string | null;
  stockQuantity?: number | null;
  fulfillmentMode?: string | null;
}

export interface QuotationItem {
  minimumSaleQuantitySnapshot?: number | null;
  maximumSaleQuantitySnapshot?: number | null;
  fulfillmentModeSnapshot?: string | null;
  roofSheetSnapshot?: RoofSheetSnapshot | null;
  panelRequirementSnapshot?: PanelRequirementSnapshot | null;
  commercialSourceSnapshot?: CommercialSourceSnapshot | null;
  id: string;
  materialId: string;
  quantity: number;
  subtotal: number;
  unitPriceSnapshot?: number | null;
  unitTypeSnapshot?: string | null;
  selectedColor?: string | null;
  material: QuotationMaterial;
}

export interface QuotationSaleRef {
  id: string;
  invoiceNumber: string;
  createdAt: string;
  status: SaleStatus;
  totalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentDueAt: string | null;
  collectionState: SaleCollectionState;
}

export interface Quotation {
  activeRevision?: ActiveRevision | null;
  revisionOf?: { id: string; createdAt: string } | null;
  minimumQuantityIssue?: string | null;
  effectiveAcceptanceId?: string | null;
  customerPresentedAt?: string | null;
  supersededById?: string | null;
  revisionOfId?: string | null;
  customerEvents?: import("@/lib/quotations/customer-decision").CustomerEvent[];
  id: string;
  clientName: string;
  clientPhone?: string | null;
  totalAmount: number;
  status: string;
  roofLength: number;
  roofWidth: number;
  pitchDegrees: number;
  gutterRun: number;
  roofLengthMode?: RoofLengthMode | null;
  calculationSnapshot?: CalculationSnapshot | null;
  documentSnapshot?: BusinessDocumentSnapshot | null;
  validUntil?: string | null;
  isExpired?: boolean;
  paymentTermsSnapshot?: (PaymentTerms & { version: 1 }) | null;
  archivedAt?: string | null;
  archivedByUserId?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
  items: QuotationItem[];
  sale?: QuotationSaleRef | null;
}

/** Fields needed by lifecycle tables and actions; document details load on demand. */
export type QuotationListItem = Pick<Quotation,
  "id" | "clientName" | "totalAmount" | "status" | "validUntil" | "isExpired" |
  "archivedAt" | "createdAt" | "updatedAt" | "sale" | "effectiveAcceptanceId" | "customerPresentedAt" | "supersededById" | "revisionOfId" | "minimumQuantityIssue" | "activeRevision" | "revisionOf"
> & { itemCount: number };

export const QUOTATION_STATUS = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CONVERTED: "Converted to Sale",
} as const;

export const LEGACY_QUOTATION_STATUS = {
  DRAFT: "Draft",
} as const;

export const QUOTATION_LIFECYCLE_VIEWS = [
  "drafts",
  "active",
  "sold",
  "rejected",
  "archived",
] as const;

export type QuotationLifecycleView = (typeof QUOTATION_LIFECYCLE_VIEWS)[number];

export type IssuedQuotationView = Exclude<QuotationLifecycleView, "drafts">;

export type QuotationDraftActor = {
  displayName: string | null;
};

export function quotationStaffLabel(
  actor?: QuotationDraftActor | null,
): string {
  return actor?.displayName?.trim() || "Unknown staff member";
}

export type EditableQuotationStatus =
  | typeof QUOTATION_STATUS.PENDING
  | typeof QUOTATION_STATUS.APPROVED
  | typeof QUOTATION_STATUS.REJECTED;

const EDITABLE_QUOTATION_STATUSES: readonly EditableQuotationStatus[] = [
  QUOTATION_STATUS.PENDING,
  QUOTATION_STATUS.APPROVED,
  QUOTATION_STATUS.REJECTED,
];

const ACTIVE_QUOTATION_STATUSES = [
  QUOTATION_STATUS.PENDING,
  QUOTATION_STATUS.APPROVED,
] as const;

export function normalizeQuotationStatus(status: string): string {
  return status.trim().toLowerCase();
}

export function isApprovedQuotationStatus(status: string): boolean {
  return normalizeQuotationStatus(status) === "approved";
}

export function isConvertedQuotationStatus(status: string): boolean {
  return normalizeQuotationStatus(status) === "converted to sale";
}

export function isRejectedQuotationStatus(status: string): boolean {
  return normalizeQuotationStatus(status) === "rejected";
}

export function canonicalizeEditableQuotationStatus(
  status: string,
): EditableQuotationStatus | null {
  const normalized = normalizeQuotationStatus(status);
  return (
    EDITABLE_QUOTATION_STATUSES.find(
      (value) => value.toLowerCase() === normalized,
    ) ?? null
  );
}

export function isLegacyDraftQuotationStatus(status: string): boolean {
  return normalizeQuotationStatus(status) === "draft";
}

export function normalizeIssuedQuotationStatus(status: string): string {
  return isLegacyDraftQuotationStatus(status)
    ? QUOTATION_STATUS.PENDING
    : status.trim();
}

export function isActiveQuotationStatus(status: string): boolean {
  const normalized = normalizeQuotationStatus(
    normalizeIssuedQuotationStatus(status),
  );
  return ACTIVE_QUOTATION_STATUSES.some(
    (value) => value.toLowerCase() === normalized,
  );
}

export function parseQuotationLifecycleView(
  value: string | null | undefined,
): QuotationLifecycleView | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "history") return "sold";
  return (
    QUOTATION_LIFECYCLE_VIEWS.find((view) => view === normalized) ?? null
  );
}

export function parseIssuedQuotationView(
  value: string | null | undefined,
): IssuedQuotationView | null {
  const view = parseQuotationLifecycleView(value);
  return view && view !== "drafts" ? view : null;
}

export function isQuotationArchived(quotation: {
  readonly archivedAt?: string | Date | null;
}): boolean {
  return quotation.archivedAt != null;
}

export function canProcessQuotationSale(quotation: RevisionState & {
  readonly effectiveAcceptanceId?: string | null;
  readonly supersededById?: string | null;
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
  readonly validUntil?: Date | string | null;
  readonly now?: Date;
}): boolean {
  return (
    !isQuotationArchived(quotation) &&
    isApprovedQuotationStatus(quotation.status) &&
    Boolean(quotation.effectiveAcceptanceId) && !quotation.supersededById && !activeRevision(quotation) &&
    !quotation.sale
    && !isQuotationExpired(quotation, quotation.now)
  );
}

export function isQuotationLocked(quotation: {
  readonly status: string;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return Boolean(quotation.sale) || isConvertedQuotationStatus(quotation.status);
}

export function canCollectQuotationBalance(quotation: {
  readonly sale?: {
    readonly id: string;
    readonly status?: string | null;
    readonly remainingBalance?: number;
    readonly collectionState?: string | null;
  } | null;
}): boolean {
  const sale = quotation.sale;
  if (!sale) return false;
  if (sale.status === "VOIDED" || sale.collectionState === "VOIDED") {
    return false;
  }
  return (sale.remainingBalance ?? 0) > 0;
}

export function isQuotationSalePaid(quotation: {
  readonly sale?: {
    readonly status?: string | null;
    readonly collectionState?: string | null;
  } | null;
}): boolean {
  const sale = quotation.sale;
  if (!sale || sale.status === "VOIDED" || sale.collectionState === "VOIDED") {
    return false;
  }
  return sale.collectionState === "PAID";
}

export function canEditQuotation(quotation: {
  readonly status: string;
  readonly archivedAt?: string | Date | null;
  readonly sale?: { readonly id: string } | null;
}): boolean {
  return !isQuotationArchived(quotation) && !isQuotationLocked(quotation);
}

export function quotationMatchesIssuedView(
  quotation: {
    readonly status: string;
    readonly archivedAt?: string | Date | null;
    readonly sale?: { readonly id: string } | null;
  },
  view: IssuedQuotationView,
): boolean {
  const archived = isQuotationArchived(quotation);
  if (view === "archived") return archived;
  if (archived) return false;
  if (view === "active") {
    return (
      isActiveQuotationStatus(quotation.status) &&
      !isConvertedQuotationStatus(quotation.status) &&
      !quotation.sale
    );
  }
  if (view === "sold") {
    return (
      isConvertedQuotationStatus(quotation.status) || Boolean(quotation.sale)
    );
  }
  return isRejectedQuotationStatus(quotation.status) && !quotation.sale;
}

/** Match frozen commercial evidence without consulting the current catalog. */
export function quotationItemCommercialLine(
  item: QuotationItem,
  snapshot?: CalculationSnapshot | null,
): CommercialLine | null {
  const source = parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item)?.source;
  const candidates = (snapshot?.commercialLines ?? []).filter((line) =>
    line.materialId === item.materialId &&
    normalizeRoofColor(line.selectedColor) === normalizeRoofColor(item.selectedColor) &&
    isCommercialLineSource(line.source) && (!source || line.source === source),
  );
  // Older items lack source IDs. Quantity, amount and frozen unit can disambiguate
  // generated/manual lines; an unresolved collision must stay unclassified.
  const exact = candidates.filter((line) =>
    Math.abs(line.quantity - item.quantity) < 0.0000001 &&
    Math.abs(line.subtotal - item.subtotal) < 0.005 &&
    (!item.unitTypeSnapshot || line.unitType === item.unitTypeSnapshot),
  );
  return exact.length === 1 ? exact[0] : null;
}

export function resolveQuotationItemSource(
  item: QuotationItem,
  snapshot?: CalculationSnapshot | null,
): CommercialLineSource | null {
  const source = parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item)?.source;
  if (source) return source;
  const savedLine = quotationItemCommercialLine(item, snapshot);
  if (savedLine) return savedLine.source;
  const panel = parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined });
  return panel ? (panel.kind === "SPANDREL" ? "SPANDREL_TAKEOFF" : "DECKING_TAKEOFF") : null;
}

export function splitQuotationItems(quotation: Pick<Quotation, "items" | "calculationSnapshot">): {
  readonly calculatedItems: QuotationItem[];
  readonly addOnItems: QuotationItem[];
} {
  const calculatedItems: QuotationItem[] = [];
  const addOnItems: QuotationItem[] = [];
  quotation.items.forEach((item) => {
    if (resolveQuotationItemSource(item, quotation.calculationSnapshot) === "MANUAL_ADD_ON") {
      addOnItems.push(item);
    } else {
      calculatedItems.push(item);
    }
  });
  return { calculatedItems, addOnItems };
}
