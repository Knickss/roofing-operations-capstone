import "server-only";
import { createHash } from "node:crypto";

import { prisma } from "@/lib/prisma";
import { captureBusinessDocument, readBusinessRules } from "@/lib/business-settings/server";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  assertQuotationConvertible,
  generateInvoiceNumber,
  parseSaleCheckoutRequest,
  prepareDirectSale,
  prepareQuotationSale,
  SaleCheckoutError,
  type CheckoutMaterial,
  type PreparedSale,
} from "./checkout";
import { buildPaymentNumber } from "./payment";
import { SALE_PAYMENT_ERROR_CODES } from "./payment-status";
import { QUOTATION_STATUS } from "@/lib/quotation-types";
import { revisionRelations, activeRevision } from "@/lib/quotations/revision-state";
import type { AuditActor } from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import { writeAuditEvent } from "@/lib/audit/write";
import { lockQuotation, nextQuotationVersion } from "@/lib/quotations/mutation";
import { formatQuotationNumber } from "@/lib/quotations/document";
import { capturePaymentTerms, resolvePaymentTerms } from "@/lib/business-settings/rules";
import { resolveQuotationRoofSheets } from "@/lib/roof-sheet-requirements";
import { buildQuotationItemPreview } from "@/lib/quotation-preview";
import type { CalculationSnapshot } from "@/lib/estimator/types";
import { readSaleItemOrder } from "./item-order";
import { aggregateSaleStockQuantities, saleStockDeduction } from "./stock-quantities";
import { toPrismaJson } from "@/lib/estimator/server-catalog";
import { saleDetailInclude } from "./serialize";
import { saleAuditContext, saleAuditLabel, salePaymentSnapshot, saleSnapshot, saleStockEffect, type SaleStockEffect } from "./audit";
import { lockSaleMaterials, saleMutation, SaleMutationDeniedError, type SaleActorContext } from "./mutation";

type MaterialRecord = {
  minimumSaleQuantity: number | null;
  maximumSaleQuantity: number | null;
  canSellDirectly: boolean;
  id: string;
  name: string;
  sku: string | null;
  pricePerMeter: number;
  unitType: string;
  category: string;
  stockQuantity: number;
  fulfillmentMode: string;
  availability: string;
  allowedColors: string[];
};

function toCheckoutMaterial(material: MaterialRecord): CheckoutMaterial {
  return {
    minimumSaleQuantity: material.minimumSaleQuantity,
    maximumSaleQuantity: material.maximumSaleQuantity,
    canSellDirectly: material.canSellDirectly,
    id: material.id,
    name: material.name,
    sku: material.sku,
    pricePerMeter: material.pricePerMeter,
    unitType: material.unitType,
    category: material.category,
    stockQuantity: material.stockQuantity,
    fulfillmentMode: material.fulfillmentMode,
    availability: material.availability,
    allowedColors: material.allowedColors,
  };
}

function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export function uniqueConstraintIncludes(error: unknown, field: string): boolean {
  if (!isPrismaUniqueConstraintError(error)) return false;
  const meta = (error as { meta?: { modelName?: string; target?: unknown; driverAdapterError?: { cause?: { constraint?: { fields?: unknown } } } } }).meta;
  if (meta?.modelName && meta.modelName !== "Sale") return false;
  const target = meta?.target ?? meta?.driverAdapterError?.cause?.constraint?.fields;
  return Array.isArray(target) ? target.length === 1 && (target[0] === field || target[0] === `"${field}"`) :
    typeof target === "string" && (target === field || target === `Sale_${field}_key`);
}

const saleCheckoutInclude = saleDetailInclude;

async function findQuotationCheckoutReplay(
  database: Pick<Prisma.TransactionClient, "salePayment">,
  input: {
    quotationId: string;
    idempotencyKey: string | null;
  },
) {
  if (!input.idempotencyKey) return null;

  const existing = await database.salePayment.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    select: {
      sequence: true,
      sale: { include: saleCheckoutInclude },
    },
  });
  if (!existing) return null;

  if (
    existing.sequence !== 1 ||
    existing.sale.quotationId !== input.quotationId
  ) {
    throw new SaleCheckoutError(
      "This checkout key has already been used for another payment.",
      409,
      SALE_PAYMENT_ERROR_CODES.PAYMENT_CONFLICT,
    );
  }

  return existing.sale;
}

async function deductStock(
  transaction: Prisma.TransactionClient,
  sale: PreparedSale,
  materials: Awaited<ReturnType<typeof lockSaleMaterials>>,
): Promise<SaleStockEffect[]> {
  const effects: SaleStockEffect[] = [];
  const materialById = new Map(materials.map((material) => [material.id, material]));
  const quantities = aggregateSaleStockQuantities(sale.items.map((item) => ({ ...item, unitTypeSnapshot: item.unitType })));
  for (const { materialId, quantity, panelPrecision } of quantities) {
    const material = materialById.get(materialId);
    if (!material) {
      throw new SaleCheckoutError(
        `Product reference ID [${materialId}] not found in records.`,
        400,
        "MATERIAL_NOT_FOUND",
      );
    }
    if (material.fulfillmentMode === "MADE_TO_ORDER") continue;

    const deduction = saleStockDeduction(material.stockQuantity, quantity, panelPrecision);
    const stockUpdate = await transaction.material.updateMany({
      where: {
        id: materialId,
        stockQuantity: { gte: deduction },
      },
      data: {
        stockQuantity: {
          decrement: deduction,
        },
      },
    });
    if (stockUpdate.count !== 1) {
      throw new SaleCheckoutError(
        `Stock changed while completing the sale for item: "${material.name}". Review the current quantity and try again.`,
        409,
        "INSUFFICIENT_STOCK",
      );
    }
    const updated = await transaction.material.findUniqueOrThrow({ where: { id: materialId } });
    if (!Number.isFinite(updated.stockQuantity) || updated.stockQuantity >= material.stockQuantity) {
      throw new SaleCheckoutError("The stock deduction cannot be represented accurately.", 409, "INSUFFICIENT_STOCK");
    }
    effects.push(saleStockEffect(material, deduction, updated.stockQuantity));
  }
  return effects;
}

async function createSaleRecord(
  transaction: Prisma.TransactionClient,
  sale: PreparedSale,
  createdByUserId: string,
  idempotencyKey: string | null,
  checkoutFingerprint: string | null = null,
) {
  const invoiceNumber = generateInvoiceNumber(sale.paidAt);
  return transaction.sale.create({
    data: {
      invoiceNumber,
      documentSnapshot: await captureBusinessDocument(transaction),
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      paymentTermsSnapshot: toPrismaJson(capturePaymentTerms(sale.paymentTermsSnapshot)),
      checkoutKey: checkoutFingerprint ? idempotencyKey : null,
      checkoutFingerprint,
      totalAmount: sale.totalAmount,
      paymentMethod: sale.paymentMethod,
      amountPaid: sale.amountApplied,
      changeDue: sale.changeDue,
      fulfillment: sale.fulfillment,
      deliveryFee: sale.deliveryFee,
      quotationId: sale.quotationId,
      paymentDueAt: sale.paymentDueAt,
      createdByUserId,
      items: {
        create: sale.items.map((item) => ({
          materialId: item.materialId,
          quantity: item.quantity,
          priceSold: item.priceSold,
          subtotal: item.subtotal,
          selectedColor: item.selectedColor,
          nameSnapshot: item.name,
          skuSnapshot: item.sku,
          unitTypeSnapshot: item.unitType,
          fulfillmentModeSnapshot: item.fulfillmentModeSnapshot,
          ...(item.roofSheetSnapshot ? { roofSheetSnapshot: toPrismaJson(item.roofSheetSnapshot) } : {}),
          ...(item.panelRequirementSnapshot ? { panelRequirementSnapshot: toPrismaJson(item.panelRequirementSnapshot) } : {}),
          ...(item.commercialSourceSnapshot ? { commercialSourceSnapshot: toPrismaJson(item.commercialSourceSnapshot) } : {}),
        })),
      },
      payments: {
        create: {
          paymentNumber: buildPaymentNumber(invoiceNumber, 1),
          sequence: 1,
          paymentMethod: sale.paymentMethod,
          amountApplied: sale.amountApplied,
          amountTendered: sale.amountTendered,
          changeDue: sale.changeDue,
          paidAt: sale.paidAt,
          recordedByUserId: createdByUserId,
          idempotencyKey: checkoutFingerprint ? null : idempotencyKey,
        },
      },
    },
    include: saleCheckoutInclude,
  });
}

async function processDirectSale(
  transaction: Prisma.TransactionClient,
  input: ReturnType<typeof parseSaleCheckoutRequest> & { mode: "DIRECT" },
  actor: AuditActor,
  now: Date,
) {
  const fingerprint = directCheckoutFingerprint(input);
  if (input.idempotencyKey) {
    // Same key serializes before catalog locks, stock writes and audit writes.
    await transaction.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.idempotencyKey}, 18))::text`;
    const replay = await findDirectCheckoutReplay(transaction, input.idempotencyKey, fingerprint, actor.id);
    if (replay) return replay;
  }
  if (input.items.some((item) => !item.expectedUnitType)) {
    throw new SaleCheckoutError("Reload the catalog before starting a new checkout.", 409, "CHECKOUT_RELOAD_REQUIRED");
  }
  const materialIds = [...new Set(input.items.map((item) => item.materialId))];
  const materials = await lockSaleMaterials(transaction, materialIds);
  const prepared = prepareDirectSale({
    now,
    customerPhone: input.customerPhone,
    paymentOption: input.paymentOption,
    paymentTerms: await readBusinessRules(transaction),
    customerName: input.customerName,
    paymentMethod: input.paymentMethod,
    amountPaid: input.amountPaid,
    items: input.items,
    materials: materials.map(toCheckoutMaterial),
    fulfillment: input.fulfillment,
    deliveryFee: input.deliveryFee,
  });
  const stockEffects = await deductStock(transaction, prepared, materials);
  const sale = await createSaleRecord(transaction, prepared, actor.id, input.idempotencyKey, input.idempotencyKey ? fingerprint : null);
  await writeCheckoutEvent(transaction, sale, actor, stockEffects, null);
  return sale;
}

async function processQuotationSale(
  transaction: Prisma.TransactionClient,
  input: ReturnType<typeof parseSaleCheckoutRequest> & { mode: "QUOTATION" },
  actor: AuditActor,
  now: Date,
) {
  await lockQuotation(transaction, input.quotationId);
  // A concurrent checkout may have committed while this request waited. Reuse
  // the initial payment identity without another conversion, deduction or event.
  const replay = await findQuotationCheckoutReplay(transaction, input);
  if (replay) return replay;
  const quotation = await transaction.quotation.findUnique({
    where: { id: input.quotationId },
    include: {
      ...revisionRelations,
      items: true,
      sale: { select: { id: true, invoiceNumber: true } },
    },
  });
  if (!quotation) {
    throw new SaleCheckoutError(
      "Quotation not found.",
      404,
      "QUOTATION_NOT_FOUND",
    );
  }

  if (!input.expectedUpdatedAt) {
    throw new SaleCheckoutError("Reload the quotation before starting a new checkout.", 409, "CHECKOUT_RELOAD_REQUIRED");
  }
  // Preserve the conversion conflict for another request that won the lock.
  if (quotation.sale || quotation.status === QUOTATION_STATUS.CONVERTED) assertQuotationConvertible({ ...quotation, now });
  if (input.expectedUpdatedAt !== quotation.updatedAt.toISOString()) {
    throw new SaleCheckoutError("This quotation changed. Review the updated quotation before checkout.", 409, "QUOTATION_CHANGED");
  }
  const materials = await lockSaleMaterials(transaction, quotation.items.map((item) => item.materialId));
  const materialById = new Map(materials.map((material) => [material.id, material]));

  const quotationLines = quotation.items.map((item) => ({ ...item, material: materialById.get(item.materialId) }));

  const prepared = prepareQuotationSale({
    quotedTotalAmount: quotation.totalAmount,
    now,
    clientName: quotation.clientName,
    customerPhone: input.customerPhone,
    paymentOption: input.paymentOption,
    quotationId: quotation.id,
    effectiveAcceptanceId: quotation.effectiveAcceptanceId,
    activeRevision: activeRevision(quotation),
    supersededById: quotation.supersededById,
    status: quotation.status,
    validUntil: quotation.validUntil,
    paymentTerms: resolvePaymentTerms(quotation.paymentTermsSnapshot),
    archivedAt: quotation.archivedAt,
    sale: quotation.sale,
    paymentMethod: input.paymentMethod,
    amountPaid: input.amountPaid,
    fulfillment: input.fulfillment,
    deliveryFee: input.deliveryFee,
    lines: quotationLines.map((item) => {
      const material = materialById.get(item.materialId);
      if (!material) throw new SaleCheckoutError("A quoted material is no longer available.", 400, "MATERIAL_NOT_FOUND");
      const order = readSaleItemOrder(item);
      // Validate the persisted JSON before it enters the typed checkout boundary.
      if ((item.panelRequirementSnapshot != null && !order.panelRequirementSnapshot) ||
          (item.commercialSourceSnapshot != null && !order.commercialSourceSnapshot) || order.panelDetailsMissing) {
        throw new SaleCheckoutError("A quoted item has invalid saved order details. Issue a replacement quotation.", 409, "INVALID_QUOTED_ORDER");
      }
      const preview = buildQuotationItemPreview({ ...item, ...order, roofSheetSnapshot: null, material }, quotation.calculationSnapshot as unknown as CalculationSnapshot | null);
      return {
        ...order,
        nameSnapshot: preview.materialName,
        skuSnapshot: preview.sku,
        materialId: item.materialId,
        quantity: item.quantity,
        subtotal: item.subtotal,
        unitPriceSnapshot: item.unitPriceSnapshot,
        unitTypeSnapshot: item.unitTypeSnapshot,
        selectedColor: item.selectedColor,
        roofSheetSnapshot: resolveQuotationRoofSheets({ ...item, material }, quotation.calculationSnapshot, quotationLines)?.snapshot,
        material: toCheckoutMaterial(material),
      };
    }),
  });

  const converted = await transaction.quotation.updateMany({
    where: {
      id: quotation.id,
      status: quotation.status,
      archivedAt: null,
      sale: { is: null },
    },
    data: { status: QUOTATION_STATUS.CONVERTED, updatedAt: nextQuotationVersion(quotation) },
  });
  if (converted.count !== 1) {
    throw new SaleCheckoutError(
      "This quotation has already been converted to a sale.",
      409,
      "QUOTATION_ALREADY_CONVERTED",
    );
  }

  const stockEffects = await deductStock(transaction, prepared, materials);
  const sale = await createSaleRecord(
    transaction,
    prepared,
    actor.id,
    input.idempotencyKey,
  );
  await writeCheckoutEvent(transaction, sale, actor, stockEffects, {
    id: quotation.id, reference: formatQuotationNumber({ id: quotation.id, createdAt: quotation.createdAt.toISOString() }),
    clientName: saleAuditLabel(quotation.clientName, 200) ?? "Not recorded", statusBefore: quotation.status, statusAfter: QUOTATION_STATUS.CONVERTED,
  });
  return sale;
}

function directCheckoutFingerprint(input: ReturnType<typeof parseSaleCheckoutRequest> & { mode: "DIRECT" }): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

async function findDirectCheckoutReplay(database: Pick<Prisma.TransactionClient, "sale">, key: string, fingerprint: string, actorId: string) {
  const sale = await database.sale.findUnique({ where: { checkoutKey: key }, include: saleCheckoutInclude });
  if (!sale) return null;
  if (sale.checkoutFingerprint !== fingerprint || sale.createdByUserId !== actorId) {
    throw new SaleCheckoutError("This checkout key was already used with different input.", 409, "CHECKOUT_CONFLICT");
  }
  return sale;
}

async function writeCheckoutEvent(
  transaction: Prisma.TransactionClient, sale: Awaited<ReturnType<typeof createSaleRecord>>, actor: AuditActor,
  stockEffects: SaleStockEffect[], quotation: AuditDetails<"SALE_CHECKED_OUT">["quotation"],
) {
  const snapshot = saleSnapshot(sale);
  await writeAuditEvent(transaction, {
    ...saleAuditContext(actor, snapshot, quotation ? `quotation:checkout:${quotation.id}` : `sale:checkout:${sale.id}`),
    action: "SALE_CHECKED_OUT", details: { sale: snapshot, quotation, initialPayment: salePaymentSnapshot(sale.payments[0]), stockEffects },
  });
}

export async function processSaleCheckout(
  rawBody: unknown,
  actor: SaleActorContext,
) {
  const input = parseSaleCheckoutRequest(rawBody);

  const now = new Date();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await saleMutation(actor, "CHECKOUT", async (transaction, snapshot) => {
        if (input.mode === "QUOTATION") {
          const replay = await findQuotationCheckoutReplay(transaction, input);
          if (replay) return replay;
          const rules = await readBusinessRules(transaction);
          if (!rules.acceptedPaymentMethods.includes(input.paymentMethod)) throw new SaleCheckoutError("This payment method is no longer accepted. Choose another method.", 409, "PAYMENT_METHOD_DISABLED");
          return processQuotationSale(transaction, input, snapshot, now);
        }
        if (input.idempotencyKey) {
          const replay = await findDirectCheckoutReplay(transaction, input.idempotencyKey, directCheckoutFingerprint(input), snapshot.id);
          if (replay) return replay;
        }
        const rules = await readBusinessRules(transaction);
        if (!rules.acceptedPaymentMethods.includes(input.paymentMethod)) throw new SaleCheckoutError("This payment method is no longer accepted. Choose another method.", 409, "PAYMENT_METHOD_DISABLED");
        return processDirectSale(transaction, input, snapshot, now);
      });
    } catch (error) {
      if (!(error instanceof SaleMutationDeniedError) && isPrismaUniqueConstraintError(error) && input.mode === "DIRECT" && input.idempotencyKey) {
        const replay = await findDirectCheckoutReplay(prisma, input.idempotencyKey, directCheckoutFingerprint(input), actor.userId);
        if (replay) return replay;
      }
      if (!(error instanceof SaleMutationDeniedError) && isPrismaUniqueConstraintError(error) && input.mode === "QUOTATION" && input.idempotencyKey) {
        const replay = await findQuotationCheckoutReplay(prisma, input);
        if (replay) return replay;
      }
      if (uniqueConstraintIncludes(error, "invoiceNumber")) {
        if (attempt < 2) continue;
        throw new SaleCheckoutError("Checkout is temporarily unavailable. Recover this request to try again.", 503, "CHECKOUT_TEMPORARILY_UNAVAILABLE");
      }
      if (uniqueConstraintIncludes(error, "quotationId") && input.mode === "QUOTATION") {
        throw new SaleCheckoutError(
          "This quotation has already been converted to a sale.",
          409,
          "QUOTATION_ALREADY_CONVERTED",
        );
      }
      throw error;
    }
  }
  throw new SaleCheckoutError("Checkout is temporarily unavailable.", 503, "CHECKOUT_TEMPORARILY_UNAVAILABLE");
}

export function saleCheckoutErrorResponse(error: unknown) {
  if (error instanceof SaleCheckoutError) {
    return {
      status: error.status,
      body: { error: error.message, code: error.code },
    };
  }
  return null;
}
