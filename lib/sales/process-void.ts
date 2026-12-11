import "server-only";

import type { Material, Prisma } from "@/lib/generated/prisma/client";
import {
  voidSaleIfEligible,
  SaleVoidError,
  type VoidableSale,
  type VoidSaleStore,
} from "./void-sale";
import { isSaleStatus } from "./types";
import { saleDetailInclude, serializeSaleDetail } from "./serialize";
import { writeAuditEvent } from "@/lib/audit/write";
import { saleAuditContext, saleSnapshot, saleStockEffect, type SaleStockEffect } from "./audit";
import { lockSale, lockSaleMaterials, saleMutation, type SaleActorContext } from "./mutation";

function toVoidableSale(sale: {
  id: string;
  invoiceNumber: string;
  status: string;
  items: Array<{
    materialId: string;
    quantity: number;
    fulfillmentModeSnapshot?: string | null;
    panelRequirementSnapshot?: unknown;
    unitTypeSnapshot?: string | null;
    selectedColor?: string | null;
    material: { fulfillmentMode: string };
  }>;
}): VoidableSale | null {
  if (!isSaleStatus(sale.status)) return null;
  return {
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    status: sale.status,
    items: sale.items.map((item) => ({
      materialId: item.materialId,
      quantity: item.quantity,
      fulfillmentMode: item.fulfillmentModeSnapshot ?? item.material.fulfillmentMode,
      panelRequirementSnapshot: item.panelRequirementSnapshot,
      unitTypeSnapshot: item.unitTypeSnapshot,
      selectedColor: item.selectedColor,
    })),
  };
}

export function prismaSaleVoidStore(
  client: Prisma.TransactionClient,
  stockEffects: SaleStockEffect[] = [],
): VoidSaleStore {
  const materials = new Map<string, Material>();
  return {
    async findById(id) {
      await lockSale(client, id);
      const sale = await client.sale.findUnique({
        where: { id },
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          items: {
            select: {
              materialId: true,
              quantity: true,
              fulfillmentModeSnapshot: true,
              panelRequirementSnapshot: true,
              unitTypeSnapshot: true,
              selectedColor: true,
            },
          },
        },
      });
      if (!sale) return null;
      const locked = await lockSaleMaterials(client, sale.items.map((item) => item.materialId));
      for (const material of locked) materials.set(material.id, material);
      return toVoidableSale({ ...sale, items: sale.items.map((item) => {
        const material = materials.get(item.materialId);
        if (!material) throw new SaleVoidError("A sold material is no longer available.", 409, "STOCK_RESTORE_CONFLICT");
        return { ...item, material };
      }) });
    },
    async markVoided(input) {
      const updated = await client.sale.updateMany({
        where: { id: input.id, status: "COMPLETED" },
        data: {
          status: "VOIDED",
          voidedAt: input.voidedAt,
          voidedByUserId: input.voidedByUserId,
          voidReason: input.voidReason,
        },
      });
      return updated.count === 1;
    },
    async restoreStock(materialId, quantity) {
      const material = materials.get(materialId);
      if (!material) throw new SaleVoidError("A sold material is no longer available.", 409, "STOCK_RESTORE_CONFLICT");
      const updated = await client.material.update({
        where: { id: materialId },
        data: {
          stockQuantity: { increment: quantity },
        },
      });
      if (!Number.isFinite(updated.stockQuantity) || updated.stockQuantity <= material.stockQuantity) {
        throw new SaleVoidError("The stock restoration cannot be represented accurately.", 409, "STOCK_RESTORE_CONFLICT");
      }
      stockEffects.push(saleStockEffect(material, quantity, updated.stockQuantity));
    },
  };
}

export async function processSaleVoid(
  saleId: string,
  actor: SaleActorContext,
  reason: string,
) {
  return saleMutation(actor, "VOID_SALE", async (transaction, snapshot) => {
    await lockSale(transaction, saleId);
    const before = await transaction.sale.findUnique({ where: { id: saleId }, include: saleDetailInclude });
    const stockEffects: SaleStockEffect[] = [];
    await voidSaleIfEligible(
      saleId,
      snapshot.id,
      reason,
      prismaSaleVoidStore(transaction, stockEffects),
    );

    const sale = await transaction.sale.findUnique({
      where: { id: saleId },
      include: saleDetailInclude,
    });
    if (!sale || !before) {
      throw new Error("Sale not found after voiding.");
    }

    await writeAuditEvent(transaction, {
      ...saleAuditContext(snapshot, saleSnapshot(sale), `sale:void:${sale.id}`), action: "SALE_VOIDED",
      details: { before: saleSnapshot(before), after: saleSnapshot(sale), reason, stockEffects },
    });

    return serializeSaleDetail(sale);
  });
}
