"use client";

import { useCallback, useMemo, useState } from "react";
import { useScreenLoader } from "@/components/screen-refresh";
import Link from "next/link";
import {
  Cell,
  Pie,
  PieChart,
  Tooltip,
} from "recharts";
import { ArrowRight, ArrowUpRight, CalendarDays, Download, Loader2, TrendingUp } from "lucide-react";
import { useCurrentUser } from "@/components/app-shell";
import { downloadServerCsv } from "@/lib/download-export";
import { KpiCard } from "@/components/analytics/kpi-card";
import { KpiCardSkeleton } from "@/components/analytics/kpi-card-skeleton";
import { DataReveal } from "@/components/analytics/data-reveal";
import { SalesTrendChart } from "@/components/analytics/sales-trend-chart";
import { useChartKeyboardNavigation } from "@/components/analytics/chart-keyboard";
import {
  MetricInfoTooltip,
  SALES_COUNTING_HINT,
} from "@/components/analytics/metric-info-tooltip";
import { PeriodComparisonBars } from "@/components/analytics/period-comparison-bars";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip as BucketTooltip,
  TooltipContent as BucketTooltipContent,
  TooltipTrigger as BucketTooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  AnalyticsGranularity,
  AnalyticsResponse,
  BestSellerQuantity,
  CategorySalesPoint,
  RevenueSeriesPoint,
} from "@/lib/analytics-types";
import {
  addCalendarDays,
  daysInclusive,
  manilaToday,
  startOfMonth,
  startOfWeekMonday,
  startOfYear,
} from "@/lib/analytics-dates";
import {
  buildCumulativeSalesTrend,
} from "@/lib/analytics-trend";
import {
  CATALOG_CATEGORIES,
  formatCategoryLabel,
} from "@/lib/catalog/constants";
import { formatBillingUnit } from "@/lib/roof-sheet-requirements";
import {
  formatCompactNumber,
  formatCurrency,
  formatDateTime,
  formatDateShort,
  formatNumber,
} from "@/lib/formatters";
import {
  POS_HISTORY_PATH,
  posQuotationSalesHref,
  posSaleHistoryHref,
} from "@/lib/pos/cart";
import { roundMoney } from "@/lib/sales/money";
import {
  formatSalePaymentMethod,
  type OutstandingSale,
  type PaymentSalesSummary,
} from "@/lib/sales/types";

type QuickRange = "today" | "week" | "month" | "year" | "custom";
type CategoryChartDatum = CategorySalesPoint & { label: string; color: string };

const CATEGORY_PIE_SIZE = 192;

const QUICK_RANGES: ReadonlyArray<readonly [Exclude<QuickRange, "custom">, string]> = [
  ["today", "Today"],
  ["week", "This week"],
  ["month", "This month"],
  ["year", "This year"],
];

const TREND_BUCKET_UNIT: Record<AnalyticsGranularity, string> = {
  hour: "hour",
  day: "day",
  week: "week",
  month: "month",
};

const CATEGORY_COLORS: Record<(typeof CATALOG_CATEGORIES)[number], string> = {
  ROOFING: "var(--chart-roofing)",
  ACCESSORIES: "var(--chart-accessories)",
  HARDWARE: "var(--chart-hardware)",
  INSULATION: "var(--chart-insulation)",
  STRUCTURAL: "var(--chart-structural)",
  SPANDREL: "var(--chart-spandrel)",
  STEEL_DECKING: "var(--chart-decking)",
};

function resolveQuickRange(preset: Exclude<QuickRange, "custom">): {
  from: string;
  to: string;
} {
  const today = manilaToday();
  if (preset === "today") return { from: today, to: today };
  if (preset === "week") return { from: startOfWeekMonday(today), to: today };
  if (preset === "month") return { from: startOfMonth(today), to: today };
  return { from: startOfYear(today), to: today };
}

function formatProductQuantities(quantities: BestSellerQuantity[]): string {
  return quantities
    .map(
      (entry) =>
        `${formatCompactNumber(entry.quantitySold)} ${formatBillingUnit(
          entry.unitType,
          entry.quantitySold,
        )}${entry.unitType === "METER" ? " billed" : ""}`,
    )
    .join(" · ");
}

function formatRange(from: string, to: string): string {
  if (from === to) return formatDateShort(from);
  return `${formatDateShort(from)} – ${formatDateShort(to)}`;
}

function formatCompactRange(from: string, to: string): string {
  const [startYear, startMonth, startDay] = from.split("-").map(Number);
  const [endYear, endMonth, endDay] = to.split("-").map(Number);
  const monthName = (year: number, month: number) =>
    new Intl.DateTimeFormat("en-PH", {
      month: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month - 1, 1)));

  if (from === to) {
    return `${monthName(startYear, startMonth)} ${startDay}, ${startYear}`;
  }

  if (startYear === endYear && startMonth === endMonth) {
    return `${monthName(startYear, startMonth)} ${startDay}–${endDay}, ${endYear}`;
  }

  if (startYear === endYear) {
    return `${monthName(startYear, startMonth)} ${startDay} – ${monthName(endYear, endMonth)} ${endDay}, ${endYear}`;
  }

  return `${monthName(startYear, startMonth)} ${startDay}, ${startYear} – ${monthName(endYear, endMonth)} ${endDay}, ${endYear}`;
}

export default function AnalyticsPage() {
  const today = useMemo(() => manilaToday(), []);
  const initialRange = useMemo(() => resolveQuickRange("month"), []);
  const [quickRange, setQuickRange] = useState<QuickRange>("month");
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [draftFrom, setDraftFrom] = useState(initialRange.from);
  const [draftTo, setDraftTo] = useState(initialRange.to);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [outstandingSales, setOutstandingSales] = useState<OutstandingSale[] | null>(null);
  const [outstandingError, setOutstandingError] = useState<string | null>(null);
  const [outstandingLoading, setOutstandingLoading] = useState(true);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [isRangeDialogOpen, setIsRangeDialogOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const user = useCurrentUser();

  async function exportPerformance() {
    if (isExporting) return;
    setIsExporting(true);
    setExportError(null);
    try {
      await downloadServerCsv(
        `/api/analytics/export?${new URLSearchParams({ from, to })}`,
        `sales-performance-${from}-to-${to}.csv`,
        { acceptResponse(response) {
          if (response.ok && (response.headers.get("X-Account-Id") !== user.id || response.headers.get("X-Account-Role") !== user.role)) {
            throw new Error("Your session or access changed. Reload this page.");
          }
          return true;
        } },
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Could not export sales performance.");
    } finally {
      setIsExporting(false);
    }
  }

  const applyQuickRange = useCallback((preset: Exclude<QuickRange, "custom">) => {
    const range = resolveQuickRange(preset);
    setQuickRange(preset);
    setFrom(range.from);
    setTo(range.to);
    setDraftFrom(range.from);
    setDraftTo(range.to);
    setRangeError(null);
  }, []);

  const applyCustomRange = useCallback((): boolean => {
    if (!draftFrom || !draftTo) {
      setRangeError("Select both a start and end date.");
      return false;
    }
    if (draftFrom > draftTo) {
      setRangeError("Start date must be on or before end date.");
      return false;
    }
    if (daysInclusive(draftFrom, draftTo) > 366) {
      setRangeError("Choose a date range of 366 days or fewer.");
      return false;
    }

    setRangeError(null);
    setQuickRange("custom");
    setFrom(draftFrom);
    setTo(draftTo);
    return true;
  }, [draftFrom, draftTo]);

  const openCustomRangeDialog = useCallback(() => {
    setDraftFrom(from);
    setDraftTo(to);
    setRangeError(null);
    setIsRangeDialogOpen(true);
  }, [from, to]);

  const loadAnalytics = useCallback(async (signal: AbortSignal) => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/analytics?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { cache: "no-store", signal },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Failed to load analytics.");
      }
      if (!signal.aborted) {
        setData((previous) => JSON.stringify(previous) === JSON.stringify(payload)
          ? previous : payload as AnalyticsResponse);
      }
    } catch (err) {
      if (!signal.aborted) {
        setError(err instanceof Error ? err.message : "Failed to load analytics.");
      }
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, [from, to]);
  const retryAnalytics = useScreenLoader(loadAnalytics);

  const loadOutstandingSales = useCallback(async (signal: AbortSignal) => {
    setOutstandingLoading(true);
    setOutstandingError(null);

    try {
      const response = await fetch("/api/sales/outstanding", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load outstanding invoices.");
      const payload = (await response.json()) as {
        items: OutstandingSale[];
      };
      if (!signal.aborted) {
        setOutstandingSales(payload.items);
      }
    } catch {
      if (!signal.aborted) setOutstandingError("Could not load outstanding invoices.");
    } finally {
      if (!signal.aborted) setOutstandingLoading(false);
    }
  }, []);
  const retryOutstanding = useScreenLoader(loadOutstandingSales);

  const openInvoiceCollections: PaymentSalesSummary = {
    collected: roundMoney(
      (outstandingSales ?? []).reduce((sum, sale) => sum + sale.amountPaid, 0),
    ),
    outstanding: roundMoney(
      (outstandingSales ?? []).reduce((sum, sale) => sum + sale.remainingBalance, 0),
    ),
  };
  const overdueSales = (outstandingSales ?? []).filter(
    (sale) => sale.collectionState === "OVERDUE",
  );
  const overdueCount = overdueSales.length;
  const bestSellers = data?.bestSellers;
  const topProducts = useMemo(() => bestSellers?.slice(0, 5) ?? [], [bestSellers]);
  const topProductsSignature = useMemo(() => JSON.stringify(
    topProducts.map(item => [item.materialId, item.revenue]),
  ), [topProducts]);
  const maxProductRevenue = Math.max(...topProducts.map((item) => item.revenue), 1);
  const periodComparison = data
    ? formatRange(data.previousRange.from, data.previousRange.to)
    : null;
  const headerPeriodLabel = data
    ? `${formatCompactRange(data.range.from, data.range.to)} · vs ${formatCompactRange(data.previousRange.from, data.previousRange.to)}`
    : formatCompactRange(from, to);
  const revenueSeries = data?.revenueSeries;
  const previousRevenueSeries = data?.previousRevenueSeries;
  const categorySales = data?.categorySales;
  const trendPoints = useMemo(() => revenueSeries && previousRevenueSeries
    ? buildCumulativeSalesTrend(revenueSeries, previousRevenueSeries)
    : [], [revenueSeries, previousRevenueSeries]);
  const categoryChartData = useMemo(() => categorySales?.map((item) => ({
    ...item,
    label: formatCategoryLabel(item.category),
    color: CATEGORY_COLORS[item.category as keyof typeof CATEGORY_COLORS] ?? "var(--chart-fallback)",
  })) ?? [], [categorySales]);

  return (
    <div className="space-y-6 pb-8">
      <header className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink-strong">
            Sales performance
          </h1>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="text-muted-foreground">{headerPeriodLabel}</p>
            {isLoading && !data ? (
              <p role="status" className="text-sm text-ink-muted">
                Loading sales performance…
              </p>
            ) : null}
            {outstandingLoading && outstandingSales !== null ? (
              <p role="status" className="text-sm text-ink-muted">Updating open invoices · all dates…</p>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            className="min-w-0 max-w-full"
            value={quickRange}
            onValueChange={(value) => {
              if (value === "custom") openCustomRangeDialog();
              else applyQuickRange(value as Exclude<QuickRange, "custom">);
            }}
          >
            <TabsList className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
              {QUICK_RANGES.map(([key, label]) => (
                <TabsTrigger key={key} value={key} disabled={isExporting} className="h-8">{label}</TabsTrigger>
              ))}
              <TabsTrigger value="custom" onClick={openCustomRangeDialog} disabled={isExporting} className="h-8 gap-1.5">
                <CalendarDays className="size-3.5" />
                {quickRange === "custom" ? "Custom range" : "Custom…"}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <Button variant="outline" disabled={isExporting} onClick={() => void exportPerformance()}>
            {isExporting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Download className="size-4" />}
            {isExporting ? "Exporting…" : "Export CSV"}
          </Button>
        </div>
      </header>

      {isExporting ? <p role="status" className="text-sm text-ink-muted">Generating CSV for {formatRange(from, to)}…</p> : null}
      {exportError ? <p role="alert" className="text-sm text-danger">{exportError}</p> : null}

      <Dialog open={isRangeDialogOpen} onOpenChange={setIsRangeDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose a date range</DialogTitle>
            <DialogDescription>
              Compare sales performance for up to 366 days ending today.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (applyCustomRange()) setIsRangeDialogOpen(false);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="analytics-from">From</Label>
                <Input
                  id="analytics-from"
                  type="date"
                  value={draftFrom}
                  max={today}
                  onChange={(event) => {
                    setDraftFrom(event.target.value);
                    setRangeError(null);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="analytics-to">To</Label>
                <Input
                  id="analytics-to"
                  type="date"
                  value={draftTo}
                  max={today}
                  onChange={(event) => {
                    setDraftTo(event.target.value);
                    setRangeError(null);
                  }}
                />
              </div>
            </div>
            {rangeError ? <p role="alert" className="text-sm text-danger">{rangeError}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsRangeDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="brand">
                Apply range
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-sm empty:hidden">
        {error ? <>
          <p role="alert" className="text-danger">
            {error}{data ? " Showing last loaded figures for the period above." : ""}
          </p>
          <Button variant="outline" size="sm" onClick={() => void retryAnalytics()}>Retry sales performance</Button>
        </> : null}
        {outstandingError ? <>
          <p role="alert" className="text-danger">
            {outstandingError}{outstandingSales !== null ? " Showing last loaded open invoices." : ""}
          </p>
          <Button variant="outline" size="sm" onClick={() => void retryOutstanding()}>Retry open invoices</Button>
        </> : null}
      </div>

      {isLoading && !data ? (
        <AnalyticsSkeleton />
      ) : data ? (
        <>
          <section
            aria-label="Sales summary"
            aria-busy={isLoading || outstandingLoading}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          >
            <KpiCard
              presentation="summary"
              label={
                <span className="inline-flex items-center gap-1">
                  Sales total
                  <MetricInfoTooltip
                    label="How sales total is counted"
                    content={SALES_COUNTING_HINT}
                  />
                </span>
              }
              value={formatCurrency(data.current.revenue)}
              icon={<TrendingUp className="size-4" />}
              tone="red"
              delta={data.deltas.revenue}
              chart={
                <PeriodComparisonBars
                  current={data.current.revenue}
                  previous={data.previous.revenue}
                  previousLabel={periodComparison ?? "Previous period"}
                  formatValue={formatCurrency}
                  ariaLabel={`Sales comparison: this period ${formatCurrency(data.current.revenue)}; previous period ${formatCurrency(data.previous.revenue)}.`}
                />
              }
            />
            <KpiCard
              presentation="summary"
              label="Completed sales"
              value={formatNumber(data.current.transactionCount)}
              delta={data.deltas.transactionCount}
              headingAction={
                <Link
                  href={POS_HISTORY_PATH}
                  aria-label="View transaction history"
                  title="View transaction history"
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body transition-colors hover:bg-surface-pressed hover:text-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <ArrowUpRight className="size-5" aria-hidden="true" />
                </Link>
              }
              chart={
                <TransactionMiniChart
                  points={data.revenueSeries}
                  granularity={data.granularity}
                  from={data.range.from}
                  to={data.range.to}
                />
              }
            />
            <OutstandingKpiCards
              outstandingSales={outstandingSales}
              openCollections={openInvoiceCollections}
              outstandingError={outstandingError}
              openCount={outstandingSales?.length ?? 0}
              overdueCount={overdueCount}
            />
          </section>

          <section className="grid gap-6 xl:grid-cols-12" aria-label="Sales charts" aria-busy={isLoading}>
            <div className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6 xl:col-span-8">
              <div className="flex shrink-0 flex-wrap items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-ink-strong">Running sales total</h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    Cumulative invoice sales compared with the previous period
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-ink-body">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 rounded-full bg-success-solid" aria-hidden="true" />
                    This period
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-block w-4 border-t-2 border-dashed border-chart-previous"
                      aria-hidden="true"
                    />
                    Previous period
                  </span>
                </div>
              </div>
              <SalesTrendChart points={trendPoints} granularity={data.granularity} />
            </div>

            <CategorySalesChart categories={categoryChartData} />
          </section>

          <section className="app-content-enter grid gap-6 xl:grid-cols-2" aria-label="Products and sales activity" aria-busy={isLoading}>
            <div className="min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6">
              <h2 className="text-lg font-semibold text-ink-strong">Top products</h2>
              <p className="mt-1 text-sm text-ink-muted">Ranked by revenue in the selected period</p>
              {topProducts.length === 0 ? (
                <EmptyState message="No products sold in this period." />
              ) : (
                <DataReveal signature={topProductsSignature} kind="bar" className="mt-5">
                  <ol className="space-y-4">
                    {topProducts.map((item, index) => (
                      <li key={item.materialId}>
                        <div className="flex items-start justify-between gap-4 text-sm">
                          <div className="flex min-w-0 items-start gap-3">
                            <span className="w-4 shrink-0 tabular-nums text-ink-faint">{index + 1}</span>
                            <div className="min-w-0">
                              <p className="wrap-break-word font-medium leading-5 text-ink">{item.name}</p>
                              <p className="mt-0.5 wrap-break-word text-xs text-ink-muted">
                                {item.sku ? `${item.sku} · ` : ""}{formatProductQuantities(item.quantities)}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 font-semibold tabular-nums text-ink-strong">{formatCurrency(item.revenue)}</span>
                        </div>
                        <div className="mt-2 ml-7 h-1.5 overflow-hidden rounded-full bg-surface-muted" role="img" aria-label={`${item.name}: ${formatCurrency(item.revenue)} in sales`}>
                          <div data-reveal-target="" className="h-full rounded-full bg-chart-current" style={{ width: `${(item.revenue / maxProductRevenue) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ol>
                </DataReveal>
              )}
            </div>
            <div className="min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-ink-strong">Recent sales</h2>
                  <p className="mt-1 text-sm text-ink-muted">Latest completed invoices in the selected period</p>
                </div>
                <Link href={POS_HISTORY_PATH} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:text-brand-emphasis">
                  View all <ArrowRight className="size-3.5" />
                </Link>
              </div>
              {data.recentTransactions.length === 0 ? (
                <EmptyState message="No sales recorded in this period." />
              ) : (
                <div className="mt-4 divide-y divide-line-subtle">
                  {data.recentTransactions.slice(0, 5).map((sale) => (
                    <Link key={sale.id} href={posSaleHistoryHref(sale.id)} className="flex items-start justify-between gap-3 py-3 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-ring">
                      <div className="min-w-0">
                        <p className="break-all font-mono text-xs font-semibold text-ink">{sale.invoiceNumber}</p>
                        <p className="mt-1 wrap-break-word text-xs text-ink-body">
                          {sale.customerName} · {formatDateShort(sale.createdAt)}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted">{formatSalePaymentMethod(sale.paymentMethod)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-sm font-semibold tabular-nums text-ink-strong">{formatCurrency(sale.totalAmount)}</p>
                        <p className="mt-0.5 text-xs text-ink-muted">{sale.itemCount} {sale.itemCount === 1 ? "item" : "items"}</p>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function OutstandingKpiCards({
  outstandingSales,
  openCollections,
  outstandingError,
  openCount,
  overdueCount,
}: {
  outstandingSales: OutstandingSale[] | null;
  openCollections: PaymentSalesSummary;
  outstandingError: string | null;
  openCount: number;
  overdueCount: number;
}) {
  const outstandingAction = (
    <Link
      href={posQuotationSalesHref({ tab: "outstanding" })}
      aria-label="View outstanding invoices"
      title="View outstanding invoices"
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body transition-colors hover:bg-surface-pressed hover:text-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ArrowUpRight className="size-5" aria-hidden="true" />
    </Link>
  );

  if (outstandingError && outstandingSales === null) {
    return (
      <KpiCard
        presentation="summary"
        label="Outstanding balance"
        value="—"
        headingAction={outstandingAction}
        previousLabel="Couldn't load open invoices"
      />
    );
  }

  if (outstandingSales === null) {
    return (
      <Card
        aria-busy="true"
        aria-label="Loading outstanding balance"
        className="h-40 animate-pulse border-0 bg-surface shadow-sm ring-line motion-reduce:animate-none"
      />
    );
  }

  return (
    <KpiCard
      presentation="summary"
      label="Outstanding balance"
      value={formatCurrency(openCollections.outstanding)}
      headingAction={outstandingAction}
      previousLabel={`${formatNumber(openCount)} open invoice${openCount === 1 ? "" : "s"} · ${overdueCount > 0 ? `${formatNumber(overdueCount)} overdue` : "No overdue invoices"} · all dates · ${outstandingError ? "last loaded" : "as of today"}`}
      chart={<OpenInvoiceCollectionChart summary={openCollections} />}
    />
  );
}

function TransactionMiniChart({
  points,
  granularity,
  from,
  to,
}: {
  points: RevenueSeriesPoint[];
  granularity: AnalyticsGranularity;
  from: string;
  to: string;
}) {
  const keyboard = useChartKeyboardNavigation(points);
  const hasTransactions = points.some((point) => point.transactionCount > 0);
  const maxTransactions = Math.max(1, ...points.map((point) => point.transactionCount));
  const plotHeight = 76;
  const bucketWidth = 20;
  const revealSignature = useMemo(() => JSON.stringify([
    granularity, from, to,
    points.map((point) => [point.key, point.label, point.transactionCount]),
  ]), [granularity, from, to, points]);

  return (
    <div>
      {hasTransactions ? (
        <p className="mb-1 text-xs text-ink-muted">
          Completed sales per {TREND_BUCKET_UNIT[granularity]}
          {granularity === "hour" ? " · Manila time" : ""}
        </p>
      ) : null}
      {hasTransactions ? (
        <DataReveal signature={revealSignature} kind="bars" className="h-20 w-full pt-1">
          <div className="relative h-full" role="group" aria-label="Completed sales chart" onKeyDown={keyboard.onKeyDown} onFocus={keyboard.onFocus}>
            {/* Keep every bar in the same coordinate system while the sidebar resizes.
                Independently sized flex columns redistribute fractional pixels each frame. */}
            <svg
              aria-hidden="true"
              className="pointer-events-none block h-full w-full"
              viewBox={`0 0 ${points.length * bucketWidth} ${plotHeight}`}
              preserveAspectRatio="none"
            >
              {points.map((point, index) => <rect key={point.key} x={index * bucketWidth + 1} y={0} width={bucketWidth - 2} height={plotHeight} rx={3} className="fill-[var(--chart-cell)]" />)}
              <g data-reveal-target="">
                {points.map((point, index) => {
                  const height = point.transactionCount > 0
                    ? Math.max(5, (point.transactionCount / maxTransactions) * plotHeight)
                    : 0;
                  const x = index * bucketWidth + 1;
                  return (
                    <rect key={point.key} x={x} y={plotHeight - height} width={bucketWidth - 2} height={height} rx={3} className="fill-chart-current" />
                  );
                })}
              </g>
            </svg>
            {points.map((point, index) => (
              <BucketTooltip key={point.key}>
                <BucketTooltipTrigger asChild>
                  <button
                    type="button"
                    tabIndex={index === keyboard.tabStopIndex ? 0 : -1}
                    aria-label={`${formatTransactionBucket(point, granularity, from, to)}: ${formatNumber(point.transactionCount)} completed sale${point.transactionCount === 1 ? "" : "s"}`}
                    className="absolute inset-y-0 rounded-sm outline-none hover:bg-foreground/5 focus-visible:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                    style={{ left: `${(index / points.length) * 100}%`, width: `${100 / points.length}%` }}
                  />
                </BucketTooltipTrigger>
                <BucketTooltipContent side="top">
                  <div>
                    <p>{formatTransactionBucket(point, granularity, from, to)}</p>
                    <p className="mt-1 font-semibold tabular-nums">{formatNumber(point.transactionCount)} completed sale{point.transactionCount === 1 ? "" : "s"}</p>
                  </div>
                </BucketTooltipContent>
              </BucketTooltip>
            ))}
          </div>
        </DataReveal>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">No transactions in this period.</p>
      )}
      <div className="sr-only">
        <table>
          <caption>Completed sales by {granularity}</caption>
          <thead>
            <tr>
              <th scope="col">Time period</th>
              <th scope="col">Completed sales</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.key}>
                <th scope="row">
                  {formatTransactionBucket(point, granularity, from, to)}
                </th>
                <td>{point.transactionCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function OpenInvoiceCollectionChart({
  summary,
}: {
  summary: PaymentSalesSummary;
}) {
  const total = summary.collected + summary.outstanding;
  if (total <= 0) {
    return <p className="text-sm text-ink-muted">No open invoices · all dates</p>;
  }

  const collectedShare = (summary.collected / total) * 100;
  const outstandingShare = (summary.outstanding / total) * 100;

  return (
    <div className="space-y-2" aria-label="Open invoice collections, all dates">
      <p className="text-xs text-ink-muted">Open invoices · all dates</p>
      <div
        className="flex h-2 overflow-hidden rounded-full bg-surface-muted"
        role="img"
        aria-label={`Collected to date ${formatCurrency(summary.collected)}; outstanding ${formatCurrency(summary.outstanding)}.`}
      >
        <span className="h-full bg-success-solid" style={{ width: `${collectedShare}%` }} />
        <span className="h-full bg-warning-solid" style={{ width: `${outstandingShare}%` }} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs text-ink-muted">
            <span className="size-2 shrink-0 rounded-full bg-success-solid" aria-hidden="true" />
            Collected to date
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-ink">
            {formatCurrency(summary.collected)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs text-ink-muted">
            <span className="size-2 shrink-0 rounded-full bg-warning-solid" aria-hidden="true" />
            Outstanding
          </p>
          <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-ink">
            {formatCurrency(summary.outstanding)}
          </p>
        </div>
      </div>
    </div>
  );
}

function formatTransactionBucket(
  point: RevenueSeriesPoint,
  granularity: AnalyticsGranularity,
  from: string,
  to: string,
): string {
  if (granularity === "hour") {
    return `${formatDateTime(new Date(`${point.key}:00+08:00`))} PHT`;
  }
  if (granularity === "day") return formatRange(point.key, point.key);

  const bucketStart = granularity === "week" ? point.key : `${point.key}-01`;
  let bucketEnd: string;
  if (granularity === "week") {
    bucketEnd = addCalendarDays(point.key, 6);
  } else {
    const [year, month] = point.key.split("-").map(Number);
    bucketEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  }

  const clippedStart = bucketStart < from ? from : bucketStart;
  const clippedEnd = bucketEnd > to ? to : bucketEnd;
  return formatRange(clippedStart, clippedEnd);
}

function CategorySalesChart({ categories }: { categories: CategoryChartDatum[] }) {
  const revealSignature = useMemo(() => JSON.stringify(categories), [categories]);
  return (
    <section
      className="flex h-full min-w-0 flex-col rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6 xl:col-span-4"
      aria-label="Sales by product category"
    >
      <div>
        <h2 className="text-lg font-semibold text-ink-strong">Sales by category</h2>
        <p className="mt-1 text-sm text-ink-muted">Product sales · excludes delivery fees</p>
      </div>
      {categories.length === 0 ? (
        <EmptyState message="No product sales in this period." />
      ) : (
        <div className="mt-4 grid flex-1 items-center gap-3 sm:grid-cols-[minmax(140px,0.9fr)_minmax(0,1.1fr)] xl:grid-cols-1">
          <DataReveal signature={revealSignature} kind="pie" className="mx-auto h-48 w-48 max-w-full" role="group" aria-label="Product sales category pie chart">
            <PieChart accessibilityLayer width={CATEGORY_PIE_SIZE} height={CATEGORY_PIE_SIZE} style={{ width: "100%" }}>
              <Pie
                data={categories}
                stroke="var(--surface)"
                dataKey="revenue"
                nameKey="label"
                cx="50%"
                cy="50%"
                outerRadius="86%"
                startAngle={90}
                endAngle={-270}
                paddingAngle={1}
                isAnimationActive={false}
              >
                {categories.map((category) => (
                  <Cell key={category.category} fill={category.color} />
                ))}
              </Pie>
              <Tooltip content={<CategorySalesTooltip />} />
            </PieChart>
          </DataReveal>
          <ol className="min-w-0 space-y-0.5" aria-label="Categories ranked by product sales">
            {categories.map((category, index) => (
              <li
                key={category.category}
                className="flex min-w-0 items-center justify-between gap-2 rounded-md px-1 py-0.5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="w-4 shrink-0 text-right text-xs tabular-nums text-ink-faint">
                    {index + 1}
                  </span>
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: category.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-xs font-medium text-ink-label">
                    {category.label}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-xs font-semibold tabular-nums text-ink">
                    {formatCurrency(category.revenue)}
                  </span>
                  <span className="block text-[11px] tabular-nums text-ink-muted">
                    {formatPercentShare(category.share)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="sr-only">
        <table>
          <caption>Product sales by category</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Sales</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => (
              <tr key={category.category}>
                <th scope="row">{category.label}</th>
                <td>{formatCurrency(category.revenue)}</td>
                <td>{formatPercentShare(category.share)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CategorySalesTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: CategoryChartDatum }>;
}) {
  if (!active || !payload?.length) return null;
  const category = payload[0]?.payload;
  if (!category) return null;

  return (
    <div className="rounded-lg border border-line bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-medium text-ink-body">{category.label}</p>
      <p className="mt-1 font-semibold tabular-nums text-ink-strong">
        {formatCurrency(category.revenue)}
      </p>
      <p className="mt-0.5 text-ink-muted">
        {formatPercentShare(category.share)} of product sales
      </p>
    </div>
  );
}

function formatPercentShare(share: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(share);
}

function AnalyticsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading analytics" className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCardSkeleton label="Sales total" />
        <KpiCardSkeleton label="Completed sales" />
        <KpiCardSkeleton label="Outstanding balance" />
      </div>
      <div className="grid gap-6 xl:grid-cols-12">
        {[
          { title: "Running sales total", description: "Cumulative invoice sales compared with the previous period", span: "xl:col-span-8" },
          { title: "Sales by category", description: "Product sales · excludes delivery fees", span: "xl:col-span-4" },
        ].map((section) => (
          <div key={section.title} className={`min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6 ${section.span}`}>
            <h2 className="text-lg font-semibold text-ink-strong">{section.title}</h2>
            <p className="mt-1 text-sm text-ink-muted">{section.description}</p>
            <Skeleton aria-hidden="true" className="mt-6 h-72 w-full bg-surface-muted motion-reduce:animate-none sm:h-80" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        {[
          { title: "Top products", description: "Ranked by revenue in the selected period" },
          { title: "Recent sales", description: "Latest completed invoices in the selected period" },
        ].map((section) => (
          <div key={section.title} className="min-w-0 rounded-2xl bg-surface p-5 ring-1 ring-line/80 sm:p-6">
            <h2 className="text-lg font-semibold text-ink-strong">{section.title}</h2>
            <p className="mt-1 text-sm text-ink-muted">{section.description}</p>
            <div aria-hidden="true" className="mt-5 space-y-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className="h-10 w-full bg-surface-muted motion-reduce:animate-none" />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return <p className="mt-5 rounded-xl bg-surface-subtle px-4 py-8 text-center text-sm text-ink-muted">{message}</p>;
}
