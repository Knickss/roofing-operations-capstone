"use client";

import type { KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

type SegmentedControlOption<T extends string> = {
  value: T;
  label: string;
};

type SegmentedControlProps<T extends string> = {
  value: T | null;
  onValueChange: (value: T) => void;
  options: ReadonlyArray<SegmentedControlOption<T>>;
  "aria-label": string;
  className?: string;
  disabled?: boolean;
};

export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  "aria-label": ariaLabel,
  className,
  disabled = false,
}: SegmentedControlProps<T>) {
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }

    event.preventDefault();
    const currentIndex = Math.max(
      options.findIndex((option) => option.value === value),
      0,
    );
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % options.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else {
      nextIndex = options.length - 1;
    }

    const next = options[nextIndex];
    if (!next) return;
    onValueChange(next.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="radio"]',
    );
    buttons[nextIndex]?.focus();
  }

  const focusableValue = value ?? options[0]?.value;

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      onKeyDown={handleKeyDown}
      className={cn(
        "inline-flex h-auto min-h-9 w-fit max-w-full flex-wrap items-center rounded-lg bg-muted p-0.75 text-muted-foreground",
        className,
      )}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            disabled={disabled}
            aria-checked={selected}
            tabIndex={option.value === focusableValue ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            className={cn(
              "inline-flex h-8 items-center justify-center rounded-md border border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              selected && "bg-background text-foreground shadow-sm dark:bg-primary dark:text-primary-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
