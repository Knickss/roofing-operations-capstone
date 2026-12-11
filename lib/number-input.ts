type NumberStepOptions = {
  increment: number;
  min: number;
  max?: number;
};

function decimalPlaces(value: number): number {
  const [digits, exponent = "0"] = String(value).split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(exponent));
}

/** Return null when an arrow should leave the field unchanged. */
export function stepNumberInput(
  value: string,
  direction: 1 | -1,
  { increment, min, max = Infinity }: NumberStepOptions,
): string | null {
  if (!Number.isFinite(increment) || increment <= 0 || !Number.isFinite(min) || Number.isNaN(max) || max < min) return null;

  if (!value.trim()) {
    if (direction === -1) return null;
    const first = Math.max(min, increment);
    return first <= max ? String(first) : null;
  }

  const current = Number(value);
  if (!Number.isFinite(current)) return null;
  // Preserve entered decimal precision without introducing floating-point tails.
  const scale = 10 ** Math.max(decimalPlaces(current), decimalPlaces(increment));
  const currentUnits = Math.round(current * scale);
  const incrementUnits = Math.round(increment * scale);
  const nextUnits = currentUnits + direction * incrementUnits;
  if (!Number.isSafeInteger(currentUnits) || !Number.isSafeInteger(incrementUnits) || !Number.isSafeInteger(nextUnits)) return null;
  const next = nextUnits / scale;
  return next >= min && next <= max ? String(next) : null;
}
