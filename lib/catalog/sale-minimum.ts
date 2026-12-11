/** PostgreSQL integer bound; quantities remain whole selling units, never pack multiples. */
export const MAX_SALE_MINIMUM = 2_147_483_647;
export type MinimumMaterial = {
  id: string; name: string; unitType?: string | null; minimumSaleQuantity?: number | null; maximumSaleQuantity?: number | null;
};
export type MinimumLine = { materialId: string; quantity: number };
export type ProductMinimum = { materialId: string; unitType: string; minimum: number; maximum?: number | null; quantity: number };

export function readMinimumSnapshot(value: unknown): ProductMinimum[] | null {
  if (!value || typeof value !== "object" || !("version" in value) || (value.version !== 1 && value.version !== 2) ||
      !("products" in value) || !Array.isArray(value.products)) return null;
  const products: ProductMinimum[] = [];
  const rawProducts: readonly unknown[] = value.products;
  for (const raw of rawProducts) {
    if (!raw || typeof raw !== "object") return null;
    const product = raw as Record<string, unknown>;
    const { materialId, unitType, minimum, maximum, quantity } = product;
    if (typeof materialId !== "string" || (unitType !== "PIECE" && unitType !== "BOX") ||
        typeof minimum !== "number" || !Number.isSafeInteger(minimum) || minimum < 1 || minimum > MAX_SALE_MINIMUM ||
        typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < minimum ||
        products.some((saved) => saved.materialId === materialId)) return null;
    if (value.version === 2 && maximum !== null &&
        (typeof maximum !== "number" || !Number.isSafeInteger(maximum) || maximum < minimum || maximum > MAX_SALE_MINIMUM || quantity > maximum)) return null;
    // Version 1 predates maximums and must never inherit a later catalog cap.
    products.push({ materialId, unitType, minimum, quantity, ...(value.version === 2 ? { maximum: maximum as number | null } : {}) });
  }
  return products;
}

export function saleMinimum(material: Pick<MinimumMaterial, "unitType" | "minimumSaleQuantity">): number | null {
  return material.unitType === "PIECE" || material.unitType === "BOX" ? material.minimumSaleQuantity ?? 1 : null;
}

export function saleMaximum(material: Pick<MinimumMaterial, "unitType" | "maximumSaleQuantity">): number | null {
  return material.unitType === "PIECE" || material.unitType === "BOX" ? material.maximumSaleQuantity ?? null : null;
}

export function saleQuantityHint(material: Pick<MinimumMaterial, "unitType" | "minimumSaleQuantity" | "maximumSaleQuantity">): string | null {
  const minimum = saleMinimum(material);
  if (minimum === null) return null;
  const maximum = saleMaximum(material);
  const unit = material.unitType === "BOX" ? "boxes" : "pieces";
  return `${maximum === null ? `Minimum ${minimum.toLocaleString("en-US")}` : `${minimum.toLocaleString("en-US")}–${maximum.toLocaleString("en-US")}`} ${unit}, combined across colors and lines.`;
}

/** Aggregate by product across colors and duplicate lines. Meters deliberately have no rule. */
export function productMinimums(lines: readonly MinimumLine[], materials: readonly MinimumMaterial[]): ProductMinimum[] {
  const totals = new Map<string, number>();
  for (const line of lines) totals.set(line.materialId, (totals.get(line.materialId) ?? 0) + line.quantity);
  return materials.flatMap((material) => {
    const quantity = totals.get(material.id);
    const minimum = saleMinimum(material);
    return quantity === undefined || minimum === null ? [] : [{ materialId: material.id, unitType: material.unitType!, minimum, maximum: saleMaximum(material), quantity }];
  });
}

export function minimumQuantityIssues(lines: readonly MinimumLine[], materials: readonly MinimumMaterial[]) {
  const byId = new Map(materials.map((material) => [material.id, material]));
  return productMinimums(lines, materials).flatMap((group) => {
    const whole = Number.isSafeInteger(group.quantity) && group.quantity > 0 &&
      lines.filter((line) => line.materialId === group.materialId).every((line) => Number.isSafeInteger(line.quantity) && line.quantity > 0);
    if (whole && group.quantity >= group.minimum && (group.maximum == null || group.quantity <= group.maximum)) return [];
    const name = byId.get(group.materialId)!.name;
    const unit = group.unitType === "BOX" ? "boxes" : "pieces";
    const above = whole && group.maximum != null && group.quantity > group.maximum;
    return [{ ...group, code: above ? "ABOVE_SALE_MAXIMUM" : "BELOW_SALE_MINIMUM", message: whole
      ? `${name}: ${above ? `maximum ${group.maximum}` : `minimum ${group.minimum}`} ${unit}; entered ${group.quantity} across all colors and lines.`
      : `${name}: enter positive safe whole counts for pieces and boxes.` }];
  });
}

export function quantityRevisionLabel(issues: readonly { code: string }[]): string {
  const above = issues.some((issue) => issue.code === "ABOVE_SALE_MAXIMUM");
  const below = issues.some((issue) => issue.code !== "ABOVE_SALE_MAXIMUM");
  return `Needs revision — quantity ${above ? below ? "outside current limits" : "above current maximum" : "below current minimum"}`;
}

export function quotationMinimumMessage(q: {
  effectiveAcceptanceId?: string | null; sale?: unknown;
  items: readonly (MinimumLine & { material: MinimumMaterial })[];
}): string | null {
  // Genuine acceptance (including pre-feature events) preserves agreed quantities.
  if (q.effectiveAcceptanceId || q.sale) return null;
  const materials = [...new Map(q.items.map((line) => [line.materialId, line.material])).values()];
  const issues = minimumQuantityIssues(q.items, materials);
  return issues.length ? `${quantityRevisionLabel(issues)}. ${issues.map((issue) => issue.message).join(" ")}` : null;
}
