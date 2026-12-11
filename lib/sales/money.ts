/** Round to cents, with half-cent ties toward positive infinity (Math.round). */
export function roundMoney(value: number): number {
  const cents = value * 100;
  const halfCent = Math.floor(cents) + 0.5;
  // Multiplication/conversion can put an exact tie a few floating-point bits
  // below the boundary. Scale the tolerance with the amount, but cap it far
  // below a cent so large values cannot shift meaningful fractional cents.
  const tolerance = Math.min(
    Number.EPSILON * Math.max(1, Math.abs(cents)) * 2,
    0.0000001,
  );
  return (
    Math.abs(cents - halfCent) <= tolerance
      ? Math.ceil(cents)
      : Math.round(cents)
  ) / 100;
}

/** Stored quotation amounts are nonnegative, finite, safe, and already in cents. */
export function isStoredMoneyAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER / 100 && roundMoney(value) === value;
}
