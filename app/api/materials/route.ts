import { NextResponse } from "next/server";
import { readBusinessRules } from "@/lib/business-settings/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { requireSameOrigin } from "@/lib/auth/http";
import { catalogMutation } from "@/lib/catalog/mutation";
import { materialAuditContext, materialSnapshot, validMaterialSnapshot } from "@/lib/catalog/audit";
import { writeAuditEvent } from "@/lib/audit/write";
import {
  attachMaterialUsageCounts,
  tallyApprovedUnconvertedQuotations,
} from "@/lib/catalog/material-usage";
import {
  parseSaleQuantityLimits,
  parseAllowedColors,
  parseCatalogCategory,
  parseCatalogUnitType,
  parseFulfillmentMode,
  parseMaterialEstimatorRules,
  parseMaterialListAvailability,
  parseMaterialCoverage,
  parseRequiredPrice,
  parseNonnegativeNumber,
} from "@/lib/catalog/material-input";
import { approvedUnconvertedQuotationWhere } from "@/lib/quotations/query";
import { defaultCanSellDirectly } from "@/lib/catalog/constants";
import { parseCanSellDirectly } from "@/lib/catalog/material-input";

// GET: Fetch materials by catalog lifecycle. Defaults to active (AVAILABLE) rows.

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const availabilityFilter = parseMaterialListAvailability(
      new URL(request.url).searchParams.get("availability"),
    );
    if (!availabilityFilter.ok) {
      return NextResponse.json(
        { error: availabilityFilter.error },
        { status: 400 },
      );
    }

    const materials = await prisma.material.findMany({
      where: { availability: availabilityFilter.availability },
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            quotationItems: true,
            saleItems: true,
          },
        },
      },
    });

    const materialIds = materials.map((material) => material.id);
    const approvedPairs =
      materialIds.length === 0
        ? []
        : await prisma.quotationItem.groupBy({
            by: ["materialId", "quotationId"],
            where: {
              materialId: { in: materialIds },
              quotation: approvedUnconvertedQuotationWhere(),
            },
          });

    return NextResponse.json(
      attachMaterialUsageCounts(
        materials,
        tallyApprovedUnconvertedQuotations(approvedPairs),
      ),
    );
  } catch (error) {
    console.error("❌ Error fetching materials registry data:", error);
    return NextResponse.json(
      { error: "Failed to fetch materials database indexes." },
      { status: 500 }
    );
  }
}

// POST: Create/Register a New Product Profile

export async function POST(request: Request) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor("ADMIN", "MANAGE_CATALOG", request);
  if (isAuthError(auth)) return auth;

  try {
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
    const pricePerMeter = parseRequiredPrice(body.pricePerMeter);
    const unitType = parseCatalogUnitType(body.unitType);
    const category = parseCatalogCategory(body.category);

    const fulfillmentMode = parseFulfillmentMode(body.fulfillmentMode);
    const allowedColors = parseAllowedColors(body.allowedColors);

    const name = typeof body.name === "string" ? body.name.trim() : "";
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
    if (pricePerMeter === null) {
      return NextResponse.json(
        { error: "A unit price greater than zero is required." },
        { status: 400 },
      );
    }
    if (!unitType || !category) {
      return NextResponse.json(
        { error: "Unknown unit type or category." },
        { status: 400 },
      );
    }
    if (!fulfillmentMode) {
      return NextResponse.json(
        { error: "Unknown fulfillment mode." },
        { status: 400 },
      );
    }

    const limits = parseSaleQuantityLimits(body, unitType);
    if (!limits.ok) return NextResponse.json({ error: limits.error }, { status: 400 });

    const estimatorRules = parseMaterialEstimatorRules(
      body,
      unitType,
      {},
      category,
    );
    if (!estimatorRules.ok) {
      return NextResponse.json(
        { error: estimatorRules.error },
        { status: 400 },
      );
    }

    const coverage = parseMaterialCoverage(body.effectiveCoverage, category, unitType);
    if (!coverage.ok) {
      return NextResponse.json(
        { error: coverage.error },
        { status: 400 },
      );
    }
    const effectiveCoverage = coverage.value;

    const isStocked = fulfillmentMode === "STOCKED";
    const stockQuantity = isStocked ? parseNonnegativeNumber(body.stockQuantity, 0) : 0;
    const defaultLowStockLevel = isStocked && (body.reorderLevel === undefined || body.reorderLevel === "")
      ? (await readBusinessRules()).defaultLowStockLevel
      : 0;
    const reorderLevel = isStocked ? parseNonnegativeNumber(body.reorderLevel, defaultLowStockLevel) : 0;
    const wasteFactor = parseNonnegativeNumber(body.wasteFactor, category === "SPANDREL" || category === "STEEL_DECKING" ? 1 : 1.10);
    if (
      stockQuantity === null || reorderLevel === null || wasteFactor === null
    ) {
      return NextResponse.json(
        { error: "Stock quantity and reorder level must be nonnegative numbers." },
        { status: 400 },
      );
    }

    const canSellDirectly = parseCanSellDirectly(body.canSellDirectly, defaultCanSellDirectly(category, unitType));
    if (canSellDirectly === null) return NextResponse.json({ error: "Can sell directly must be a boolean." }, { status: 400 });
    const data = {
      minimumSaleQuantity: limits.minimum,
      maximumSaleQuantity: limits.maximum,
      canSellDirectly,
      name,
      pricePerMeter,
      effectiveCoverage,
      wasteFactor,
      stockQuantity,
      sku: typeof body.sku === "string" && body.sku.trim()
        ? body.sku.trim()
        : null,
      reorderLevel,
      unitType,
      category,
      fulfillmentMode,
      allowedColors,
      ...estimatorRules.data,
    };
    if (!validMaterialSnapshot({ ...data, id: "preview", createdAt: new Date(), updatedAt: new Date() })) {
      return NextResponse.json({ error: "Catalog fields must be finite, nonnegative, and use bounded text without control characters." }, { status: 400 });
    }
    return await catalogMutation(auth, "MANAGE_CATALOG", request, async (tx, actor) => {
      const material = await tx.material.create({ data });
      await writeAuditEvent(tx, { ...materialAuditContext(actor, material), action: "MATERIAL_CREATED", details: { after: materialSnapshot(material) } });
      return NextResponse.json(material, { status: 201 });
    });
  } catch (error: unknown) {
    console.error("[catalog] Material creation failed.");
    
    // Graceful error trap for unique barcode SKU values duplicates
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "This Barcode SKU code identifier is already claimed by another active profile registry row." },
        { status: 400 }
      );
    }
    
    return NextResponse.json(
      { error: "Failed to create material record row." },
      { status: 500 }
    );
  }
}
