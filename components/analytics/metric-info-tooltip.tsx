"use client";

import { useState } from "react";
import { Info } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export const SALES_COUNTING_HINT =
  "Sales are recorded once when the initial down payment is received, using the quotation's full amount. Later installment collections only reduce the outstanding balance and do not increase sales or transaction count.";

export function MetricInfoTooltip({
  label,
  content,
}: {
  label: string;
  content: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          className="inline-flex size-4 shrink-0 cursor-help items-center justify-center rounded-full text-ink-body transition-colors hover:text-ink-emphasis focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onPointerDown={(event) => {
            event.preventDefault();
            setOpen(true);
          }}
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        sideOffset={6}
        className="max-w-72 text-left leading-relaxed text-pretty whitespace-normal"
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
