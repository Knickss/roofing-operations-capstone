"use client";
import { customerQuotationLabel } from "@/lib/quotations/customer-decision";
import { useScreenRefresh } from "@/components/screen-refresh";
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
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useUserPreferences } from "@/components/user-preferences-provider";
import { useCurrentUser } from "@/components/app-shell";
import { canExportQuotations } from "@/lib/auth/policy";
import { downloadServerCsv } from "@/lib/download-export";
import { quotationMatchesSearch } from "@/lib/quotations/export-query";
import { SESSION_ENDED_EVENT } from "@/lib/session-page-cache";
import {
  Archive,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Eye,
  FileCheck,
  FileText,
  History,
  Search,
  ShoppingCart,
  SquarePen,
  Trash2,
} from "lucide-react";
import {
  canProcessQuotationSale,
  isConvertedQuotationStatus,
  normalizeQuotationStatus,
  parseQuotationLifecycleView,
  quotationMatchesIssuedView,
  quotationStaffLabel,
  type QuotationListItem,
  type QuotationDraftActor,
  type QuotationLifecycleView,
  type Quotation,
} from "@/lib/quotation-types";
import { quotationDraftPreviewHref, type DraftCreationReview } from "@/lib/quotations/draft-preview";
import { formatQuotationNumber } from "@/lib/quotations/document";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { QuotationRowActions } from "@/components/quotation-row-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { getApiErrorMessage, readJsonArrayResponse } from "@/lib/fetch-json";
import { formatCurrency, formatDateShort } from "@/lib/formatters";
import { getVisiblePages } from "@/lib/pagination";
import { formatCollectionState } from "@/lib/sales/payment";
import { cn } from "@/lib/utils";
import { posQuotationSalesHref } from "@/lib/pos/cart";
import { CancelQuotationRevision } from "@/components/cancel-quotation-revision";

const QuotationDetailViewer = dynamic(() => import("@/components/quotation-detail-viewer").then((module) => module.QuotationDetailViewer));
const QuotationDraftViewer = dynamic(() => import("@/components/quotation-draft-viewer").then((module) => module.QuotationDraftViewer));
const SaleDetailViewer = dynamic(() => import("@/components/pos/sale-detail-viewer").then((module) => module.SaleDetailViewer));
type LifecycleDataset = "issued" | "archived" | "drafts";

type QuotationDraftListItem = {
  id: string;
  clientName: string;
  createdAt: string;
  updatedAt: string;
  revisionOfId?: string | null;
  revisionOf?: { id: string; createdAt: string } | null;
  createdBy?: QuotationDraftActor | null;
  updatedBy?: QuotationDraftActor | null;
};

const LIFECYCLE_VIEWS: readonly {
  value: QuotationLifecycleView;
  label: string;
}[] = [
  { value: "drafts", label: "Drafts" },
  { value: "active", label: "Active" },
  { value: "sold", label: "Sold" },
  { value: "rejected", label: "Declined" },
  { value: "archived", label: "Archived" },
];

export default function QuotationsPage() {
  return (
    <Suspense fallback={<QuotationsFallback />}>
      <QuotationsWorkspace />
    </Suspense>
  );
}

function QuotationsFallback() {
  return (
    <div className="space-y-8 text-ink-strong">
      <h1 className="text-3xl font-semibold tracking-tight">Quotations</h1>
      <LoadingIndicator label="Loading quotations..." />
    </div>
  );
}

function QuotationsWorkspace() {
  const currentUser = useCurrentUser();
  const canExport = canExportQuotations(currentUser.role);
  const [isExporting, setIsExporting] = useState(false);
  const exportCurrent = useRef(false);
  const preferences = useUserPreferences();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedView = searchParams.get("view");
  const requestedQuotationId = searchParams.get("quotationId")?.trim().slice(0, 100) || null;
  const requestedDraftId = searchParams.get("draftId")?.trim().slice(0, 100) || null;
  const view = parseQuotationLifecycleView(requestedView) ?? preferences.quotationsDefaultTab;
  const [quotes, setQuotes] = useState<QuotationListItem[]>([]);
  const [archivedQuotes, setArchivedQuotes] = useState<QuotationListItem[]>([]);
  const [drafts, setDrafts] = useState<QuotationDraftListItem[]>([]);
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get("q")?.slice(0, 200) ?? "");
  const [requestedPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState({ issued: true, archived: true, drafts: true });
  const requests = useRef<Partial<Record<LifecycleDataset, AbortController>>>({});
  const archiveRequested = useRef(false);
  const isLoading = loading[view === "drafts" ? "drafts" : view === "archived" ? "archived" : "issued"];
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [draftPreviewId, setDraftPreviewId] = useState<string | null>(null);
  const [creationReview, setCreationReview] = useState<DraftCreationReview | null>(null);
  const [detailSaleId, setDetailSaleId] = useState<string | null>(null);
  const activeDraftId = requestedDraftId ?? draftPreviewId;
  const itemsPerPage = preferences.tablePageSize;

  useEffect(() => {
    exportCurrent.current = true;
    const endSession = () => { exportCurrent.current = false; };
    window.addEventListener(SESSION_ENDED_EVENT, endSession);
    return () => {
      exportCurrent.current = false;
      window.removeEventListener(SESSION_ENDED_EVENT, endSession);
    };
  }, []);

  const fetchDataset = useCallback(async (dataset: LifecycleDataset) => {
    requests.current[dataset]?.abort();
    const controller = new AbortController();
    requests.current[dataset] = controller;
    const url = dataset === "drafts" ? "/api/quotation-drafts?summary=1"
      : dataset === "archived" ? "/api/quotations?view=archived&summary=1" : "/api/quotations?summary=1";
    const fallback = dataset === "drafts" ? "Failed to fetch drafts" : "Failed to fetch quotations";
    try {
      // Let effect cleanup cancel a superseded load before starting the request.
      await Promise.resolve();
      if (controller.signal.aborted) return;
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (dataset === "drafts") {
        const result = await readJsonArrayResponse<QuotationDraftListItem>(response, fallback);
        if (controller.signal.aborted) return;
        if (result.ok) setDrafts(result.data);
        else toast.error(result.error);
      } else {
        const result = await readJsonArrayResponse<QuotationListItem>(response, fallback);
        if (controller.signal.aborted) return;
        if (result.ok) {
          if (dataset === "archived") setArchivedQuotes(result.data);
          else setQuotes(result.data);
        } else toast.error(result.error);
      }
    } catch {
      if (!controller.signal.aborted) toast.error(fallback);
    } finally {
      if (!controller.signal.aborted) setLoading((previous) => ({ ...previous, [dataset]: false }));
    }
  }, []);

  const fetchLifecycle = useCallback(async () => {
    await Promise.all([
      fetchDataset("issued"), fetchDataset("drafts"),
      ...(archiveRequested.current ? [fetchDataset("archived")] : []),
    ]);
  }, [fetchDataset]);

  useScreenRefresh(fetchLifecycle);

  useEffect(() => {
    async function load() {
      await fetchLifecycle();
    }
    void load();
    const activeRequests = requests.current;
    return () => {
      Object.values(activeRequests).forEach((controller) => controller.abort());
      archiveRequested.current = false;
    };
  }, [fetchLifecycle]);

  useEffect(() => {
    if (view !== "archived" || archiveRequested.current) return;
    archiveRequested.current = true;
    void fetchDataset("archived");
  }, [view, fetchDataset]);

  useEffect(() => {
    if (requestedView?.trim().toLowerCase() !== "history") return;
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", "sold");
    window.history.replaceState(null, "", `/quotations?${params}`);
  }, [requestedView, searchParams]);

  const stats = useMemo(() => {
    return quotes.reduce(
      (summary, quotation) => {
        if (normalizeQuotationStatus(quotation.status) === "pending") {
          summary.needsReview += 1;
        }
        if (canProcessQuotationSale(quotation)) {
          summary.readyForSale += 1;
        }
        if (
          isConvertedQuotationStatus(quotation.status) ||
          Boolean(quotation.sale)
        ) {
          summary.converted += 1;
        }
        return summary;
      },
      { needsReview: 0, readyForSale: 0, converted: 0 },
    );
  }, [quotes]);

  const filteredQuotes = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    const source =
      view === "archived"
        ? archivedQuotes
        : quotes.filter((quotation) =>
            quotationMatchesIssuedView(
              quotation,
              view === "drafts" ? "active" : view,
            ),
          );
    if (view === "drafts") return [];
    return source.filter((quotation) => quotationMatchesSearch(quotation, query));
  }, [archivedQuotes, quotes, searchTerm, view]);

  const filteredDrafts = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (view !== "drafts") return [];
    return drafts.filter((draft) => {
      if (!query) return true;
      const client = draft.clientName.trim() || "Untitled draft";
      return client.toLowerCase().includes(query);
    });
  }, [drafts, searchTerm, view]);

  const rows = view === "drafts" ? filteredDrafts : filteredQuotes;
  const totalPages = Math.ceil(rows.length / itemsPerPage);
  const currentPage = Math.min(requestedPage, Math.max(1, totalPages));
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = rows.slice(indexOfFirstItem, indexOfLastItem);

  async function exportQuotations() {
    if (!canExport || view === "drafts" || isExporting || isLoading || filteredQuotes.length === 0) return;
    setIsExporting(true);
    const params = new URLSearchParams({ view });
    if (searchTerm.trim()) params.set("q", searchTerm.trim());
    try {
      await downloadServerCsv(`/api/quotations/export?${params}`, `quotations-${view}.csv`, {
        isCurrent: () => exportCurrent.current,
        acceptResponse: (response) => {
          if (response.ok && (response.headers.get("X-Account-Id") !== currentUser.id ||
              response.headers.get("X-Account-Role") !== currentUser.role)) {
            throw new Error("Your session or access changed. Reload this page.");
          }
          return true;
        },
      });
    } catch (error) {
      if (exportCurrent.current) toast.error(error instanceof Error ? error.message : "Failed to export quotations");
    } finally {
      if (exportCurrent.current) setIsExporting(false);
    }
  }

  function setView(nextView: QuotationLifecycleView) {
    setCurrentPage(1);
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", nextView);
    params.delete("quotationId");
    params.delete("draftId");
    // Tab changes stay client-side; Archived loads on its first visit.
    window.history.replaceState(null, "", `/quotations?${params}`);
  }

  async function deleteDraft() {
    if (!deleteId) return;
    setDeletePending(true);
    try {
      const response = await fetch(`/api/quotation-drafts/${deleteId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: drafts.find((draft) => draft.id === deleteId)?.updatedAt }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        toast.error(getApiErrorMessage(body, "Unable to delete draft"));
        return;
      }
      toast.success("Draft deleted");
      setDeleteId(null);
      await fetchLifecycle();
    } catch {
      toast.error("Unable to delete draft");
    } finally {
      setDeletePending(false);
    }
  }

  function quotationCreated(quotation: Quotation, review: DraftCreationReview | null) {
    const href = `/quotations?view=active&quotationId=${encodeURIComponent(quotation.id)}`;
    setDraftPreviewId(null);
    setCreationReview(review);
    window.history.replaceState(null, "", "/quotations?view=active");
    const options = {
      action: { label: "Preview", onClick: () => router.push(href) },
    };
    if (review) toast.warning("Quotation created. Catalog values changed; review the saved quotation.", options);
    else toast.success("Quotation created.", options);
    void fetchLifecycle();
  }

  return (
    <div className="space-y-8 text-ink-strong">
      {activeDraftId ? (
        <Suspense fallback={null}>
          <QuotationDraftViewer key={activeDraftId} draftId={activeDraftId} confirmOnLoad={!requestedDraftId} onCreated={quotationCreated} onClose={() => {
            setDraftPreviewId(null);
            const params = new URLSearchParams(searchParams.toString());
            params.delete("draftId");
            window.history.replaceState(null, "", `/quotations${params.size ? `?${params}` : ""}`);
          }} />
        </Suspense>
      ) : requestedQuotationId ? (
        <Suspense fallback={null}>
          <QuotationDetailViewer key={requestedQuotationId} quotationId={requestedQuotationId} creationReview={creationReview} onClose={() => {
            const params = new URLSearchParams(searchParams.toString());
            params.delete("quotationId");
            window.history.replaceState(null, "", `/quotations${params.size ? `?${params}` : ""}`);
          }} />
        </Suspense>
      ) : null}
      <section className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">
            Quotations
          </h1>
          <p className="mt-2 text-muted-foreground">
            Continue shared drafts, create quotations for review, and archive records
            without deleting history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            variant="outline"
            className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
          >
            <Link href="/estimator">
              <Calculator className="size-4" />
              Estimator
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
            <Link href="/pos/history">
              <History className="size-4" />
              Sales History
            </Link>
          </Button>
        </div>
      </section>

      <section
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        aria-label="Quotation summary"
      >
        <SummaryCard
          label="Drafts"
          value={loading.drafts ? "—" : drafts.length.toLocaleString()}
          description="Saved editable estimates"
          icon={<FileText className="size-4" />}
          tone="slate"
        />
        <SummaryCard
          label="Needs review"
          value={loading.issued ? "—" : stats.needsReview.toLocaleString()}
          description="Pending estimator quotations"
          icon={<Clock3 className="size-4" />}
          tone="amber"
        />
        <SummaryCard
          label="Ready for sale"
          href={posQuotationSalesHref({ tab: "approved" })}
          hrefLabel="View accepted quotations"
          value={loading.issued ? "—" : stats.readyForSale.toLocaleString()}
          description="Accepted quotations"
          icon={<ShoppingCart className="size-4" />}
          tone="blue"
        />
        <SummaryCard
          label="Converted"
          value={loading.issued ? "—" : stats.converted.toLocaleString()}
          description="Processed as sales"
          icon={<CheckCircle2 className="size-4" />}
          tone="emerald"
        />
      </section>

      <section>
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-2xl font-semibold tracking-tight text-ink-strong">
              Quotation lifecycle
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Drafts stay editable until you create a quotation. Created quotations stay on Active
              until they are sold or rejected. Archive hides a record without
              deleting it.
            </p>
          </div>
          {canExport && view !== "drafts" ? (
            <Button
              type="button"
              variant="outline"
              className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
              disabled={isLoading || isExporting || filteredQuotes.length === 0}
              onClick={() => void exportQuotations()}
              title="Export all quotations matching this view and search, across every page"
            >
              <Download className="size-4" />
              {isExporting ? "Exporting..." : "Export CSV"}
            </Button>
          ) : null}
        </div>

        <Card className="gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
          <div className="flex flex-col gap-3 border-b border-line-subtle px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
              <Input
                aria-label="Search by client or quotation number"
                maxLength={200}
                placeholder="Search by client or quotation number..."
                className="h-9 border-control bg-surface pl-9"
                value={searchTerm}
                onChange={(event) => {
                  setSearchTerm(event.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            <Tabs
              value={view}
              onValueChange={(nextView) => {
                const parsed = parseQuotationLifecycleView(nextView);
                if (parsed) setView(parsed);
              }}
              className="w-fit max-w-full gap-0"
            >
              <TabsList
                aria-label="Quotation views"
                className="min-h-9 max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto"
              >
                {LIFECYCLE_VIEWS.map((option) => (
                  <TabsTrigger
                    key={option.value}
                    value={option.value}
                    className="h-7 flex-none px-2.5"
                  >
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <p className="text-xs whitespace-nowrap text-ink-muted sm:ml-auto">
              {rows.length} shown
            </p>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                  <TableHead className="px-5 font-semibold text-ink-label">
                    Client
                  </TableHead>
                  {view === "drafts" ? (
                    <>
                      <TableHead className="font-semibold text-ink-label">
                        Updated
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Created by
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Last updated by
                      </TableHead>
                    </>
                  ) : (
                    <>
                      <TableHead className="font-semibold text-ink-label">
                        Total amount
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Status
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Collection
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Line items
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Created
                      </TableHead>
                    </>
                  )}
                  <TableHead className="px-5 text-right font-semibold text-ink-label">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell
                      colSpan={view === "drafts" ? 5 : 7}
                      className="h-48 px-5"
                    >
                      <LoadingIndicator label="Loading quotations..." className="mx-auto" />
                    </TableCell>
                  </TableRow>
                ) : currentItems.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={view === "drafts" ? 5 : 7}
                      className="h-48 w-full px-5 text-center"
                    >
                      <EmptyState
                        searchTerm={searchTerm}
                        view={view}
                      />
                    </TableCell>
                  </TableRow>
                ) : view === "drafts" ? (
                  (currentItems as QuotationDraftListItem[]).map((draft) => (
                    <TableRow
                      key={draft.id}
                      className="border-line-subtle hover:bg-surface-subtle/60"
                    >
                      <TableCell className="px-5">
                        <p className="font-semibold text-ink">
                          {draft.clientName.trim() || "Untitled draft"}
                        </p>
                        {draft.revisionOf ? <Link className="mt-1 block text-xs text-ink-muted hover:underline" href={`/quotations?quotationId=${encodeURIComponent(draft.revisionOf.id)}`}>Revision of {formatQuotationNumber(draft.revisionOf)}</Link> : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-ink-muted">
                        {formatDateShort(draft.updatedAt)}
                      </TableCell>
                      <TableCell className="text-ink-body">
                        {quotationStaffLabel(draft.createdBy)}
                      </TableCell>
                      <TableCell className="text-ink-body">
                        {quotationStaffLabel(draft.updatedBy)}
                      </TableCell>
                      <TableCell className="px-5">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="brand"
                            onClick={() => setDraftPreviewId(draft.id)}
                            disabled={deletePending}
                          >
                            <FileCheck />
                            Create quotation
                          </Button>
                          <Button asChild variant="outline" size="sm"><Link href={quotationDraftPreviewHref(draft.id)}><Eye />Preview</Link></Button>
                          <Button
                            asChild
                            variant="outline"
                            size="sm"
                            className="border-line"
                          >
                            <Link
                              href={`/estimator?draftId=${encodeURIComponent(draft.id)}`}
                            >
                              <SquarePen />
                              Edit
                            </Link>
                          </Button>
                          {draft.revisionOfId ? <CancelQuotationRevision quotationId={draft.revisionOfId} revisionId={draft.id} revisionUpdatedAt={draft.updatedAt} onCanceled={() => { void fetchLifecycle(); }} /> : <Button
                            variant="outline"
                            size="sm"
                            className="border-line"
                            onClick={() => setDeleteId(draft.id)}
                          >
                            <Trash2 />
                            Delete
                          </Button>}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  (currentItems as QuotationListItem[]).map((quotation) => (
                    <TableRow
                      key={quotation.id}
                      className="border-line-subtle hover:bg-surface-subtle/60"
                    >
                      <TableCell className="px-5">
                        <div className="min-w-40">
                          <p className="font-semibold text-ink">
                            {quotation.clientName}
                          </p>
                          <p className="mt-0.5 max-w-44 truncate text-xs text-ink-muted">
                            {formatQuotationNumber(quotation)}
                          </p>
                          {quotation.revisionOf ? <Link className="mt-1 block text-xs text-ink-muted hover:underline" href={`/quotations?quotationId=${encodeURIComponent(quotation.revisionOf.id)}`}>Revision of {formatQuotationNumber(quotation.revisionOf)}</Link> : null}
                        </div>
                      </TableCell>
                      <TableCell className="font-semibold tabular-nums text-ink">
                        {formatCurrency(
                          quotation.sale?.totalAmount ?? quotation.totalAmount,
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={customerQuotationLabel(quotation)} />
                        {quotation.validUntil && !quotation.sale ? <p className="mt-1 text-xs text-ink-muted">{quotation.isExpired ? "Expired" : `Valid until ${formatDateShort(quotation.validUntil)}`}</p> : null}
                      </TableCell>
                      <TableCell>
                        <QuotationCollectionCell
                          quotation={quotation}
                          onOpenInvoice={setDetailSaleId}
                        />
                      </TableCell>
                      <TableCell className="text-ink-body">
                        {quotation.itemCount} item
                        {quotation.itemCount === 1 ? "" : "s"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-ink-muted">
                        {formatDateShort(quotation.createdAt)}
                      </TableCell>
                      <TableCell className="px-5">
                        <QuotationRowActions
                          quotation={quotation}
                          onOpenInvoice={setDetailSaleId}
                          onUpdated={() => {
                            void fetchLifecycle();
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex flex-col gap-4 border-t border-line-subtle bg-surface-subtle/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink-muted">
              Showing{" "}
              <span className="font-medium text-ink-label">
                {rows.length === 0 ? 0 : indexOfFirstItem + 1}
              </span>{" "}
              to{" "}
              <span className="font-medium text-ink-label">
                {Math.min(indexOfLastItem, rows.length)}
              </span>{" "}
              of{" "}
              <span className="font-medium text-ink-label">{rows.length}</span>{" "}
              entries
            </p>

            <div
              className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-sm"
              role="navigation"
              aria-label="Quotation pages"
            >
              <Button
                variant="ghost"
                size="sm"
                className="size-8 rounded-full p-0"
                onClick={() =>
                  setCurrentPage(Math.max(currentPage - 1, 1))
                }
                disabled={currentPage === 1}
              >
                <ChevronLeft className="size-4" />
                <span className="sr-only">Previous page</span>
              </Button>

              <div className="flex items-center gap-1">
                {getVisiblePages(currentPage, totalPages).map((page, index) =>
                  page === "ellipsis" ? (
                    <span
                      key={`ellipsis-${index}`}
                      aria-hidden="true"
                      className="px-1 text-xs font-semibold text-ink-faint"
                    >
                      …
                    </span>
                  ) : (
                    <Button
                      key={page}
                      variant={currentPage === page ? "default" : "ghost"}
                      size="sm"
                      aria-label={`Page ${page}`}
                      aria-current={currentPage === page ? "page" : undefined}
                      className={`size-8 rounded-full text-xs font-semibold ${
                        currentPage === page
                          ? "bg-brand text-brand-foreground hover:bg-brand-hover"
                          : ""
                      }`}
                      onClick={() => setCurrentPage(page)}
                    >
                      {page}
                    </Button>
                  ),
                )}
              </div>

              <Button
                variant="ghost"
                size="sm"
                className="size-8 rounded-full p-0"
                onClick={() =>
                  setCurrentPage(Math.min(currentPage + 1, totalPages))
                }
                disabled={currentPage === totalPages || totalPages === 0}
              >
                <ChevronRight className="size-4" />
                <span className="sr-only">Next page</span>
              </Button>
            </div>
          </div>
        </Card>
      </section>

      <CatalogConfirmDialog
        open={Boolean(deleteId)}
        pending={deletePending}
        title="Delete this draft?"
        description="This permanently deletes the saved draft. Created quotations are not affected."
        confirmLabel="Delete draft"
        pendingLabel="Deleting…"
        confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
        onOpenChange={(open) => {
          if (!open && !deletePending) setDeleteId(null);
        }}
        onConfirm={() => {
          void deleteDraft();
        }}
      />
      {detailSaleId ? (
        <Suspense fallback={null}>
          <SaleDetailViewer
            saleId={detailSaleId}
            onOpenChange={(open) => {
              if (!open) setDetailSaleId(null);
            }}
            onVoided={() => {
              void fetchLifecycle();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function EmptyState({
  searchTerm,
  view,
}: {
  searchTerm: string;
  view: QuotationLifecycleView;
}) {
  const title = searchTerm.trim()
    ? "No matching records"
    : view === "drafts"
      ? "No shared drafts"
      : view === "archived"
        ? "No archived quotations"
        : view === "sold"
          ? "No sold quotations"
          : view === "rejected"
            ? "No rejected quotations"
            : "No active quotations";
  const description = searchTerm.trim()
    ? "Try a different client name or quotation number."
    : view === "drafts"
      ? "Calculate an estimate, then save it as a shared draft. Anyone on staff can continue it or issue it."
      : view === "sold"
        ? "Quotations appear here after checkout converts them to a sale."
        : view === "rejected"
          ? "Rejected quotations stay here until you reopen or archive them."
          : view === "archived"
            ? "Archive hides a quotation from the working tabs without deleting it."
            : "Open the estimator to calculate and save a draft.";

  return (
    <div className="mx-auto flex w-full flex-col items-center justify-center whitespace-normal text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
        {view === "archived" ? (
          <Archive className="size-5" />
        ) : (
          <FileText className="size-5" />
        )}
      </div>
      <p className="mt-4 text-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-ink-muted">{description}</p>
      {!searchTerm && (view === "drafts" || view === "active") ? (
        <Button asChild variant="outline" className="mt-4 border-line">
          <Link href="/estimator">
            <Calculator />
            Estimator
          </Link>
        </Button>
      ) : null}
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
  label: string;
  value: string;
  description: string;
  icon: ReactNode;
  tone: "amber" | "blue" | "emerald" | "slate";
  href?: string;
  hrefLabel?: string;
}) {
  const iconTone = {
    amber: "bg-warning-soft text-warning",
    blue: "bg-info-soft text-info",
    emerald: "bg-success-soft text-success",
    slate: "bg-surface-muted text-ink-label",
  }[tone];

  return (
    <Card className="gap-0 border-0 py-3 shadow-sm ring-line">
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

function StatusBadge({ status }: { status: string }) {
  return <Badge className={statusClasses(status)}>{status}</Badge>;
}

function QuotationCollectionCell({
  quotation,
  onOpenInvoice,
}: {
  quotation: QuotationListItem;
  onOpenInvoice: (saleId: string) => void;
}) {
  const sale = quotation.sale;
  if (!sale) {
    return <span className="text-ink-faint">—</span>;
  }

  const showBalance =
    sale.collectionState !== "VOIDED" && sale.remainingBalance > 0;
  const dueLabel =
    showBalance && sale.paymentDueAt
      ? formatDateShort(sale.paymentDueAt)
      : null;

  return (
    <div className="min-w-40 space-y-0.5">
      <p
        className={cn(
          "text-sm font-medium",
          statusTextClasses(sale.collectionState),
        )}
      >
        {formatCollectionState(sale.collectionState)}
      </p>
      {sale.collectionState !== "VOIDED" ? (
        <p className="text-xs tabular-nums text-ink-muted">
          Paid {formatCurrency(sale.amountPaid)}
          {showBalance
            ? ` · Balance ${formatCurrency(sale.remainingBalance)}`
            : ""}
        </p>
      ) : null}
      {dueLabel ? (
        <p className="text-xs text-ink-muted">Due {dueLabel}</p>
      ) : null}
      <button
        type="button"
        onClick={() => onOpenInvoice(sale.id)}
        className="block max-w-52 truncate text-left text-xs font-medium text-ink-body hover:text-ink-strong hover:underline"
      >
        Invoice {sale.invoiceNumber}
      </button>
    </div>
  );
}
