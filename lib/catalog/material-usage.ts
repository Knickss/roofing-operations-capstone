export type MaterialUsageCounts = {
  quotationItemCount: number;
  saleItemCount: number;
  approvedUnconvertedQuotationCount: number;
};

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function normalizeMaterialUsage(
  usage?: Partial<MaterialUsageCounts> | null,
): MaterialUsageCounts {
  return {
    quotationItemCount: usage?.quotationItemCount ?? 0,
    saleItemCount: usage?.saleItemCount ?? 0,
    approvedUnconvertedQuotationCount:
      usage?.approvedUnconvertedQuotationCount ?? 0,
  };
}

export function isMaterialDeletionBlocked(
  usage?: Partial<MaterialUsageCounts> | null,
): boolean {
  const counts = normalizeMaterialUsage(usage);
  return counts.quotationItemCount > 0 || counts.saleItemCount > 0;
}

export function describeMaterialDeletionBlock(
  usage?: Partial<MaterialUsageCounts> | null,
): string | null {
  const counts = normalizeMaterialUsage(usage);
  if (!isMaterialDeletionBlocked(counts)) return null;

  const parts: string[] = [];
  if (counts.quotationItemCount > 0) {
    parts.push(
      countLabel(counts.quotationItemCount, "quotation", "quotations"),
    );
  }
  if (counts.saleItemCount > 0) {
    parts.push(
      countLabel(counts.saleItemCount, "sales record", "sales records"),
    );
  }
  const usedIn =
    parts.length === 1 ? parts[0] : `${parts[0]} and ${parts[1]}`;
  return `This product is used in ${usedIn}. Archive it instead to keep those records intact.`;
}

export function shouldWarnApprovedQuotationsOnArchive(
  usage?: Partial<MaterialUsageCounts> | null,
): boolean {
  return normalizeMaterialUsage(usage).approvedUnconvertedQuotationCount > 0;
}

export function describeArchiveConfirmation(
  productName: string,
  usage?: Partial<MaterialUsageCounts> | null,
): string {
  const base = `${productName} will be hidden from inventory, the estimator, and sales until restored.`;
  const approvedCount =
    normalizeMaterialUsage(usage).approvedUnconvertedQuotationCount;
  if (approvedCount <= 0) return base;

  const quoteLabel = countLabel(
    approvedCount,
    "approved quotation",
    "approved quotations",
  );
  const checkoutTarget =
    approvedCount === 1 ? "that quotation" : "those quotations";
  return `${base} This product is included in ${quoteLabel}. Archiving it will prevent ${checkoutTarget} from being checked out until you restore the product.`;
}

export function tallyApprovedUnconvertedQuotations(
  pairs: readonly { materialId: string }[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const pair of pairs) {
    counts[pair.materialId] = (counts[pair.materialId] ?? 0) + 1;
  }
  return counts;
}

export function attachMaterialUsageCounts<
  T extends {
    id: string;
    _count: { quotationItems: number; saleItems: number };
  },
>(
  materials: readonly T[],
  approvedCounts: Readonly<Record<string, number>>,
): Array<Omit<T, "_count"> & MaterialUsageCounts> {
  return materials.map(({ _count, ...material }) => ({
    ...material,
    quotationItemCount: _count.quotationItems,
    saleItemCount: _count.saleItems,
    approvedUnconvertedQuotationCount: approvedCounts[material.id] ?? 0,
  }));
}

export const MATERIAL_UNIT_LOCKED_MESSAGE = "Units cannot change while this product has stock or quotation/sale records. Create a separate product for the new unit.";

export function isMaterialUnitLocked(stockQuantity: number, usage?: Partial<MaterialUsageCounts> | null): boolean {
  return stockQuantity !== 0 || isMaterialDeletionBlocked(usage);
}
