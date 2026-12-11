import type { Prisma } from "@/lib/generated/prisma/client";
import { quotationMinimumMessage } from "@/lib/catalog/sale-minimum";
import {
  LEGACY_QUOTATION_STATUS,
  QUOTATION_STATUS,
  type IssuedQuotationView,
  type QuotationSaleRef,
} from "@/lib/quotation-types";
import { toSaleCollectionSummary } from "@/lib/sales/payment";
import { isSaleStatus } from "@/lib/sales/types";
import { isQuotationExpired } from "@/lib/business-settings/rules";
import { parseRoofSheetSnapshot, type RoofSheetLine } from "@/lib/roof-sheet-requirements";
import { parsePanelRequirementSnapshot } from "@/lib/panel-requirements";
import { parseCommercialSourceSnapshot } from "@/lib/estimator/commercial-source";
import { activeRevision, revisionRelations, openRevisionWhere, type RevisionState, type ActiveRevision } from "./revision-state";

export const quotationDetailInclude = {
  ...revisionRelations,
  customerEvents: { orderBy: { sequence: "asc" }, select: {
    id: true, sequence: true, quotationId: true, quotationVersion: true, type: true, happenedAt: true, recordedAt: true,
    recordedByUserId: true, staffName: true, staffRole: true, customerName: true, method: true, reference: true, reason: true,
    relatedQuotationId: true, relatedDraftId: true, minimumQuantitySnapshot: true,
  } },
  items: { include: { material: true } },
  sale: {
    select: {
      id: true,
      invoiceNumber: true,
      createdAt: true,
      status: true,
      totalAmount: true,
      amountPaid: true,
      paymentDueAt: true,
    },
  },
  archivedBy: { select: { userId: true, displayName: true } },
} as const;

export const quotationListSelect = {
  ...revisionRelations,
  items: { select: { materialId: true, quantity: true, material: { select: { id: true, name: true, unitType: true, minimumSaleQuantity: true, maximumSaleQuantity: true } } } },
  effectiveAcceptanceId: true,
  customerPresentedAt: true,
  supersededById: true,
  revisionOfId: true,
  id: true,
  clientName: true,
  totalAmount: true,
  status: true,
  validUntil: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  sale: quotationDetailInclude.sale,
  _count: { select: { items: true } },
} as const satisfies Prisma.QuotationSelect;

export function serializeQuotationListItem(
  quotation: Prisma.QuotationGetPayload<{ select: typeof quotationListSelect }>,
  now = new Date(),
) {
  const { _count, items, ...fields } = quotation;
  return { ...serializeIssuedQuotation(fields, now), itemCount: _count.items,
    minimumQuantityIssue: quotationMinimumMessage({ ...quotation, items: items ?? [] }) };
}

export type QuotationSaleRecord = {
  id: string;
  invoiceNumber: string;
  createdAt: Date;
  status: string;
  totalAmount: number;
  amountPaid: number;
  paymentDueAt: Date | null;
};

export function serializeQuotationSaleRef(
  sale: QuotationSaleRecord | null,
  now = new Date(),
): QuotationSaleRef | null {
  if (!sale || !isSaleStatus(sale.status)) return null;

  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    createdAt: sale.createdAt.toISOString(),
    status: sale.status,
    ...toSaleCollectionSummary({
      saleStatus: sale.status,
      totalAmount: sale.totalAmount,
      amountPaid: sale.amountPaid,
      paymentDueAt: sale.paymentDueAt,
      now,
    }),
  };
}

export function serializeIssuedQuotation<
  T extends { sale: QuotationSaleRecord | null; validUntil?: Date | string | null;
    items?: readonly (RoofSheetLine & { panelRequirementSnapshot?: unknown; commercialSourceSnapshot?: unknown })[] } & RevisionState,
>(
  quotation: T,
  now = new Date(),
): Omit<T, "sale"> & { sale: QuotationSaleRef | null; isExpired: boolean; activeRevision: ActiveRevision | null } {
  return {
    ...quotation,
    activeRevision: activeRevision(quotation),
    ...(quotation.items ? { items: quotation.items.map((item) => ({ ...item,
      roofSheetSnapshot: parseRoofSheetSnapshot(item.roofSheetSnapshot, item),
      panelRequirementSnapshot: parsePanelRequirementSnapshot(item.panelRequirementSnapshot, { ...item, material: undefined }),
      commercialSourceSnapshot: parseCommercialSourceSnapshot(item.commercialSourceSnapshot, item),
    })) } : {}),
    sale: serializeQuotationSaleRef(quotation.sale, now),
    isExpired: !quotation.sale && isQuotationExpired(quotation, now),
  };
}

const quotationDraftActorSelect = {
  select: { userId: true, displayName: true },
} as const;

export const quotationDraftListInclude = {
  createdBy: quotationDraftActorSelect,
  updatedBy: quotationDraftActorSelect,
} as const;

export const quotationDraftListSelect = {
  id: true,
  clientName: true,
  revisionOfId: true,
  revisionOf: { select: { id: true, createdAt: true } },
  createdAt: true,
  updatedAt: true,
  ...quotationDraftListInclude,
} as const satisfies Prisma.QuotationDraftSelect;

export function nonArchivedQuotationWhere(): Prisma.QuotationWhereInput {
  return { archivedAt: null };
}

/** Only quotations that can still be processed by the POS checkout queue. */
export function approvedQuotationQueueWhere(now = new Date()): Prisma.QuotationWhereInput {
  return {
    effectiveAcceptanceId: { not: null },
    supersededById: null,
    archivedAt: null,
    sale: { is: null },
    status: { equals: QUOTATION_STATUS.APPROVED, mode: "insensitive" },
    revisionDrafts: { none: {} },
    revisions: { none: openRevisionWhere },
    OR: [{ validUntil: null }, { validUntil: { gt: now } }],
  };
}

export function issuedQuotationViewWhere(
  view: IssuedQuotationView,
): Prisma.QuotationWhereInput {
  if (view === "archived") {
    return { archivedAt: { not: null } };
  }

  if (view === "active") {
    return {
      archivedAt: null,
      sale: { is: null },
      OR: [
        { status: { equals: QUOTATION_STATUS.PENDING, mode: "insensitive" } },
        { status: { equals: QUOTATION_STATUS.APPROVED, mode: "insensitive" } },
        {
          status: {
            equals: LEGACY_QUOTATION_STATUS.DRAFT,
            mode: "insensitive",
          },
        },
      ],
    };
  }

  if (view === "rejected") {
    return {
      archivedAt: null,
      sale: { is: null },
      status: { equals: QUOTATION_STATUS.REJECTED, mode: "insensitive" },
    };
  }

  return {
    archivedAt: null,
    OR: [
      {
        status: {
          equals: QUOTATION_STATUS.CONVERTED,
          mode: "insensitive",
        },
      },
      { sale: { isNot: null } },
    ],
  };
}

export function pendingReviewQuotationWhere(): Prisma.QuotationWhereInput {
  return {
    archivedAt: null,
    sale: { is: null },
    OR: [
      { status: { equals: QUOTATION_STATUS.PENDING, mode: "insensitive" } },
      {
        status: {
          equals: LEGACY_QUOTATION_STATUS.DRAFT,
          mode: "insensitive",
        },
      },
    ],
  };
}

export function approvedUnconvertedQuotationWhere(): Prisma.QuotationWhereInput {
  return {
    archivedAt: null,
    sale: { is: null },
    status: { equals: QUOTATION_STATUS.APPROVED, mode: "insensitive" },
  };
}
