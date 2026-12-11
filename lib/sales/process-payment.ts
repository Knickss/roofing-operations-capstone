import "server-only";

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import { isSaleStatus } from "./types";
import {
  recordSubsequentPayment,
  SalePaymentError,
  type PayableSale,
  type SubsequentPaymentInput,
  type SubsequentPaymentStore,
} from "./payments";
import type { SalePaymentRecord } from "./payment";
import { saleDetailInclude, serializeSaleDetail } from "./serialize";
import { serializeSalePayment } from "./payment";
import type { RecordedSalePaymentResponse } from "./types";
import { writeAuditEvent } from "@/lib/audit/write";
import { saleAuditContext, saleBalanceSnapshot, saleInvoiceSnapshot, salePaymentSnapshot } from "./audit";
import { saleMutation, type SaleActorContext } from "./mutation";
import { readBusinessRules } from "@/lib/business-settings/server";

const isUniqueConstraintError = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

function toPaymentRecord(payment: {
  id: string;
  saleId: string;
  paymentNumber: string;
  sequence: number;
  paymentMethod: string;
  amountApplied: number;
  amountTendered: number;
  changeDue: number;
  paidAt: Date;
  recordedBy: { userId: string; displayName: string | null } | null;
}): SalePaymentRecord {
  return {
    id: payment.id,
    saleId: payment.saleId,
    paymentNumber: payment.paymentNumber,
    sequence: payment.sequence,
    paymentMethod: payment.paymentMethod,
    amountApplied: payment.amountApplied,
    amountTendered: payment.amountTendered,
    changeDue: payment.changeDue,
    paidAt: payment.paidAt,
    recordedBy: payment.recordedBy,
  };
}

const paymentRecordSelect = {
  id: true,
  saleId: true,
  paymentNumber: true,
  sequence: true,
  paymentMethod: true,
  amountApplied: true,
  amountTendered: true,
  changeDue: true,
  paidAt: true,
  recordedBy: {
    select: {
      userId: true,
      displayName: true,
    },
  },
} as const;

export function prismaSubsequentPaymentStore(
  client: Prisma.TransactionClient,
): SubsequentPaymentStore {
  return {
    async findSaleForUpdate(id) {
      const locked = await client.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Sale" WHERE id = ${id} FOR UPDATE
      `;
      if (locked.length === 0) return null;

      const sale = await client.sale.findUnique({
        where: { id },
        select: {
          id: true,
          invoiceNumber: true,
          quotationId: true,
          status: true,
          totalAmount: true,
          amountPaid: true,
          _count: { select: { payments: true } },
        },
      });
      if (!sale || !isSaleStatus(sale.status)) return null;

      const payable: PayableSale = {
        id: sale.id,
        invoiceNumber: sale.invoiceNumber,
        quotationId: sale.quotationId,
        status: sale.status,
        totalAmount: sale.totalAmount,
        amountPaid: sale.amountPaid,
        paymentCount: sale._count.payments,
      };
      return payable;
    },
    async findPaymentByIdempotencyKey(key) {
      const payment = await client.salePayment.findUnique({
        where: { idempotencyKey: key },
        select: paymentRecordSelect,
      });
      return payment ? toPaymentRecord(payment) : null;
    },
    async createPayment(input) {
      const payment = await client.salePayment.create({
        data: {
          saleId: input.saleId,
          paymentNumber: input.paymentNumber,
          sequence: input.sequence,
          paymentMethod: input.paymentMethod,
          amountApplied: input.amountApplied,
          amountTendered: input.amountTendered,
          changeDue: input.changeDue,
          paidAt: input.paidAt,
          recordedByUserId: input.recordedByUserId,
          idempotencyKey: input.idempotencyKey,
        },
        select: paymentRecordSelect,
      }).catch((error: unknown) => {
        // PostgreSQL aborts the transaction on a unique violation. Let the root
        // service inspect a committed replay after rollback, never inside it.
        if (isUniqueConstraintError(error)) throw new SalePaymentError("This payment conflicts with another payment.", 409, "PAYMENT_CONFLICT");
        throw error;
      });
      return toPaymentRecord(payment);
    },
    async applyPaymentToSale(input) {
      const updated = await client.sale.updateMany({
        where: {
          id: input.saleId,
          status: "COMPLETED",
          amountPaid: input.expectedAmountPaid,
        },
        data: {
          amountPaid: input.nextAmountPaid,
          changeDue: input.changeDue,
        },
      });
      return updated.count === 1;
    },
  };
}

export async function processSalePayment(
  saleId: string,
  input: SubsequentPaymentInput,
  actor: SaleActorContext,
): Promise<RecordedSalePaymentResponse> {
  try {
    return await saleMutation(actor, "RECORD_PAYMENT", async (transaction, snapshot) => {
      const store = prismaSubsequentPaymentStore(transaction);
      const replay = input.idempotencyKey ? await store.findPaymentByIdempotencyKey(input.idempotencyKey) : null;
      if (!replay || replay.saleId !== saleId) {
        const rules = await readBusinessRules(transaction);
        if (!rules.acceptedPaymentMethods.includes(input.paymentMethod)) throw new SalePaymentError("This payment method is no longer accepted. Choose another method.", 409, "PAYMENT_METHOD_DISABLED");
      }
      let before: PayableSale | null = null;
      let inserted = false;
      const payment = await recordSubsequentPayment({ saleId, input, actorUserId: snapshot.id, store: {
        ...store,
        async findSaleForUpdate(id) { before = await store.findSaleForUpdate(id); return before; },
        async createPayment(write) { const result = await store.createPayment(write); inserted = true; return result; },
      } });
      const sale = await transaction.sale.findUniqueOrThrow({ where: { id: saleId }, include: saleDetailInclude });
      if (inserted) {
        if (!before) throw new Error("Payment balance snapshot unavailable.");
        await writeAuditEvent(transaction, {
          ...saleAuditContext(snapshot, saleInvoiceSnapshot(sale), `sale:payment:${payment.id}`), action: "SALE_PAYMENT_RECORDED",
          details: { invoice: saleInvoiceSnapshot(sale), payment: salePaymentSnapshot(payment), before: saleBalanceSnapshot(before), after: saleBalanceSnapshot(sale) },
        });
      }
      return { payment: serializeSalePayment(payment), sale: serializeSaleDetail(sale) };
    });
  } catch (error) {
    if (error instanceof SalePaymentError && error.code === "PAYMENT_CONFLICT" && input.idempotencyKey) {
      const existing = await prismaSubsequentPaymentStore(prisma).findPaymentByIdempotencyKey(input.idempotencyKey);
      if (existing?.saleId === saleId) {
        const sale = await prisma.sale.findUniqueOrThrow({ where: { id: saleId }, include: saleDetailInclude });
        return { payment: serializeSalePayment(existing), sale: serializeSaleDetail(sale) };
      }
    }
    throw error;
  }
}
