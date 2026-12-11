"use client";

import { useRef, type ComponentProps } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { stepNumberInput } from "@/lib/number-input";

type NumberInputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "value" | "defaultValue" | "onChange" | "ref"
> & {
  value?: string | number;
  defaultValue?: string | number;
  numberLabel: string;
  increment?: number;
  onValueChange?: (value: string) => void;
};

/** Arrow increments and accepted measurement precision are deliberately separate. */
export function NumberInput({
  value,
  defaultValue,
  numberLabel,
  min = 0,
  max,
  step = 1,
  increment = step === "any" ? 1 : Number(step),
  onValueChange,
  onKeyDown,
  className,
  disabled,
  readOnly,
  inputMode = increment % 1 === 0 ? "numeric" : "decimal",
  ...props
}: NumberInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function adjust(direction: 1 | -1) {
    if (disabled || readOnly) return;
    const input = inputRef.current;
    if (!input) return;
    const next = stepNumberInput(input.value, direction, {
      increment,
      min: Number(min),
      max: max === undefined ? undefined : Number(max),
    });
    if (next !== null) {
      // Uncontrolled catalog forms still use native FormData and form reset.
      if (value === undefined) input.value = next;
      onValueChange?.(next);
    }
    input.focus();
  }

  return (
    <div className="relative">
      <Input
        {...props}
        ref={inputRef}
        type="number"
        inputMode={inputMode}
        min={min}
        max={max}
        step={step}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => onValueChange?.(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (!event.defaultPrevented && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            adjust(event.key === "ArrowUp" ? 1 : -1);
          }
        }}
        className={cn(
          "pr-8 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          className,
        )}
      />
      <div className="absolute inset-y-1 right-1 flex w-5 flex-col">
        {([1, -1] as const).map((direction) => (
          <button
            key={direction}
            type="button"
            tabIndex={-1}
            aria-label={`${direction === 1 ? "Increase" : "Decrease"} ${numberLabel}`}
            disabled={disabled || readOnly}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => adjust(direction)}
            className="flex min-h-0 flex-1 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
          >
            {direction === 1 ? <ChevronUp className="size-3" aria-hidden /> : <ChevronDown className="size-3" aria-hidden />}
          </button>
        ))}
      </div>
    </div>
  );
}

type LengthInputProps = Omit<NumberInputProps, "numberLabel" | "increment" | "min" | "step"> & {
  measurementLabel: string;
};

export function LengthInput({ measurementLabel, ...props }: LengthInputProps) {
  return <NumberInput {...props} numberLabel={measurementLabel} min="0.001" step="0.001" increment={0.01} />;
}
