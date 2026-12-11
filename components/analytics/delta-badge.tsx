import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatPercentChange } from "@/lib/formatters";

export function DeltaBadge({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <Badge
        variant="outline"
        className="border-line bg-surface-subtle text-ink-body"
      >
        <Minus className="size-3" />
        New
      </Badge>
    );
  }

  if (value === 0) {
    return (
      <Badge
        variant="outline"
        className="border-line bg-surface-subtle text-ink-body"
      >
        <Minus className="size-3" />
        0%
      </Badge>
    );
  }

  const isUp = value > 0;
  return (
    <Badge
      variant="outline"
      className={
        isUp
          ? "border-success-line bg-success-soft text-success"
          : "border-danger-line bg-danger-soft text-danger"
      }
    >
      {isUp ? (
        <ArrowUpRight className="size-3" />
      ) : (
        <ArrowDownRight className="size-3" />
      )}
      {formatPercentChange(value)}
    </Badge>
  );
}
