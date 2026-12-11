export const MATERIAL_IN_USE_MESSAGE =
  "This product is used in saved quotations or sales records and cannot be deleted. Archive it instead to hide it from inventory, the estimator, and sales.";

export class MaterialDeleteError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "MaterialDeleteError";
    this.status = status;
    this.code = code;
  }
}

export type MaterialDeleteStore = {
  findById(id: string): Promise<{ id: string } | null>;
  countQuotationItems(id: string): Promise<number>;
  countSaleItems(id: string): Promise<number>;
  deleteById(id: string): Promise<void>;
};

function prismaErrorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return null;
}

export function isPrismaForeignKeyError(error: unknown): boolean {
  const code = prismaErrorCode(error);
  return code === "P2003" || code === "P2014";
}

function notFoundError() {
  return new MaterialDeleteError(
    "Material not found.",
    404,
    "MATERIAL_NOT_FOUND",
  );
}

function inUseError() {
  return new MaterialDeleteError(
    MATERIAL_IN_USE_MESSAGE,
    409,
    "MATERIAL_IN_USE",
  );
}

export async function deleteMaterialIfUnreferenced(
  id: string,
  store: MaterialDeleteStore,
): Promise<{ id: string }> {
  const existing = await store.findById(id);
  if (!existing) {
    throw notFoundError();
  }

  const [quotationItems, saleItems] = await Promise.all([
    store.countQuotationItems(id),
    store.countSaleItems(id),
  ]);

  if (quotationItems > 0 || saleItems > 0) {
    throw inUseError();
  }

  try {
    await store.deleteById(id);
  } catch (error) {
    if (isPrismaForeignKeyError(error)) {
      throw inUseError();
    }
    if (prismaErrorCode(error) === "P2025") {
      throw notFoundError();
    }
    throw error;
  }

  return { id: existing.id };
}
