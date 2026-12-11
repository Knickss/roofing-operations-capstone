import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function LoadingIndicator({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <span
      role="status"
      className={cn(
        "flex w-fit items-center justify-center gap-2 text-sm text-ink-muted",
        className,
      )}
    >
      <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />
      <span>{label}</span>
    </span>
  );
}
