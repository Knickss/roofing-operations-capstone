export type PendingPosRequest = {
  idempotencyKey: string;
  body: string;
  summary: { customerName: string; paymentMethod: string; amount: number };
};

export function pendingPosStorageKey(userId: string, scope: string): string {
  return `roofing:pos:pending:v1:${encodeURIComponent(userId)}:${encodeURIComponent(scope)}`;
}

export function readPendingPosRequest(storage: Pick<Storage, "getItem">, key: string): PendingPosRequest | null {
  const saved = storage.getItem(key);
  if (saved === null) return null;
  const value: unknown = JSON.parse(saved);
  if (!value || typeof value !== "object" || !("idempotencyKey" in value) || typeof value.idempotencyKey !== "string" ||
      !("body" in value) || typeof value.body !== "string" || !("summary" in value)) throw new Error("Invalid pending payment. Review Sales History before continuing.");
  const summary = value.summary;
  const body: unknown = JSON.parse(value.body);
  if (!summary || typeof summary !== "object" || !("customerName" in summary) || typeof summary.customerName !== "string" ||
      !("paymentMethod" in summary) || typeof summary.paymentMethod !== "string" || !("amount" in summary) ||
      typeof summary.amount !== "number" || !Number.isFinite(summary.amount) || !body || typeof body !== "object" ||
      !("idempotencyKey" in body) || body.idempotencyKey !== value.idempotencyKey) throw new Error("Invalid pending payment. Review Sales History before continuing.");
  return { idempotencyKey: value.idempotencyKey, body: value.body,
    summary: { customerName: summary.customerName, paymentMethod: summary.paymentMethod, amount: summary.amount } };
}

// Authentication changes and timeouts cannot resolve an earlier uncertain write.
export function isDefinitivePosRejection(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
}
