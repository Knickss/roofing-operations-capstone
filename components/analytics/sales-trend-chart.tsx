"use client";

import { useId, useMemo } from "react";
import type { AnalyticsGranularity } from "@/lib/analytics-types";
import type { SalesTrendPoint } from "@/lib/analytics-trend";
import { buildSalesTrendPlot, salesTrendLabelIndices, TREND_PLOT_SIZE } from "@/lib/sales-trend-plot";
import { formatCurrency } from "@/lib/formatters";
import { DataReveal } from "@/components/analytics/data-reveal";
import { useChartKeyboardNavigation } from "@/components/analytics/chart-keyboard";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function SalesTrendChart({ points, granularity }: {
  points: SalesTrendPoint[];
  granularity: AnalyticsGranularity;
}) {
  const revealClipId = useId();
  const keyboard = useChartKeyboardNavigation(points);
  const plot = useMemo(() => buildSalesTrendPlot(points), [points]);
  const labels = useMemo(() => {
    const compact = new Set(salesTrendLabelIndices(points.length, 3));
    return salesTrendLabelIndices(points.length, 5).map(index => ({ index, compact: compact.has(index) }));
  }, [points.length]);
  const signature = useMemo(() => JSON.stringify([granularity, points]), [granularity, points]);
  const hasActivity = points.some(point => point.periodAmount > 0);

  return <div className="relative mt-6 h-72 sm:h-80 xl:h-auto xl:min-h-80 xl:flex-1">
    <DataReveal signature={signature} kind="plot" className="@container absolute inset-0 grid grid-cols-[4rem_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_2.25rem] pt-2 pr-2">
      <div aria-hidden="true" className="relative mr-2 text-right text-[11px] text-[var(--chart-axis)]">
        {plot.ticks.map(tick => <span key={tick.value} className="absolute inset-x-0 -translate-y-1/2 tabular-nums" style={{ top: `${tick.y / TREND_PLOT_SIZE * 100}%` }}>
          {formatChartAxis(tick.value)}
        </span>)}
      </div>
      <div className="relative min-w-0" role="group" aria-label="Running sales chart" onKeyDown={keyboard.onKeyDown} onFocus={keyboard.onFocus}>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${TREND_PLOT_SIZE} ${TREND_PLOT_SIZE}`} preserveAspectRatio="none">
          <defs>
            <clipPath id={revealClipId} clipPathUnits="userSpaceOnUse">
              <rect data-reveal-target="" x={-20} y={-20} width={TREND_PLOT_SIZE + 40} height={TREND_PLOT_SIZE + 40} />
            </clipPath>
          </defs>
          {plot.ticks.map(tick => <line key={tick.value} x1={0} x2={TREND_PLOT_SIZE} y1={tick.y} y2={tick.y} stroke="var(--chart-grid)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
          <g clipPath={`url(#${revealClipId})`}>
            <path d={plot.currentArea} fill="var(--success-solid)" fillOpacity={0.12} />
            <path d={plot.currentLine} fill="none" stroke="var(--success-solid)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
            <path d={plot.previousLine} fill="none" stroke="var(--chart-previous)" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
          </g>
        </svg>
        {points.map((point, index) => {
          const position = plot.coordinates[index];
          const previous = plot.coordinates[index - 1];
          const next = plot.coordinates[index + 1];
          const left = previous ? (previous.x + position.x) / 2 : 0;
          const right = next ? (position.x + next.x) / 2 : TREND_PLOT_SIZE;
          return <Tooltip key={point.key}>
            <TooltipTrigger asChild>
              <button type="button" tabIndex={index === keyboard.tabStopIndex ? 0 : -1}
                aria-label={`${point.label}: ${formatCurrency(point.current)} running total`}
                className="group absolute inset-y-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ left: `${left / TREND_PLOT_SIZE * 100}%`, width: `${(right - left) / TREND_PLOT_SIZE * 100}%` }}>
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 border-l border-[var(--chart-grid)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  style={{ left: `${(position.x - left) / (right - left) * 100}%` }} />
                <span aria-hidden="true" className={`pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-success-solid ${points.length === 1 ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
                  style={{ left: `${(position.x - left) / (right - left) * 100}%`, top: `${position.y / TREND_PLOT_SIZE * 100}%` }} />
                {position.previousY !== null ? (
                  <span aria-hidden="true" className={`pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--chart-previous)] ${previous?.previousY == null && next?.previousY == null ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
                    style={{ left: `${(position.x - left) / (right - left) * 100}%`, top: `${position.previousY / TREND_PLOT_SIZE * 100}%` }} />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="border border-line bg-popover text-popover-foreground [&>svg]:hidden">
              <SalesTrendDetails point={point} granularity={granularity} />
            </TooltipContent>
          </Tooltip>;
        })}
      </div>
      <div aria-hidden="true" />
      <div aria-hidden="true" className="relative text-[11px] text-[var(--chart-axis)]">
        {labels.map(({ index, compact }) => <span key={points[index].key}
          className={`absolute top-2 whitespace-nowrap ${compact ? "" : "hidden @[30rem]:block"} ${points.length === 1 || (index !== 0 && index !== points.length - 1) ? "-translate-x-1/2" : index === 0 ? "" : "-translate-x-full"}`}
          style={{ left: `${plot.coordinates[index].x / TREND_PLOT_SIZE * 100}%` }}>{points[index].label}</span>)}
      </div>
    </DataReveal>
    {!hasActivity ? <p className="pointer-events-none absolute inset-x-0 top-1/2 text-center text-sm text-ink-muted">No sales in this period</p> : null}
    <div className="sr-only">
      <table>
        <caption>Sales trends</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Sales</th>
            <th scope="col">Running total</th>
            <th scope="col">Previous running total</th>
          </tr>
        </thead>
        <tbody>
          {points.map(point => (
            <tr key={point.key}>
              <th scope="row">{point.label}</th>
              <td>{formatCurrency(point.periodAmount)}</td>
              <td>{formatCurrency(point.current)}</td>
              <td>{point.previous === null ? "—" : formatCurrency(point.previous)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </div>;
}

function formatChartAxis(value: number) {
  return value === 0 ? "₱0" : `₱${Intl.NumberFormat("en-PH", { notation: "compact", maximumFractionDigits: 1 }).format(value)}`;
}

function SalesTrendDetails({ point, granularity }: { point: SalesTrendPoint; granularity: AnalyticsGranularity }) {
  return <div className="text-xs">
    <p className="font-medium text-ink-body">{point.label}</p>
    <p className="mt-1 text-ink-muted">Running total</p>
    <p className="font-semibold tabular-nums text-ink-strong">{formatCurrency(point.current)}</p>
    <p className="mt-1 text-ink-muted">Sales that {granularity}</p>
    <p className="font-semibold tabular-nums text-ink-strong">{formatCurrency(point.periodAmount)}</p>
    {point.previousLabel ? <>
      <p className="mt-2 font-medium text-ink-body">Previous period · {point.previousLabel}</p>
      <p className="mt-0.5 text-ink-muted">Previous running total</p>
      <p className="font-semibold tabular-nums text-ink-strong">{formatCurrency(point.previous ?? 0)}</p>
    </> : null}
  </div>;
}
