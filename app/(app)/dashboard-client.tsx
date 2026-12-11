"use client";
import { paymentMethodClasses, statusTextClasses } from "@/lib/ui-tones";

import { useCallback, useState, type ReactNode } from "react";
import { useScreenLoader } from "@/components/screen-refresh";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Calculator,
  Clock3,
  FileText,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import { KpiCard } from "@/components/analytics/kpi-card";
import { KpiCardSkeleton } from "@/components/analytics/kpi-card-skeleton";
import {
  MetricInfoTooltip,
  SALES_COUNTING_HINT,
} from "@/components/analytics/metric-info-tooltip";
import { PeriodComparisonBars } from "@/components/analytics/period-comparison-bars";
import { useCurrentUser } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DashboardSummaryResponse } from "@/lib/dashboard-types";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import {
  formatCurrency,
  formatDateShort,
  formatDateTime,
  formatNumber,
} from "@/lib/formatters";
import {
  POS_HISTORY_PATH,
  posQuotationCollectionHref,
  posQuotationSalesHref,
} from "@/lib/pos/cart";
import { formatCollectionState } from "@/lib/sales/payment";
import {
  formatSalePaymentMethod,
} from "@/lib/sales/types";
import { cn } from "@/lib/utils";
import { isAdministratorRole } from "@/lib/auth/policy";
import { toast } from "sonner";

const OVERVIEW_CARD_CLASS =
  "h-full justify-between rounded-2xl border-0 shadow-sm ring-line";

const SECTION_TITLE_CLASS = "text-lg font-medium text-ink-strong";
const SECTION_META_CLASS = "text-ink-body";


function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const currentUser = useCurrentUser();
  const isAdmin = isAdministratorRole(currentUser.role);
  const displayName = currentUser.displayName || "---";

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async (signal: AbortSignal) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/dashboard", { cache: "no-store", signal });
      const result = await readJsonObjectResponse<DashboardSummaryResponse>(
        response,
        "Failed to load dashboard.",
      );
      if (signal.aborted) return;
      if (!result.ok) {
        setError(result.error);
        toast.error(result.error);
        return;
      }
      setError(null);
      setSummary(result.data);
    } catch {
      if (signal.aborted) return;
      const message = "Failed to load dashboard.";
      setError(message);
      toast.error(message);
    } finally {
      if (!signal.aborted) setIsLoading(false);
    }
  }, []);
  const retryDashboard = useScreenLoader(loadDashboard);

  const workflow = summary?.quotationWorkflow;
  const outstanding = summary?.outstanding;
  const recentTransactions = summary?.recentTransactions ?? [];
  const todaySales = summary?.todaySales;

  return (
    <div className="space-y-6">
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p suppressHydrationWarning className="text-sm font-medium text-ink-muted">
            {getGreeting()}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">{displayName}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <p role={error ? "alert" : "status"} className={error ? "text-danger" : undefined}>
              {error
                ? `${error}${summary ? " Showing last loaded figures." : ""}`
                : isLoading && summary
                  ? "Updating sales overview… Showing last loaded figures."
                  : "Roofing operations overview for your workspace."}
            </p>
            {error ? <Button variant="outline" size="sm" onClick={() => void retryDashboard()}>Retry dashboard</Button> : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin ? (
            <Button
              asChild
              variant="outline"
              className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
            >
              <Link href="/analytics">
                <BarChart3 className="size-4" />
                View analytics
              </Link>
            </Button>
          ) : null}
          <Button
            asChild
            variant="brand" className="lg:hidden"
          >
            <Link href="/estimator">
              <Calculator />
              New estimate
            </Link>
          </Button>
        </div>
      </section>

      <section
        className="grid items-stretch gap-4 sm:grid-cols-2 xl:grid-cols-12"
        aria-label="Overview metrics"
        aria-busy={isLoading}
      >
        {isLoading && !summary ? (
            <>
              <KpiCardSkeleton
                label="Today's sales"
                className={cn(OVERVIEW_CARD_CLASS, "xl:col-span-3")}
              />
              <KpiCardSkeleton
                label="Today's completed sales"
                className={cn(OVERVIEW_CARD_CLASS, "xl:col-span-3")}
              />
            </>
          ) : (
            <>
              <KpiCard
                className={cn(OVERVIEW_CARD_CLASS, "xl:col-span-3")}
                presentation="summary"
                label={
                  <span className="inline-flex items-center gap-1">
                    {"Today's sales"}
                    <MetricInfoTooltip
                      label="How today's sales are counted"
                      content={SALES_COUNTING_HINT}
                    />
                  </span>
                }
                value={todaySales ? formatCurrency(todaySales.revenue) : "—"}
                previousLabel={
                  !todaySales && error
                    ? "Couldn't load today's sales"
                    : undefined
                }
                delta={todaySales?.revenueDelta}
                deltaComparisonLabel="yesterday"
                icon={<TrendingUp className="size-4" />}
                tone="red"
                chart={
                  todaySales ? (
                    <PeriodComparisonBars
                      current={todaySales.revenue}
                      previous={todaySales.previousRevenue}
                      currentLabel="Today"
                      previousLabel="Yesterday"
                      formatValue={formatCurrency}
                    />
                  ) : null
                }
              />
              <KpiCard
                className={cn(OVERVIEW_CARD_CLASS, "xl:col-span-3")}
                presentation="summary"
                label="Today's completed sales"
                value={
                  todaySales ? formatNumber(todaySales.transactionCount) : "—"
                }
                previousLabel={
                  todaySales
                    ? undefined
                    : error
                      ? "Couldn't load today's completed sales"
                      : "Completed POS sales today"
                }
                delta={todaySales?.transactionCountDelta}
                deltaComparisonLabel="yesterday"
                headingAction={
                  <OverviewNavLink
                    href={POS_HISTORY_PATH}
                    label="View transaction history"
                  />
                }
                chart={
                  todaySales ? (
                    <PeriodComparisonBars
                      current={todaySales.transactionCount}
                      previous={todaySales.previousTransactionCount}
                      currentLabel="Today"
                      previousLabel="Yesterday"
                      formatValue={formatNumber}
                    />
                  ) : null
                }
              />
            </>
        )}

        <Card
          className={cn(
            OVERVIEW_CARD_CLASS,
            "sm:col-span-2 xl:col-span-6",
          )}
        >
          <CardHeader className="px-5">
            <CardTitle className="text-lg text-ink-strong">
              Quotation workflow
            </CardTitle>
            <CardDescription className={SECTION_META_CLASS}>
              Across all dates
            </CardDescription>
          </CardHeader>
          <CardContent className="px-5">
            {isLoading ? (
              <div
                aria-busy="true"
                aria-label="Loading quotation workflow"
                className="grid gap-3 sm:grid-cols-3"
              >
                {Array.from({ length: 3 }).map((_, index) => (
                  <div
                    key={index}
                    className="h-24 animate-pulse rounded-xl bg-surface-muted"
                  />
                ))}
              </div>
            ) : error && !workflow ? (
              <EmptyState message={error} />
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                <WorkflowMetric
                  href="/quotations?view=drafts"
                  label="Drafts"
                  value={formatNumber(workflow?.drafts ?? 0)}
                  description="Unissued estimates"
                  actionLabel="View draft estimates"
                  icon={<FileText className="size-3.5" />}
                  iconTone="slate"
                />
                <WorkflowMetric
                  href="/quotations?view=active"
                  label="Awaiting review"
                  value={formatNumber(workflow?.pendingReview ?? 0)}
                  description="Pending quotations"
                  actionLabel="View quotations awaiting review"
                  icon={<Clock3 className="size-3.5" />}
                  iconTone="amber"
                />
                <WorkflowMetric
                  href={posQuotationSalesHref({ tab: "approved" })}
                  label="Ready for sale"
                  value={formatNumber(workflow?.approvedReady ?? 0)}
                  description="Approved, not yet processed"
                  actionLabel="View quotations ready for sale"
                  icon={<ShoppingCart className="size-3.5" />}
                  iconTone="blue"
                />
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <section>
        <Card className="gap-0 overflow-hidden rounded-2xl border-0 py-0 shadow-sm ring-line">
          <CardHeader className="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className={SECTION_TITLE_CLASS}>
                Outstanding balances to collect
              </CardTitle>
              <CardDescription
                className={cn(
                  "flex flex-wrap items-baseline gap-x-1.5",
                  SECTION_META_CLASS,
                )}
              >
                {isLoading ? (
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-28 animate-pulse rounded bg-surface-muted"
                  />
                ) : (
                  <span
                    className={cn(
                      "text-base font-semibold tracking-tight tabular-nums",
                      outstanding &&
                        outstanding.overdueCount > 0 &&
                        outstanding.totalRemainingBalance > 0
                        ? "text-brand-text"
                        : "text-ink-strong",
                    )}
                  >
                    {outstanding
                      ? formatCurrency(outstanding.totalRemainingBalance)
                      : "—"}
                  </span>
                )}
                <span>
                  {isLoading
                    ? "Partially paid and overdue quotation invoices"
                    : outstanding
                      ? outstanding.openCount === 0
                        ? "· No open quotation invoices · all dates"
                        : `· ${formatNumber(outstanding.openCount)} open${outstanding.overdueCount > 0 ? ` · ${formatNumber(outstanding.overdueCount)} overdue` : ""} · all dates`
                      : error
                        ? `· ${error}`
                        : "· Partially paid and overdue quotation invoices"}
                </span>
              </CardDescription>
            </div>
            <Link
              href={posQuotationSalesHref({ tab: "outstanding" })}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:text-brand-emphasis focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              View all
              <ArrowRight className="size-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div
                aria-busy="true"
                aria-label="Loading outstanding balances to collect"
                className="space-y-3 p-6"
              >
                {Array.from({ length: 5 }).map((_, index) => (
                  <div
                    key={index}
                    className="h-10 animate-pulse rounded bg-surface-muted"
                  />
                ))}
              </div>
            ) : error && !outstanding ? (
              <div className="p-6">
                <EmptyState message={error} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                      <TableHead className="px-5 font-semibold text-ink-label">
                        Customer
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Invoice
                      </TableHead>
                      <TableHead className="text-right font-semibold text-ink-label">
                        Total
                      </TableHead>
                      <TableHead className="text-right font-semibold text-ink-label">
                        Paid
                      </TableHead>
                      <TableHead className="pr-8 text-right font-semibold text-ink-label">
                        Remaining
                      </TableHead>
                      <TableHead className="pl-4 font-semibold text-ink-label">
                        Due
                      </TableHead>
                      <TableHead className="px-5 text-right font-semibold text-ink-label">
                        Action
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(outstanding?.items.length ?? 0) === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={7}
                          className="px-5 py-10 text-center text-sm text-ink-muted"
                        >
                          No quotation invoices awaiting collection.
                        </TableCell>
                      </TableRow>
                    ) : (
                      outstanding?.items.map((sale) => (
                        <TableRow
                          key={sale.id}
                          className="border-line-subtle hover:bg-surface-subtle/60"
                        >
                          <TableCell className="px-5 text-sm font-medium text-ink">
                            {sale.customerName}
                          </TableCell>
                          <TableCell className="font-mono text-sm text-ink-body">
                            {sale.invoiceNumber}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums text-ink-body">
                            {formatCurrency(sale.totalAmount)}
                          </TableCell>
                          <TableCell className="text-right text-sm tabular-nums text-ink-body">
                            {formatCurrency(sale.amountPaid)}
                          </TableCell>
                          <TableCell className="pr-8 text-right font-semibold tabular-nums text-ink-strong">
                            {formatCurrency(sale.remainingBalance)}
                          </TableCell>
                          <TableCell className="pl-4">
                            <p
                              className={cn(
                                "text-sm font-medium",
                                statusTextClasses(sale.collectionState),
                              )}
                            >
                              {formatCollectionState(sale.collectionState)}
                            </p>
                            <p className="text-xs text-ink-muted">
                              {sale.paymentDueAt
                                ? `Due ${formatDateShort(sale.paymentDueAt)}`
                                : "No due date"}
                            </p>
                          </TableCell>
                          <TableCell className="px-5 text-right">
                            <Button
                              asChild
                              size="sm"
                              variant="brand" className="h-8 px-2.5"
                            >
                              <Link href={posQuotationCollectionHref(sale.id)}>
                                <Banknote />
                                Collect payment
                              </Link>
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <section>
        <Card className="gap-0 overflow-hidden rounded-2xl border-0 py-0 shadow-sm ring-line">
          <CardHeader className="flex flex-col gap-3 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className={SECTION_TITLE_CLASS}>
                Recent sales
              </CardTitle>
              <CardDescription className={SECTION_META_CLASS}>
                Latest POS and quotation sales
              </CardDescription>
            </div>
            <Link
              href={POS_HISTORY_PATH}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:text-brand-emphasis focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              View all
              <ArrowRight className="size-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div
                aria-busy="true"
                aria-label="Loading recent sales"
                className="space-y-3 p-6"
              >
                {Array.from({ length: 5 }).map((_, index) => (
                  <div
                    key={index}
                    className="h-10 animate-pulse rounded bg-surface-muted"
                  />
                ))}
              </div>
            ) : error && recentTransactions.length === 0 ? (
              <div className="p-6">
                <EmptyState message={error} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                      <TableHead className="px-5 font-semibold text-ink-label">
                        Invoice
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Customer
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Date
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Payment
                      </TableHead>
                      <TableHead className="px-5 text-right font-semibold text-ink-label">
                        Amount
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentTransactions.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="px-5 py-10 text-center text-sm text-ink-muted"
                        >
                          No sales recorded yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      recentTransactions.map((sale) => (
                        <TableRow
                          key={sale.id}
                          className="border-line-subtle hover:bg-surface-subtle/60"
                        >
                          <TableCell className="px-5 font-mono text-sm font-medium text-ink">
                            {sale.invoiceNumber}
                          </TableCell>
                          <TableCell className="text-sm text-ink-emphasis">
                            {sale.customerName}
                          </TableCell>
                          <TableCell className="text-sm text-ink-body">
                            {formatDateTime(sale.createdAt)}
                          </TableCell>
                          <TableCell>
                            <PaymentMethodPill method={sale.paymentMethod} />
                          </TableCell>
                          <TableCell className="px-5 text-right font-semibold tabular-nums text-ink-strong">
                            {formatCurrency(sale.totalAmount)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function OverviewNavLink({
  href,
  label,
  compact = false,
}: {
  href: string;
  label: string;
  compact?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body transition-colors hover:bg-surface-pressed hover:text-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        compact ? "size-8" : "size-9",
      )}
    >
      <ArrowUpRight
        className={compact ? "size-4" : "size-5"}
        aria-hidden="true"
      />
    </Link>
  );
}

function WorkflowMetric({
  href,
  label,
  value,
  description,
  actionLabel,
  icon,
  iconTone,
}: {
  href: string;
  label: string;
  value: string;
  description: string;
  actionLabel: string;
  icon: ReactNode;
  iconTone: "slate" | "amber" | "blue";
}) {
  const iconClass = {
    slate: "bg-surface-pressed/80 text-ink-label",
    amber: "bg-warning-soft text-warning",
    blue: "bg-info-soft text-info",
  }[iconTone];

  return (
    <div className="min-w-0 rounded-xl bg-surface-subtle p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="pt-1 text-sm leading-snug font-medium text-ink-body">
          {label}
        </p>
        <OverviewNavLink href={href} label={actionLabel} compact />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md",
            iconClass,
          )}
        >
          {icon}
        </span>
        <p className="text-2xl font-semibold tracking-tight tabular-nums text-ink-strong">
          {value}
        </p>
      </div>
      <p className="mt-1 text-xs leading-snug text-ink-muted">{description}</p>
    </div>
  );
}

function PaymentMethodPill({ method }: { method: string }) {
  const tone = paymentMethodClasses(method);

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
        tone,
      )}
    >
      {formatSalePaymentMethod(method)}
    </span>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center rounded-xl bg-surface-subtle px-4 text-center text-sm text-ink-muted">
      {message}
    </div>
  );
}
