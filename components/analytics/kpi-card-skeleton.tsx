import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function KpiCardSkeleton({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <Card
      aria-busy="true"
      aria-label={`Loading ${label}`}
      className={cn(
        "h-full min-h-56 justify-between gap-3 rounded-2xl border-0 py-5 shadow-sm ring-line",
        className,
      )}
    >
      <CardHeader className="space-y-2 px-5">
        <CardTitle className="text-sm font-medium text-ink-body">{label}</CardTitle>
        <Skeleton aria-hidden="true" className="h-8 w-28 bg-surface-muted motion-reduce:animate-none" />
      </CardHeader>
      <CardContent aria-hidden="true" className="px-5">
        <Skeleton className="h-20 w-full bg-surface-muted motion-reduce:animate-none" />
      </CardContent>
    </Card>
  );
}
