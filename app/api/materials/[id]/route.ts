import { MATERIAL_UNIT_LOCKED_MESSAGE, isMaterialUnitLocked } from "@/lib/catalog/material-usage";
import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { requireSameOrigin } from "@/lib/auth/http";
import { catalogMutation, lockMaterial } from "@/lib/catalog/mutation";
import { materialAuditContext, materialChanged, materialSnapshot, stockChangeSnapshot, validMaterialSnapshot } from "@/lib/catalog/audit";
import { parseStockReason, type StockReason } from "@/lib/catalog/stock-adjustment";
import { writeAuditEvent } from "@/lib/audit/write";
import type { Prisma } from "@/lib/generated/prisma/client";
import { parseCanSellDirectly } from "@/lib/catalog/material-input";
import {
  deleteMaterialIfUnreferenced,
  MaterialDeleteError,
} from "@/lib/catalog/delete-material";
import {
  parseSaleQuantityLimits,
  parseAllowedColors,
  parseCatalogCategory,
  parseCatalogUnitType,
  parseFulfillmentMode,
  parseMaterialAvailability,
  parseMaterialEstimatorRules,
  parseMaterialCoverage,
  parseRequiredPrice,
  parseNonnegativeNumber,
} from "@/lib/catalog/material-input";

function prismaMaterialDeleteStore(prisma: Prisma.TransactionClient) {
  return {
    findById: (id: string) =>
      prisma.material.findUnique({
        where: { id },
        select: { id: true },
      }),
    countQuotationItems: (id: string) =>
      prisma.quotationItem.count({ where: { materialId: id } }),
    countSaleItems: (id: string) =>
      prisma.saleItem.count({ where: { materialId: id } }),
    deleteById: async (id: string) => {
      await prisma.material.delete({ where: { id } });
    },
  };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor("ADMIN", "MANAGE_CATALOG", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const rawBody: unknown = await request.json().catch(() => null);
    if (
      typeof rawBody !== "object" ||
      rawBody === null ||
      Array.isArray(rawBody)
    ) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 },
      );
    }
    const body = rawBody as Record<string, unknown>;
    const availability = parseMaterialAvailability(body.availability, null);
    if (!availability) {
      return NextResponse.json(
        { error: "Unknown material availability." },
        { status: 400 },
      );
    }

    return await catalogMutation(auth, "MANAGE_CATALOG", request, async (tx, actor) => {
      const existing = await lockMaterial(tx, id);
      if (!existing) {
        return NextResponse.json(
          { error: "Material not found." },
          { status: 404 },
        );
      }

      if (existing.availability === availability) return NextResponse.json(existing);
      const updated = await tx.material.update({
        where: { id },
        data: { availability },
    });
    await writeAuditEvent(tx, { ...materialAuditContext(actor, updated),
      action: availability === "UNAVAILABLE" ? "MATERIAL_ARCHIVED" : "MATERIAL_RESTORED",
      details: { before: materialSnapshot(existing), after: materialSnapshot(updated) } });
    return NextResponse.json(updated);
    });
  } catch {
    console.error("[catalog] Material availability update failed.");
    return NextResponse.json(
      { error: "Failed to update material availability." },
      { status: 500 },
    );
  }
}

// Handles PUT (Update an existing item's specifications and stock counts)
export async function PUT(
  request: Request, 
  { params }: { params: Promise<{ id: string }> } 
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor("ADMIN", "MANAGE_CATALOG", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params; // UNWRAP the promise safely to match framework standards
    const rawBody: unknown = await request.json().catch(() => null);
    if (
      typeof rawBody !== "object" ||
      rawBody === null ||
      Array.isArray(rawBody)
    ) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 },
      );
    }
    const body = rawBody as Record<string, unknown>;
    return await catalogMutation(auth, "MANAGE_CATALOG", request, async (tx, actor) => {
      const existing = await lockMaterial(tx, id);
      if (!existing) {
        return NextResponse.json(
          { error: "Material not found." },
          { status: 404 },
        );
      }

      const pricePerMeter = parseRequiredPrice(body.pricePerMeter);
      const unitType = parseCatalogUnitType(
        body.unitType,
        parseCatalogUnitType(existing.unitType, null),
      );
      const category = parseCatalogCategory(
        body.category,
        parseCatalogCategory(existing.category, null),
      );
      const fulfillmentMode = parseFulfillmentMode(
        body.fulfillmentMode,
        existing.fulfillmentMode,
      );
      const hasColorPayload = body.allowedColors !== undefined;
      const allowedColors = hasColorPayload
        ? parseAllowedColors(body.allowedColors)
        : undefined;

      if (pricePerMeter === null) {
        return NextResponse.json(
          { error: "A unit price greater than zero is required." },
          { status: 400 },
        );
      }
      if (!unitType) {
        return NextResponse.json(
          { error: "Unknown unit type." },
          { status: 400 },
        );
      }
      if (unitType !== existing.unitType) {
        const [quotationItemCount, saleItemCount] = await Promise.all([
          tx.quotationItem.count({ where: { materialId: id } }),
          tx.saleItem.count({ where: { materialId: id } }),
        ]);
        if (isMaterialUnitLocked(existing.stockQuantity, { quotationItemCount, saleItemCount })) {
          return NextResponse.json({ error: MATERIAL_UNIT_LOCKED_MESSAGE, code: "MATERIAL_UNIT_LOCKED" }, { status: 409 });
        }
      }
      if (!category) {
        return NextResponse.json(
          { error: "Unknown category." },
          { status: 400 },
        );
      }
      if (!fulfillmentMode) {
        return NextResponse.json(
          { error: "Unknown fulfillment mode." },
          { status: 400 },
        );
      }

      const limits = parseSaleQuantityLimits(body, unitType, existing);
      if (!limits.ok) return NextResponse.json({ error: limits.error }, { status: 400 });

      const estimatorRules = parseMaterialEstimatorRules(
        body,
        unitType,
        {
          availability: existing.availability,
          profile: existing.profile,
          widthMm: existing.widthMm,
          thicknessMm: existing.thicknessMm,
          materialType: existing.materialType,
          finish: existing.finish,
          stockLengthMm: existing.stockLengthMm,
          overlapMm: existing.overlapMm,
          minimumReusableOffcutMm: existing.minimumReusableOffcutMm,
          mouldingUsableLengthMm: existing.mouldingUsableLengthMm,
          ffdEligible: existing.ffdEligible,
        },
        category,
      );
      if (!estimatorRules.ok) {
        return NextResponse.json(
          { error: estimatorRules.error },
          { status: 400 },
        );
      }

      if (body.name !== undefined && typeof body.name !== "string") {
        return NextResponse.json(
          { error: "Material name must be text." },
          { status: 400 },
        );
      }
      const name =
        body.name === undefined ? existing.name : body.name.trim();
      if (!name) {
        return NextResponse.json(
          { error: "Material name is required." },
          { status: 400 },
        );
      }
      if (
        body.sku !== undefined &&
        body.sku !== null &&
        typeof body.sku !== "string"
      ) {
        return NextResponse.json(
          { error: "SKU must be text or null." },
          { status: 400 },
        );
      }

      const coverage = parseMaterialCoverage(
        body.effectiveCoverage === undefined
          ? existing.effectiveCoverage
          : body.effectiveCoverage,
        category,
        unitType,
      );
      if (!coverage.ok) {
        return NextResponse.json(
          { error: coverage.error },
          { status: 400 },
        );
      }
      const effectiveCoverage = coverage.value;

      const isMadeToOrder = fulfillmentMode === "MADE_TO_ORDER";
      const stockQuantity = isMadeToOrder
        ? 0
        : parseNonnegativeNumber(body.stockQuantity, existing.stockQuantity);
      const reorderLevel = isMadeToOrder
        ? 0
        : parseNonnegativeNumber(body.reorderLevel, existing.reorderLevel);
      if (
        stockQuantity === null || reorderLevel === null
      ) {
        return NextResponse.json(
          { error: "Stock quantity and reorder level must be nonnegative numbers." },
          { status: 400 },
        );
      }

      const { availability: _availability, ...estimatorFields } =
        estimatorRules.data;
      void _availability;

      const canSellDirectly = parseCanSellDirectly(body.canSellDirectly, existing.canSellDirectly);
      if (canSellDirectly === null) return NextResponse.json({ error: "Can sell directly must be a boolean." }, { status: 400 });
      const data = {
        minimumSaleQuantity: limits.minimum,
        maximumSaleQuantity: limits.maximum,
        canSellDirectly,
        name,
        pricePerMeter,
        effectiveCoverage,
        stockQuantity,
        sku:
          body.sku !== undefined
            ? typeof body.sku === "string" && body.sku.trim()
              ? body.sku.trim()
              : null
            : existing.sku,
        reorderLevel,
        unitType,
        category,
        fulfillmentMode,
        allowedColors: allowedColors ?? existing.allowedColors,
        ...estimatorFields,
      };
      const candidate = { ...existing, ...data };
      if (!validMaterialSnapshot(candidate)) {
        return NextResponse.json({ error: "Catalog fields must be finite, nonnegative, and use bounded text without control characters." }, { status: 400 });
      }
      if (!materialChanged(existing, candidate)) return NextResponse.json(existing);
      let reason: StockReason | "FULFILLMENT_CHANGED" | undefined;
      if (stockQuantity !== existing.stockQuantity) {
        if (isMadeToOrder) {
          reason = "FULFILLMENT_CHANGED";
        } else {
          const parsedReason = parseStockReason(body, stockQuantity - existing.stockQuantity);
          if (!parsedReason.ok) return NextResponse.json({ error: parsedReason.error }, { status: 400 });
          reason = parsedReason.data;
        }
      }
      const updated = await tx.material.update({ where: { id }, data });
      await writeAuditEvent(tx, { ...materialAuditContext(actor, updated), action: "MATERIAL_UPDATED",
        details: { before: materialSnapshot(existing), after: materialSnapshot(updated),
          ...(reason ? { stockChange: stockChangeSnapshot(existing, updated, reason) } : {}) } });

      return NextResponse.json(updated, { status: 200 });
    });
  } catch (error: unknown) {
    console.error("[catalog] Material update failed.");
    // Graceful exception handling for SKU duplicate string constraints
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "This Barcode SKU is already assigned to another material catalog profile." },
        { status: 400 }
      );
    }
    return NextResponse.json({ error: "Update failed inside transaction vault verification" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor("ADMIN", "MANAGE_CATALOG", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    return await catalogMutation(auth, "MANAGE_CATALOG", request, async (tx, actor) => {
      const existing = await lockMaterial(tx, id);
      await deleteMaterialIfUnreferenced(id, prismaMaterialDeleteStore(tx));
      if (!existing) throw new MaterialDeleteError("Material not found.", 404, "MATERIAL_NOT_FOUND");
      await writeAuditEvent(tx, { ...materialAuditContext(actor, existing), action: "MATERIAL_DELETED", details: { before: materialSnapshot(existing) } });
      return NextResponse.json({ success: true });
    });
  } catch (error) {
    if (error instanceof MaterialDeleteError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("[catalog] Material deletion failed.");
    return NextResponse.json(
      { error: "Failed to delete material." },
      { status: 500 },
    );
  }
}
