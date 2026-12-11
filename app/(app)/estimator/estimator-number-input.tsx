"use client";

import type { ComponentProps } from "react";
import { NumberInput } from "@/components/length-input";

type EstimatorNumberInputProps = ComponentProps<typeof NumberInput> & {
  id: string;
  value: string | number;
  decimalPlaces?: number;
  limitNotice?: string | null;
};

/** Presentation feedback only; calculation and server validation remain authoritative. */
export function EstimatorNumberInput({
  decimalPlaces, limitNotice, ...props
}: EstimatorNumberInputProps) {
  const { id, value, numberLabel, min = 0, max, step = 1, title } = props;
  const number = Number(value);
  let notice: string | null = null;
  if (String(value).trim()) {
    if (!Number.isFinite(number)) {
      notice = `Enter a valid number for ${numberLabel}.`;
    } else if (number < Number(min)) {
      notice = `Enter at least ${min} for ${numberLabel}.`;
    } else if (max !== undefined && number > Number(max)) {
      notice = title ?? `Maximum ${max} for ${numberLabel}.`;
    } else if (step === 1 || step === "1") {
      if (!Number.isSafeInteger(number)) notice = `Enter a whole number for ${numberLabel}.`;
    } else if (decimalPlaces !== undefined &&
        Math.round(number * 10 ** decimalPlaces) / 10 ** decimalPlaces !== number) {
      notice = `Use at most ${decimalPlaces} decimal places for ${numberLabel}.`;
    }
    notice ??= limitNotice ?? null;
  }
  const describedBy = [props["aria-describedby"], notice ? `${id}-limit` : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-2">
      <NumberInput {...props} aria-invalid={notice ? true : props["aria-invalid"]} aria-describedby={describedBy} />
      {notice ? <p id={`${id}-limit`} className="text-xs text-destructive" role="alert">{notice}</p> : null}
    </div>
  );
}

export function EstimatorLengthInput({ measurementLabel, ...props }: Omit<EstimatorNumberInputProps, "numberLabel" | "increment" | "min" | "step"> & {
  measurementLabel: string;
}) {
  return <EstimatorNumberInput {...props} numberLabel={measurementLabel} min="0.001" step="0.001" increment={0.01} />;
}
