import type { ReactNode } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { DeltaBadge } from "@/components/analytics/delta-badge";

export type KpiTone = "slate" | "red" | "emerald" | "amber" | "blue";

export function KpiCard({
  label,
  value,
  previousLabel,
  delta,
  deltaComparisonLabel = "previous period",
  icon,
  tone = "slate",
  presentation = "default",
  chart,
  headingAction,
  className,
}: {
  label: ReactNode;
  value: string;
  previousLabel?: string;
  delta?: number | null;
  deltaComparisonLabel?: string;
  icon?: ReactNode;
  tone?: KpiTone;
  presentation?: "default" | "summary";
  chart?: ReactNode;
  headingAction?: ReactNode;
  className?: string;
}) {
  const tones = {
    slate: "bg-surface-muted text-ink-label",
    red: "bg-brand-soft text-brand-text",
    emerald: "bg-success-soft text-success",
    amber: "bg-warning-soft text-warning",
    blue: "bg-info-soft text-info",
  };

  return (
    <Card
      className={cn(
        "gap-3 border-0 py-5 shadow-sm ring-line",
        presentation === "summary" && "h-full justify-between rounded-2xl",
        className,
      )}
    >
      <CardHeader className="flex flex-row items-start justify-between px-5">
        <KpiHeading label={label} value={value} />
        {headingAction || icon ? (
          <div className="flex shrink-0 items-center gap-2">
            {headingAction}
            {icon ? (
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-xl",
                  tones[tone],
                )}
              >
                {icon}
              </div>
            ) : null}
          </div>
        ) : null}
      </CardHeader>
      {chart ? <CardContent className="px-5">{chart}</CardContent> : null}
      <CardContent className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5">
        {previousLabel ? (
          <p className="text-sm text-ink-muted">{previousLabel}</p>
        ) : null}
        {delta !== undefined ? (
          presentation === "summary" ? (
            <p
              className={cn(
                "text-sm font-medium",
                delta === null || delta === 0
                  ? "text-ink-muted"
                  : delta > 0
                    ? "text-success"
                    : "text-danger",
              )}
            >
              {formatDeltaText(delta, deltaComparisonLabel)}
            </p>
          ) : (
            <DeltaBadge value={delta} />
          )
        ) : null}
      </CardContent>
    </Card>
  );
}

function KpiHeading({
  label,
  value,
}: {
  label: ReactNode;
  value: string;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <CardTitle className="text-sm font-medium text-ink-body">
        {label}
      </CardTitle>
      <p className="text-2xl font-semibold tracking-tight tabular-nums text-ink-strong">
        {value}
      </p>
    </div>
  );
}

function formatDeltaText(
  value: number | null,
  comparisonLabel = "previous period",
): string {
  if (value === null) {
    return comparisonLabel === "previous period"
      ? "New this period"
      : `New vs ${comparisonLabel}`;
  }
  if (value === 0) return "No change";
  return `${Math.abs(value).toLocaleString("en-PH", {
    maximumFractionDigits: 1,
  })}% ${value > 0 ? "higher" : "lower"} than ${comparisonLabel}`;
}
