import type { SaleFulfillment } from "./checkout";
import { resolvePaymentTerms } from "@/lib/business-settings/rules";
import { resolveBusinessDocument } from "@/lib/business-settings/types";
import { readSaleItemOrder } from "./item-order";
import { resolveSaleRoofSheets, type RoofSheetLine } from "@/lib/roof-sheet-requirements";
import {
  serializeSalePayment,
  toSaleCollectionSummary,
  type SalePaymentRecord,
} from "./payment";
import {
  summarizeSalePaymentMethods,
  type SaleActor,
  type SaleDetail,
  type SaleHistoryListItem,
  type SaleLineSnapshot,
  type SaleStatus,
} from "./types";

type ActorRecord = {
  userId: string;
  displayName: string | null;
} | null;

type QuotationRecord = {
  id: string;
  clientName: string;
} | null;

export type SaleListRecord = {
  id: string;
  invoiceNumber: string;
  createdAt: Date;
  customerName: string;
  paymentMethod: string;
  totalAmount: number;
  amountPaid: number;
  fulfillment: SaleFulfillment;
  deliveryFee: number;
  quotationId: string | null;
  quotation: QuotationRecord;
  status: SaleStatus;
  createdBy: ActorRecord;
  paymentDueAt?: Date | null;
  payments?: Array<{ paymentMethod: string }>;
  _count: { items: number };
};

export type SaleDetailRecord = Omit<SaleListRecord, "_count" | "payments"> & {
  customerPhone?: string | null;
  paymentTermsSnapshot?: unknown;
  quotation: (NonNullable<QuotationRecord> & { calculationSnapshot?: unknown; items?: readonly RoofSheetLine[] }) | null;
  documentSnapshot?: unknown;
  changeDue: number;
  voidedAt: Date | null;
  voidReason: string | null;
  voidedBy: ActorRecord;
  items: Array<{
    id: string;
    materialId: string;
    quantity: number;
    priceSold: number;
    subtotal: number;
    selectedColor: string | null;
    nameSnapshot: string;
    skuSnapshot: string | null;
    unitTypeSnapshot: string;
    fulfillmentModeSnapshot?: string | null;
    roofSheetSnapshot?: unknown;
    panelRequirementSnapshot?: unknown;
    commercialSourceSnapshot?: unknown;
    material?: { readonly category: string };
  }>;
  payments?: Array<
    Omit<SalePaymentRecord, "recordedBy" | "paidAt"> & {
      paidAt: Date;
      recordedBy: ActorRecord;
    }
  >;
};

function serializeActor(actor: ActorRecord): SaleActor | null {
  if (!actor) return null;
  return {
    userId: actor.userId,
    displayName: actor.displayName,
  };
}

function serializeLine(item: SaleDetailRecord["items"][number], quotation: SaleDetailRecord["quotation"]): SaleLineSnapshot {
  const requirement = resolveSaleRoofSheets(item, quotation);
  return {
    ...readSaleItemOrder({ ...item, material: undefined }),
    id: item.id,
    materialId: item.materialId,
    quantity: Number(item.quantity),
    priceSold: Number(item.priceSold),
    subtotal: Number(item.subtotal),
    selectedColor: item.selectedColor,
    nameSnapshot: item.nameSnapshot,
    skuSnapshot: item.skuSnapshot,
    unitTypeSnapshot: item.unitTypeSnapshot,
    fulfillmentModeSnapshot: item.fulfillmentModeSnapshot ?? null,
    roofSheetSnapshot: requirement?.evidence === "ITEM_SNAPSHOT" ? requirement.snapshot : null,
    roofSheetRequirement: requirement,
  };
}

export function serializeSaleListItem(
  sale: SaleListRecord,
  now = new Date(),
): SaleHistoryListItem {
  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    createdAt: sale.createdAt.toISOString(),
    customerName: sale.customerName,
    paymentMethod: summarizeSalePaymentMethods(
      sale.payments ?? [],
      sale.paymentMethod,
    ),
    fulfillment: sale.fulfillment,
    deliveryFee: Number(sale.deliveryFee),
    quotationId: sale.quotationId,
    quotation: sale.quotation ? { id: sale.quotation.id, clientName: sale.quotation.clientName } : null,
    status: sale.status,
    createdBy: serializeActor(sale.createdBy),
    itemCount: sale._count.items,
    ...toSaleCollectionSummary({
      saleStatus: sale.status,
      totalAmount: sale.totalAmount,
      amountPaid: sale.amountPaid,
      paymentDueAt: sale.paymentDueAt ?? null,
      now,
    }),
  };
}

export function serializeSaleDetail(
  sale: SaleDetailRecord,
  now = new Date(),
): SaleDetail {
  const payments = [...(sale.payments ?? [])]
    .sort((left, right) => left.sequence - right.sequence)
    .map((payment) =>
      serializeSalePayment({
        id: payment.id,
        saleId: payment.saleId,
        paymentNumber: payment.paymentNumber,
        sequence: payment.sequence,
        paymentMethod: payment.paymentMethod,
        amountApplied: payment.amountApplied,
        amountTendered: payment.amountTendered,
        changeDue: payment.changeDue,
        paidAt: payment.paidAt,
        recordedBy: serializeActor(payment.recordedBy),
      }),
    );

  return {
    ...serializeSaleListItem(
      {
        ...sale,
        payments,
        _count: { items: sale.items.length },
      },
      now,
    ),
    changeDue: Number(sale.changeDue),
    customerPhone: sale.customerPhone ?? null,
    paymentTermsSnapshot: sale.paymentTermsSnapshot ? resolvePaymentTerms(sale.paymentTermsSnapshot) : null,
    documentSnapshot: resolveBusinessDocument(sale.documentSnapshot),
    items: sale.items.map((item) => serializeLine(item, sale.quotation)),
    voidedAt: sale.voidedAt?.toISOString() ?? null,
    voidReason: sale.voidReason,
    voidedBy: serializeActor(sale.voidedBy),
    payments,
  };
}

export const saleListInclude = {
  quotation: {
    select: { id: true, clientName: true },
  },
  createdBy: {
    select: { userId: true, displayName: true },
  },
  payments: {
    select: { paymentMethod: true },
  },
  _count: {
    select: { items: true },
  },
} as const;

export const saleDetailInclude = {
  quotation: {
    select: { id: true, clientName: true, calculationSnapshot: true,
      items: { include: { material: { select: { category: true, unitType: true } } } } },
  },
  createdBy: {
    select: { userId: true, displayName: true },
  },
  voidedBy: {
    select: { userId: true, displayName: true },
  },
  items: { include: { material: { select: { category: true } } } },
  payments: {
    orderBy: { sequence: "asc" as const },
    include: {
      recordedBy: {
        select: { userId: true, displayName: true },
      },
    },
  },
} as const;
