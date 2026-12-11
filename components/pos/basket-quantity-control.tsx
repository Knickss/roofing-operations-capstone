"use client";

import { useId, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/formatters";
import { formatCartItemName, type CartItem } from "@/lib/pos/cart";
import { formatBillingUnit } from "@/lib/roof-sheet-requirements";

export function BasketQuantityControl({ item, onQuantityChange, onRemove, disabled }: {
  item: CartItem;
  onQuantityChange: (quantity: number) => string | null;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = formatCartItemName(item.material.name, item.selectedColor);
  const draftQuantity = draft === null ? item.quantity : /^\d+(?:\.\d*)?$/.test(draft.trim()) ? Number(draft) : NaN;

  function applyQuantity(quantity: number) {
    const message = onQuantityChange(quantity);
    setDraft(null);
    setError(message ? `${message} Quantity remains ${item.quantity}.` : null);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs tabular-nums text-ink-muted">
          {formatCurrency(item.customPrice)} / <span className="whitespace-nowrap">{formatBillingUnit(item.material.unitType)}</span>
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex h-8 items-center rounded-lg bg-surface-muted p-0.5">
            <Button
              type="button" variant="ghost" size="icon"
              aria-label={draftQuantity === 1 ? `Remove ${name} from basket` : `Decrease quantity for ${name}`}
              className="size-7 text-ink-body hover:bg-surface"
              disabled={disabled || draftQuantity < 1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (draftQuantity === 1) onRemove();
                else applyQuantity(draftQuantity - 1);
              }}
            >
              <Minus className="size-4" />
            </Button>
            <Input
              type="text"
              inputMode={item.material.unitType === "METER" ? "decimal" : "numeric"}
              aria-label={`Quantity for ${name}`}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              title="Enter quantity"
              value={draft ?? String(item.quantity)}
              disabled={disabled}
              className="h-7 w-14 border-transparent bg-surface px-1 text-center text-sm font-semibold tabular-nums focus-visible:ring-2"
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => { setDraft(event.target.value); setError(null); }}
              onBlur={() => { if (draft !== null) applyQuantity(draftQuantity); }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setDraft(null);
                  setError(null);
                }
              }}
            />
            <Button
              type="button" variant="ghost" size="icon"
              aria-label={`Increase quantity for ${name}`}
              className="size-7 text-ink-body hover:bg-surface"
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyQuantity(draftQuantity + 1)}
            >
              <Plus className="size-4" />
            </Button>
          </div>
          <Button
            type="button" variant="ghost" size="icon"
            aria-label={`Remove ${name} from basket`}
            className="size-8 text-ink-muted hover:bg-danger-soft hover:text-danger"
            disabled={disabled}
            onClick={onRemove}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      {error ? <p id={errorId} role="alert" className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
