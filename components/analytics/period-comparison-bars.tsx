import { DataReveal } from "@/components/analytics/data-reveal";

export function PeriodComparisonBars({
  current,
  previous,
  currentLabel = "This period",
  previousLabel,
  formatValue,
  ariaLabel,
}: {
  current: number;
  previous: number;
  currentLabel?: string;
  previousLabel: string;
  formatValue: (value: number) => string;
  ariaLabel?: string;
}) {
  const maxValue = Math.max(current, previous, 1);
  const rows = [
    { label: currentLabel, value: current, color: "bg-success-solid" },
    { label: previousLabel, value: previous, color: "bg-chart-previous" },
  ];

  return (
    <div
      className="space-y-2.5"
      role="img"
      aria-label={
        ariaLabel ??
        `Comparison: ${currentLabel} ${formatValue(current)}; ${previousLabel} ${formatValue(previous)}.`
      }
    >
      {rows.map((row) => (
        <div key={row.label}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate text-ink-muted">{row.label}</span>
            <span className="shrink-0 font-medium tabular-nums text-ink-label">
              {formatValue(row.value)}
            </span>
          </div>
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-chart-track">
            <DataReveal
              signature={`${current}:${previous}`}
              kind="bar"
              className={`h-full origin-left rounded-full ${row.color}`}
              style={{ width: `${(row.value / maxValue) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
