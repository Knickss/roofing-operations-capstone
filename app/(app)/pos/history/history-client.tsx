"use client";
import { statusClasses, statusTextClasses } from "@/lib/ui-tones";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Banknote,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  FileText,
  Receipt,
  RefreshCw,
  Search,
  ShoppingCart,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import {
  MetricInfoTooltip,
  SALES_COUNTING_HINT,
} from "@/components/analytics/metric-info-tooltip";
import { useSessionPageQuery } from "@/components/use-session-page-query";
import { useCurrentUser } from "@/components/app-shell";
import { useUserPreferences } from "@/components/user-preferences-provider";
import { canExportSales, canViewFinancialReports } from "@/lib/auth/policy";
import { SaleDetailDialog } from "@/components/pos/sale-detail-dialog";
import { SaleReceiptDialog } from "@/components/pos/sale-receipt-dialog";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadCsv } from "@/lib/csv";
import { getApiErrorMessage, readJsonObjectResponse } from "@/lib/fetch-json";
import { formatCurrency, formatDateTime } from "@/lib/formatters";
import {
  manilaToday,
  startOfMonth,
  startOfWeekMonday,
  startOfYear,
} from "@/lib/analytics-dates";
import { getVisiblePages } from "@/lib/pagination";
import {
  POS_HISTORY_PATH,
  posQuotationSalesHref,
  type CompletedSale,
  saleDetailToCompletedSale,
} from "@/lib/pos/cart";
import { salesTransactionsCsvFilename } from "@/lib/sales/export-csv";
import { formatCollectionState } from "@/lib/sales/payment";
import {
  formatSaleFulfillment,
  formatSalePaymentMethod,
  formatSaleSource,
  formatSaleStatus,
  type SaleDetail,
  type SaleHistoryListItem,
  type SalesHistoryResponse,
} from "@/lib/sales/types";
import { cn } from "@/lib/utils";

type QuickRange = "today" | "week" | "month" | "year" | "custom";

const HISTORY_QUICK_RANGES: ReadonlyArray<{
  value: Exclude<QuickRange, "custom">;
  label: string;
}> = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "year", label: "This year" },
];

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


export default function POSHistoryPage() {
  return (
    <Suspense fallback={<POSHistoryFallback />}>
      <POSHistoryWorkspace />
    </Suspense>
  );
}

function POSHistoryFallback() {
  return (
    <div className="space-y-8 text-ink-strong">
      <h1 className="text-3xl font-semibold tracking-tight">Sales history</h1>
      <LoadingIndicator label="Loading sales history..." />
    </div>
  );
}

function POSHistoryWorkspace() {
  const currentUser = useCurrentUser();
  const pageSize = useUserPreferences().tablePageSize;
  const canViewFinancials = canViewFinancialReports(currentUser.role);
  const canExport = canExportSales(currentUser.role);
  const pathname = usePathname();
  const router = useRouter();
  const previousPathname = useRef(pathname);
  const searchParams = useSearchParams();
  const requestedSaleId = searchParams.get("saleId")?.trim() || null;
  const today = useMemo(() => manilaToday(), []);
  const initialRange = useMemo(() => resolveQuickRange("month"), []);

  const [quickRange, setQuickRange] = useState<QuickRange>("month");
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [draftFrom, setDraftFrom] = useState(initialRange.from);
  const [draftTo, setDraftTo] = useState(initialRange.to);
  const [searchInput, setSearchInput] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("ALL");
  const [fulfillment, setFulfillment] = useState("ALL");
  const [source, setSource] = useState("ALL");
  const [status, setStatus] = useState("ALL");
  const [requestedPage, setPage] = useState(1);
  const page = requestedPage;
  const [isExporting, setIsExporting] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailSale, setDetailSale] = useState<SaleDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [receiptSale, setReceiptSale] = useState<CompletedSale | null>(null);

  const detailRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const next = searchInput.trim();
      setSearchTerm((current) => {
        if (current !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  const applyQuickRange = useCallback((preset: Exclude<QuickRange, "custom">) => {
    const range = resolveQuickRange(preset);
    setQuickRange(preset);
    setFrom(range.from);
    setTo(range.to);
    setDraftFrom(range.from);
    setDraftTo(range.to);
    setPage(1);
  }, []);

  const applyCustomRange = useCallback(() => {
    if (!draftFrom || !draftTo) {
      toast.error("Select both a start and end date.");
      return;
    }
    if (draftFrom > draftTo) {
      toast.error("Start date must be on or before end date.");
      return;
    }
    setQuickRange("custom");
    setFrom(draftFrom);
    setTo(draftTo);
    setPage(1);
  }, [draftFrom, draftTo]);

  const buildFilterParams = useCallback(() => {
    const params = new URLSearchParams({ from, to });
    if (searchTerm) params.set("q", searchTerm);
    if (paymentMethod !== "ALL") params.set("paymentMethod", paymentMethod);
    if (fulfillment !== "ALL") params.set("fulfillment", fulfillment);
    if (source !== "ALL") params.set("source", source);
    if (status !== "ALL") params.set("status", status);
    return params;
  }, [from, to, searchTerm, paymentMethod, fulfillment, source, status]);

  const params = buildFilterParams();
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  const { data, error, loading: isLoading, refresh, cache } = useSessionPageQuery<SalesHistoryResponse>(
    `/api/sales?${params.toString()}`, currentUser, "Failed to fetch sales history",
    () => {
      detailRequest.current?.abort();
      setDetailOpen(false);
      setDetailSale(null);
      setDetailError(null);
      setReceiptSale(null);
    },
    (data) => { if (data.page > data.totalPages) setPage(data.totalPages); },
  );

  useEffect(() => () => { detailRequest.current?.abort(); }, []);

  useEffect(() => {
    if (
      previousPathname.current !== pathname &&
      pathname === POS_HISTORY_PATH
    ) {
      refresh();
    }
    previousPathname.current = pathname;
  }, [pathname, refresh]);

  const openSale = useCallback(async (id: string) => {
    if (cache.error) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    const valid = cache.guard();
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setDetailSale(null);

    try {
      const response = await fetch(`/api/sales/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
      if (!valid() || !cache.acceptResponse(response)) return;
      const result = await readJsonObjectResponse<SaleDetail>(
        response,
        "Failed to load transaction details.",
      );
      if (!valid() || controller.signal.aborted) return;
      if (!result.ok) {
        if (cache.rejectAccess(result.status, result.error)) return;
        setDetailError(result.error);
        return;
      }
      setDetailSale(result.data);
    } catch {
      if (valid() && !controller.signal.aborted) setDetailError("Failed to load transaction details.");
    } finally {
      if (valid() && !controller.signal.aborted) setDetailLoading(false);
    }
  }, [cache]);

  useEffect(() => {
    if (!requestedSaleId) return;
    const timeout = window.setTimeout(() => {
      void openSale(requestedSaleId);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [openSale, requestedSaleId]);

  function handleVoided(sale: SaleDetail) {
    if (cache.error) return;
    setDetailSale(sale);
    refresh();
  }

  const sales = data?.items ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const rangeStart = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, totalCount);
  const rangeLabel = from === to ? from : `${from} to ${to}`;

  async function exportTransactions() {
    if (totalCount === 0) {
      toast.error("No transactions to export");
      return;
    }

    setIsExporting(true);
    const valid = cache.guard();
    try {
      const response = await fetch(
        `/api/sales/export?${buildFilterParams().toString()}`,
        { cache: "no-store" },
      );
      if (!valid()) return;
      if (!cache.acceptResponse(response)) return;
      if (!response.ok) {
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          toast.error("Failed to export transactions");
          return;
        }
        toast.error(getApiErrorMessage(body, "Failed to export transactions"));
        return;
      }

      const csv = await response.text();
      if (valid()) downloadCsv(salesTransactionsCsvFilename(from, to), csv);
    } catch {
      if (valid()) toast.error("Failed to export transactions");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="space-y-8 text-ink-strong">
      <header className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">
            Sales history
          </h1>
          <p className="mt-2 text-muted-foreground">
            {canViewFinancials
              ? "Search transactions, inspect receipts, and manage eligible sale voids."
              : "Search transactions, inspect invoices, and print receipts."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            variant="outline"
            className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
          >
            <Link href="/pos/quotations">
              <FileText className="size-4" />
              Quotes
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
          >
            <Link href="/pos/quotations">
              <FileText className="size-4" />
              Quotes sales
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
          >
            <Link href="/pos">
              <ShoppingCart className="size-4" />
              Sales
            </Link>
          </Button>
        </div>
      </header>

      <section
        className={`grid gap-3 sm:grid-cols-2 ${canViewFinancials ? "xl:grid-cols-4" : ""}`}
        aria-label="Sales history summary"
      >
        <SummaryCard
          label="Invoices"
          value={data ? String(data.summary.transactionCount) : "—"}
          description="Includes completed and voided invoices"
          icon={<Receipt className="size-4" />}
          tone="slate"
        />
        {canViewFinancials ? (
          <>
            <SummaryCard
              label={
                <span className="inline-flex items-center gap-1">
                  Invoice total
                  <MetricInfoTooltip
                    label="How invoice total is counted"
                    content={SALES_COUNTING_HINT}
                  />
                </span>
              }
              value={data ? formatCurrency(data.summary.grossSales ?? 0) : "—"}
              description="Completed invoices in this filter"
              icon={<Banknote className="size-4" />}
              tone="emerald"
            />
            <SummaryCard
              label="Collected"
              value={data ? formatCurrency(data.summary.collectedAmount ?? 0) : "—"}
              description="Applied to completed invoices"
              icon={<Wallet className="size-4" />}
              tone="blue"
            />
          </>
        ) : null}
        <SummaryCard
          label="Outstanding"
          href={posQuotationSalesHref({ tab: "outstanding" })}
          hrefLabel="View outstanding balances"
          value={data ? formatCurrency(data.summary.outstandingBalance) : "—"}
          description="All dates · Current balance"
          icon={<Clock3 className="size-4" />}
          tone="amber"
        />
      </section>

      <section>
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-ink-strong">
              Transactions
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              {canViewFinancials
                ? "Filter transactions, inspect invoices, or void an eligible sale. Payment methods come from recorded installments."
                : "Filter transactions and inspect invoices. Payment methods come from recorded installments."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={refresh}
              disabled={isLoading}
              className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
            >
              <RefreshCw className="size-4" /> Refresh
            </Button>
            {canExport ? (
              <Button
                type="button"
                variant="outline"
                className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
                onClick={() => void exportTransactions()}
                disabled={isLoading || isExporting || totalCount === 0}
              >
                <Download className="size-4" />
                {isExporting ? "Exporting..." : "Export CSV"}
              </Button>
            ) : null}
          </div>
        </div>

        <Card className="gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
          <div className="space-y-3 border-b border-line-subtle px-4 py-3">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label
                  htmlFor="history-search"
                  className="text-xs text-ink-muted"
                >
                  Search
                </Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
                  <Input
                    id="history-search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Invoice # or customer"
                    className="h-9 border-control bg-surface pl-9"
                    aria-label="Search invoices"
                  />
                </div>
              </div>

              <div className="grid w-full gap-3 sm:grid-cols-[1fr_1fr_auto] lg:w-auto lg:min-w-md">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="history-from"
                    className="text-xs text-ink-muted"
                  >
                    From
                  </Label>
                  <Input
                    id="history-from"
                    type="date"
                    value={draftFrom}
                    max={today}
                    className="h-9 border-control bg-surface"
                    onChange={(event) => {
                      setDraftFrom(event.target.value);
                      setQuickRange("custom");
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="history-to" className="text-xs text-ink-muted">
                    To
                  </Label>
                  <Input
                    id="history-to"
                    type="date"
                    value={draftTo}
                    max={today}
                    className="h-9 border-control bg-surface"
                    onChange={(event) => {
                      setDraftTo(event.target.value);
                      setQuickRange("custom");
                    }}
                  />
                </div>
                <div className="flex items-end">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 w-full border-line bg-surface sm:w-auto"
                    onClick={applyCustomRange}
                  >
                    Apply dates
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
              <SegmentedControl
                aria-label="Quick date range"
                value={quickRange === "custom" ? null : quickRange}
                onValueChange={applyQuickRange}
                options={HISTORY_QUICK_RANGES}
              />

              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <FilterSelect
                  label="Payment"
                  value={paymentMethod}
                  onChange={(value) => {
                    setPaymentMethod(value);
                    setPage(1);
                  }}
                  options={[
                    { value: "ALL", label: "All payments" },
                    { value: "CASH", label: "Cash" },
                    { value: "GCASH", label: "GCash" },
                    { value: "BANK_TRANSFER", label: "Bank transfer" },
                  ]}
                />
                <FilterSelect
                  label="Fulfillment"
                  value={fulfillment}
                  onChange={(value) => {
                    setFulfillment(value);
                    setPage(1);
                  }}
                  options={[
                    { value: "ALL", label: "All fulfillment" },
                    { value: "PICKUP", label: "Store pickup" },
                    { value: "DELIVERY", label: "Delivery" },
                  ]}
                />
                <FilterSelect
                  label="Source"
                  value={source}
                  onChange={(value) => {
                    setSource(value);
                    setPage(1);
                  }}
                  options={[
                    { value: "ALL", label: "All sources" },
                    { value: "DIRECT", label: "Direct" },
                    { value: "QUOTATION", label: "Quotation" },
                  ]}
                />
                <FilterSelect
                  label="Status"
                  value={status}
                  onChange={(value) => {
                    setStatus(value);
                    setPage(1);
                  }}
                  options={[
                    { value: "ALL", label: "All statuses" },
                    { value: "COMPLETED", label: "Completed" },
                    { value: "VOIDED", label: "Voided" },
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="hidden md:block">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                    <TableHead className="px-5 font-semibold text-ink-label">
                      Invoice
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Date
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Customer
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Source
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Payment
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Fulfillment
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Status
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Collection
                    </TableHead>
                    <TableHead className="px-5 text-right font-semibold text-ink-label">
                      Total
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell
                        colSpan={9}
                        className="h-48 px-5 text-center text-ink-muted"
                      >
                        <LoadingIndicator label="Loading history..." className="mx-auto" />
                      </TableCell>
                    </TableRow>
                  ) : error ? (
                    <TableRow>
                      <TableCell
                        colSpan={9}
                        className="h-48 px-5 text-center text-brand-text"
                      >
                        {error}
                      </TableCell>
                    </TableRow>
                  ) : sales.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={9}
                        className="h-48 px-5 text-center text-ink-muted"
                      >
                        No transactions in {rangeLabel}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    sales.map((sale) => (
                      <TableRow
                        key={sale.id}
                        className="cursor-pointer border-line-subtle hover:bg-surface-subtle/60"
                        tabIndex={0}
                        onClick={() => void openSale(sale.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            void openSale(sale.id);
                          }
                        }}
                      >
                        <TableCell className="px-5 font-mono font-medium text-ink">
                          {sale.invoiceNumber}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-ink-body">
                          {formatDateTime(sale.createdAt)}
                        </TableCell>
                        <TableCell>{sale.customerName}</TableCell>
                        <TableCell>{formatSaleSource(sale.quotationId)}</TableCell>
                        <TableCell>
                          {formatSalePaymentMethod(sale.paymentMethod)}
                        </TableCell>
                        <TableCell>
                          {formatSaleFulfillment(sale.fulfillment)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={sale.status} />
                        </TableCell>
                        <TableCell>
                          <CollectionCell sale={sale} />
                        </TableCell>
                        <TableCell className="px-5 text-right font-semibold tabular-nums">
                          {formatCurrency(sale.totalAmount)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="divide-y divide-line-subtle md:hidden">
            {isLoading ? (
              <LoadingIndicator label="Loading history..." className="mx-auto px-4 py-10" />
            ) : error ? (
              <p className="px-4 py-10 text-center text-sm text-brand-text">
                {error}
              </p>
            ) : sales.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-ink-muted">
                No transactions in {rangeLabel}.
              </p>
            ) : (
              sales.map((sale) => (
                <button
                  key={sale.id}
                  type="button"
                  className="flex w-full flex-col gap-2 px-4 py-4 text-left"
                  onClick={() => void openSale(sale.id)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-mono text-sm font-semibold text-ink-strong">
                      {sale.invoiceNumber}
                    </p>
                    <p className="text-sm font-semibold tabular-nums">
                      {formatCurrency(sale.totalAmount)}
                    </p>
                  </div>
                  <p className="text-sm text-ink-label">{sale.customerName}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    <span>{formatDateTime(sale.createdAt)}</span>
                    <span>{formatSalePaymentMethod(sale.paymentMethod)}</span>
                    <span>{formatSaleFulfillment(sale.fulfillment)}</span>
                    <StatusBadge status={sale.status} />
                    <CollectionCell sale={sale} />
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="flex flex-col gap-4 border-t border-line-subtle bg-surface-subtle/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink-muted">
              Showing{" "}
              <span className="font-medium text-ink-label">{rangeStart}</span>{" "}
              to{" "}
              <span className="font-medium text-ink-label">{rangeEnd}</span> of{" "}
              <span className="font-medium text-ink-label">{totalCount}</span>{" "}
              entries
            </p>

            <nav
              aria-label="Sales history pages"
              className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-sm"
            >
              <Button
                variant="ghost"
                size="sm"
                className="size-8 rounded-full p-0"
                onClick={() => setPage(Math.max(page - 1, 1))}
                disabled={page <= 1 || isLoading}
              >
                <ChevronLeft className="size-4" />
                <span className="sr-only">Previous page</span>
              </Button>

              <div className="flex items-center gap-1">
                {getVisiblePages(page, Math.max(totalPages, 1)).map(
                  (visiblePage, index) =>
                    visiblePage === "ellipsis" ? (
                      <span
                        key={`ellipsis-${index}`}
                        aria-hidden="true"
                        className="px-1 text-xs font-semibold text-ink-faint"
                      >
                        …
                      </span>
                    ) : (
                      <Button
                        key={visiblePage}
                        variant={page === visiblePage ? "default" : "ghost"}
                        size="sm"
                        aria-label={`Page ${visiblePage}`}
                        aria-current={page === visiblePage ? "page" : undefined}
                        className={`size-8 rounded-full text-xs font-semibold ${
                          page === visiblePage
                            ? "bg-brand text-brand-foreground hover:bg-brand-hover"
                            : ""
                        }`}
                        onClick={() => setPage(visiblePage)}
                        disabled={isLoading}
                      >
                        {visiblePage}
                      </Button>
                    ),
                )}
              </div>

              <Button
                variant="ghost"
                size="sm"
                className="size-8 rounded-full p-0"
                onClick={() =>
                  setPage(Math.min(page + 1, Math.max(totalPages, 1)))
                }
                disabled={page >= totalPages || totalPages === 0 || isLoading}
              >
                <ChevronRight className="size-4" />
                <span className="sr-only">Next page</span>
              </Button>
            </nav>
          </div>
        </Card>
      </section>

      <SaleDetailDialog
        open={detailOpen}
        onOpenChange={(open) => {
          setDetailOpen(open);
          if (!open && requestedSaleId) {
            const params = new URLSearchParams(searchParams.toString());
            params.delete("saleId");
            router.replace(`${pathname}${params.size ? `?${params}` : ""}`, { scroll: false });
          }
        }}
        sale={detailSale}
        isLoading={detailLoading}
        error={detailError}
        role={currentUser.role}
        allowVoid
        onVoided={handleVoided}
        onReprint={(sale) => setReceiptSale(saleDetailToCompletedSale(sale))}
      />

      <SaleReceiptDialog
        open={receiptSale !== null}
        onOpenChange={(open) => {
          if (!open) setReceiptSale(null);
        }}
        sale={receiptSale}
        itemNames={{}}
        title="Sales receipt"
      />
    </div>
  );
}

function SummaryCard({
  label,
  value,
  description,
  icon,
  tone,
  href,
  hrefLabel,
}: {
  label: ReactNode;
  value: string;
  description: string;
  icon: ReactNode;
  tone: "slate" | "emerald" | "rose" | "blue" | "amber";
  href?: string;
  hrefLabel?: string;
}) {
  const iconTone = {
    slate: "bg-surface-muted text-ink-body",
    emerald: "bg-success-soft text-success",
    rose: "bg-danger-soft text-danger",
    blue: "bg-info-soft text-info",
    amber: "bg-warning-soft text-warning",
  }[tone];

  return (
    <Card
      className="gap-0 border-0 py-3 shadow-sm ring-line"
    >
      <CardContent className="flex items-center gap-3 px-4">
        <div
          className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${iconTone}`}
        >
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-ink-muted">{label}</p>
          <p className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums">
            {value}
          </p>
          <p className="text-xs text-ink-muted">{description}</p>
        </div>
        {href ? (
          <Link href={href} aria-label={hrefLabel} title={hrefLabel} className="ml-auto inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body transition-colors hover:bg-surface-pressed hover:text-brand-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <ArrowUpRight className="size-5" aria-hidden="true" />
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );

}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  const selectId = `history-${label.toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={selectId} className="text-xs text-ink-muted">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          id={selectId}
          className="h-9 w-full border-control bg-surface data-[size=default]:h-9"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function StatusBadge({ status }: { status: SaleHistoryListItem["status"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold",
        statusClasses(status),
      )}
    >
      {formatSaleStatus(status)}
    </span>
  );
}

function CollectionCell({ sale }: { sale: SaleHistoryListItem }) {
  if (sale.status === "VOIDED") {
    return <span className="text-ink-faint">—</span>;
  }

  return (
    <div className="space-y-0.5">
      <p
        className={cn(
          "text-sm font-medium",
          statusTextClasses(sale.collectionState),
        )}
      >
        {formatCollectionState(sale.collectionState)}
      </p>
      {sale.remainingBalance > 0 ? (
        <p className="text-xs tabular-nums text-ink-muted">
          Balance {formatCurrency(sale.remainingBalance)}
        </p>
      ) : null}
    </div>
  );
}
