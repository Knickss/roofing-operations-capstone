import "server-only";

import { Prisma, type Material } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { EstimatorMaterial } from "./types";

type MaterialDatabase = Pick<typeof prisma, "material">;

export async function loadReferencedMaterials(
  materialIds: readonly string[],
  database: MaterialDatabase = prisma,
): Promise<Material[]> {
  if (materialIds.length === 0) return [];
  return database.material.findMany({
    where: { id: { in: [...new Set(materialIds)] } },
  });
}

export function adaptEstimatorMaterial(
  material: Material,
): EstimatorMaterial {
  return {
    minimumSaleQuantity: material.minimumSaleQuantity,
    maximumSaleQuantity: material.maximumSaleQuantity,
    id: material.id,
    name: material.name,
    sku: material.sku,
    unitPrice: material.pricePerMeter,
    unitType: material.unitType,
    category: material.category,
    availability: material.availability,
    effectiveCoverage: material.effectiveCoverage,
    allowedColors: material.allowedColors,
    profile: material.profile,
    widthMm: material.widthMm,
    thicknessMm: material.thicknessMm,
    materialType: material.materialType,
    finish: material.finish,
    stockLengthMm: material.stockLengthMm,
    overlapMm: material.overlapMm,
    minimumReusableOffcutMm: material.minimumReusableOffcutMm,
    mouldingUsableLengthMm: material.mouldingUsableLengthMm,
    ffdEligible: material.ffdEligible,
  };
}

export function isPrismaNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2025"
  );
}

export function toPrismaJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function loadLockedReferencedMaterials(materialIds: readonly string[], database: Pick<Prisma.TransactionClient, "material" | "$queryRaw">): Promise<Material[]> {
  const ids = [...new Set(materialIds)];
  if (ids.length === 0) return [];
  await database.$queryRaw(Prisma.sql`SELECT id FROM public."Material" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
  return loadReferencedMaterials(ids, database);
}
