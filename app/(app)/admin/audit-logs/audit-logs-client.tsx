"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Loader2,
  RefreshCw,
  ScrollText,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { downloadServerCsv } from "@/lib/download-export";
import { useCurrentUser, type CurrentUser } from "@/components/app-shell";
import { useSessionPageQuery } from "@/components/use-session-page-query";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { AUDIT_PAGE_SIZE_OPTIONS, readAuditPageSize, saveAuditPageSize } from "@/lib/audit/page-size-preference";
import { formatAuditTimestamp } from "@/lib/audit/format";
import { presentAuditDetails } from "@/lib/audit/presentation";
import { auditActorLabel, auditIdentityLabel, groupAuditActors } from "@/lib/audit/identity-labels";
import {
  auditDateError,
  auditQueryParams,
  changeAuditCategory,
  changeAuditDropdown,
  retainSelectedAuditOptions,
} from "@/lib/audit/client-filters";
import type {
  AuditCategoryFilter,
  AuditLogDetailResponse,
  AuditLogListItem,
  AuditLogListResponse,
  AuditLogQuery,
} from "@/lib/audit/types";
import { getVisiblePages } from "@/lib/pagination";
import { cn } from "@/lib/utils";

const ALL_FILTER = "ALL";
const RECORD_LINK_TYPES = [
  "MATERIAL",
  "SALE",
  "QUOTATION",
  "QUOTATION_DRAFT",
  "ACCOUNT",
];

const categories: { value: AuditCategoryFilter; label: string }[] = [
  { value: "BUSINESS", label: "Business Activity" },
  { value: "SECURITY", label: "Security" },
  { value: "ALL", label: "All Activity" },
];

const headerButtonClass =
  "h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm";

function Outcome({
  item,
}: {
  item: Pick<AuditLogListItem, "outcome" | "outcomeLabel">;
}) {
  const tone =
    item.outcome === "SUCCESS"
      ? "bg-success-soft text-success"
      : item.outcome === "FAILED" || item.outcome === "BLOCKED"
        ? "bg-danger-soft text-danger"
        : "bg-surface-muted text-ink-body";

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}
    >
      {item.outcomeLabel}
    </span>
  );
}

const filterSelectTriggerClass =
  "h-9! w-full border-control bg-surface py-0! leading-none data-[size=default]:h-9!";

function FilterSelect({
  id,
  label,
  value,
  onChange,
  allLabel,
  children,
  trailing,
  className,
  describedBy,
}: {
  id: string;
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  allLabel: string;
  children: ReactNode;
  trailing?: ReactNode;
  className?: string;
  describedBy?: string;
}) {
  const select = (
    <Select
      value={value ?? ALL_FILTER}
      onValueChange={(next) => onChange(next === ALL_FILTER ? null : next)}
    >
      <SelectTrigger id={id} className={filterSelectTriggerClass} aria-describedby={describedBy}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_FILTER}>{allLabel}</SelectItem>
        {children}
      </SelectContent>
    </Select>
  );

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id} className="text-xs text-ink-muted">
        {label}
      </Label>
      {trailing ? (
        <div className="flex items-stretch gap-2">
          <div className="min-w-0 flex-1">{select}</div>
          {trailing}
        </div>
      ) : (
        select
      )}
    </div>
  );
}

function ViewEventButton({
  item,
  onView,
}: {
  item: AuditLogListItem;
  onView: (item: AuditLogListItem, button: HTMLButtonElement) => void;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-8 text-xs text-ink-strong hover:bg-surface-subtle hover:text-ink-strong"
      aria-label={`View ${item.actionLabel} for ${item.target.name}`}
      onClick={(event) => onView(item, event.currentTarget)}
    >
      <Eye className="size-3.5" />
      View
    </Button>
  );
}

export default function AuditLogsClient() {
  const currentUser = useCurrentUser();
  return <AuditLogsContent key={currentUser.id} currentUser={currentUser} />;
}

function AuditLogsContent({ currentUser }: { currentUser: CurrentUser }) {
  // The page-size control appears only after client data loads, so restoring
  // browser storage here keeps the initial server and hydration markup identical.
  const [query, setQuery] = useState(() => parseAuditLogQuery(
    new URLSearchParams({ pageSize: String(readAuditPageSize(currentUser.id)) }),
  ));
  const [searchDraft, setSearchDraft] = useState(query.q ?? "");
  const [datesDraft, setDatesDraft] = useState({ from: query.from, to: query.to });
  const [options, setOptions] = useState<AuditLogListResponse["filterOptions"]>();
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState<AuditLogListItem | null>(null);
  const [detail, setDetail] = useState<AuditLogDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const viewButton = useRef<HTMLButtonElement | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listKey = auditQueryParams(query).toString();
  const { data, error, loading, refresh, cache } = useSessionPageQuery<AuditLogListResponse>(
    `/api/audit-logs?${listKey}`, currentUser, "Could not load audit history. Please try again.",
    () => {
      setOptions(undefined);
      setSelected(null);
      setDetail(null);
      setDetailError(null);
    },
    (data) => {
      setOptions((previous) => retainSelectedAuditOptions(previous, data));
      if (data.page > data.totalPages) {
        setQuery((current) => ({ ...current, page: data.totalPages }));
      }
    },
  );
  const dateError = auditDateError(datesDraft.from, datesDraft.to);
  const searchPending = (searchDraft.trim() || null) !== query.q;
  const datasetMatches = Boolean(data && auditQueryParams(data.filters).toString() === listKey);
  const resultsLoading = loading || (!datasetMatches && !error);

  useEffect(() => {
    if (!searchPending) return;
    searchTimer.current = setTimeout(() => {
      searchTimer.current = null;
      setQuery((current) => ({ ...current, q: searchDraft.trim() || null, page: 1 }));
    }, 300);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [searchDraft, searchPending]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    const valid = cache.guard();

    async function load() {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(true);
      try {
        const response = await fetch(
          `/api/audit-logs/${encodeURIComponent(selected!.id)}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!valid() || !cache.acceptResponse(response)) return;
        const result = await readJsonObjectResponse<AuditLogDetailResponse>(
          response,
          "Could not load this event.",
        );
        if (controller.signal.aborted || !valid()) return;
        if (result.ok) {
          setDetail(result.data);
        } else {
          if (cache.rejectAccess(result.status, result.error)) return;
          setDetailError(
            result.status === 404
              ? "This event is unavailable or you no longer have permission to view it."
              : result.error,
          );
        }
      } catch {
        if (!controller.signal.aborted && valid()) {
          setDetailError("Could not load this event. Please try again.");
        }
      } finally {
        if (!controller.signal.aborted && valid()) setDetailLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [selected, detailRevision, cache]);

  function changeCategory(category: AuditCategoryFilter) {
    setQuery((current) => changeAuditCategory(current, category));
  }

  function applySearch(event: FormEvent) {
    event.preventDefault();
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = null;
    setQuery((current) => ({ ...current, q: searchDraft.trim() || null, page: 1 }));
  }

  function changeDates(field: "from" | "to", value: string) {
    const next = { ...datesDraft, [field]: value };
    setDatesDraft(next);
    if (!auditDateError(next.from, next.to)) {
      setQuery((current) => ({ ...current, ...next, page: 1 }));
    }
  }

  function changeDropdown(filters: Parameters<typeof changeAuditDropdown>[1]) {
    setQuery((current) => changeAuditDropdown(current, filters));
  }

  function resetFilters() {
    const next = parseAuditLogQuery(
      new URLSearchParams({ category: query.category, pageSize: String(query.pageSize) }),
    );
    setQuery(next);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = null;
    setSearchDraft("");
    setDatesDraft({ from: next.from, to: next.to });
  }

  async function exportCsv() {
    if (resultsLoading || error || !datasetMatches || searchPending || dateError || exporting) return;
    setExporting(true);
    const valid = cache.guard();
    try {
      await downloadServerCsv(`/api/audit-logs/export?${listKey}`, "audit.csv", {
        isCurrent: valid, acceptResponse: (response) => cache.acceptResponse(response),
      });
      if (valid()) refresh();
    } catch (error) {
      if (!valid()) return;
      toast.error(
        error instanceof Error ? error.message : "Could not export audit history.",
      );
    } finally {
      setExporting(false);
    }
  }

  function openEvent(item: AuditLogListItem, button: HTMLButtonElement) {
    viewButton.current = button;
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setSelected(item);
  }

  const event = detail?.event;
  const rangeStart =
    !data || data.totalCount === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const rangeEnd = data
    ? Math.min(data.page * data.pageSize, data.totalCount)
    : 0;

  return (
    <div className="space-y-8 text-ink-strong">
      <section className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-tight">Audit Log</h1>
          <p className="mt-2 text-muted-foreground">
            Recorded business activity and security history. Times shown in
            Manila (UTC+8).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className={headerButtonClass}
            onClick={() => refresh()}
            disabled={resultsLoading}
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            className={headerButtonClass}
            onClick={() => void exportCsv()}
            disabled={resultsLoading || exporting || !datasetMatches || Boolean(error) || searchPending || Boolean(dateError)}
          >
            {exporting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {exporting ? "Exporting..." : "Export CSV"}
          </Button>
        </div>
      </section>

      <section>
        <Card className="gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
          <div className="space-y-3 border-b border-line-subtle px-4 py-3">
            <Tabs
              value={query.category}
              onValueChange={(value) =>
                changeCategory(value as AuditCategoryFilter)
              }
              className="w-fit gap-0"
            >
              <TabsList aria-label="Audit activity" className="h-9">
                {categories.map((category) => (
                  <TabsTrigger
                    key={category.value}
                    value={category.value}
                    className="flex-none px-2.5"
                  >
                    {category.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>

            <form onSubmit={applySearch} noValidate className="space-y-3" aria-label="Audit filters">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label
                    htmlFor="audit-search"
                    className="text-xs text-ink-muted"
                  >
                    Target or reference
                  </Label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
                    <Input
                      id="audit-search"
                      className="h-9 border-control bg-surface pl-9"
                      value={searchDraft}
                      maxLength={80}
                      placeholder="Search target name, reference or ID"
                      onKeyDown={(event) => {
                        if (event.key === "Enter") applySearch(event);
                      }}
                      onChange={(event) =>
                        setSearchDraft(event.target.value)
                      }
                    />
                  </div>
                </div>

                <div className="grid w-full gap-3 sm:grid-cols-2 lg:w-auto lg:min-w-md">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="audit-from"
                      className="text-xs text-ink-muted"
                    >
                      From (Manila)
                    </Label>
                    <Input
                      id="audit-from"
                      type="date"
                      value={datesDraft.from}
                      aria-invalid={Boolean(dateError)}
                      aria-describedby={dateError ? "audit-date-error" : undefined}
                      className="h-9 border-control bg-surface"
                      onChange={(event) =>
                        changeDates("from", event.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="audit-to" className="text-xs text-ink-muted">
                      Through (Manila)
                    </Label>
                    <Input
                      id="audit-to"
                      type="date"
                      value={datesDraft.to}
                      aria-invalid={Boolean(dateError)}
                      aria-describedby={dateError ? "audit-date-error" : undefined}
                      className="h-9 border-control bg-surface"
                      onChange={(event) =>
                        changeDates("to", event.target.value)
                      }
                    />
                  </div>
                </div>
              </div>

              {dateError ? (
                <p id="audit-date-error" role="status" className="text-xs text-danger">
                  {dateError} Results use the last valid range: {query.from} through {query.to} (Manila).
                </p>
              ) : null}
              {searchPending ? (
                <p role="status" className="text-xs text-ink-muted">
                  Search is updating… Press Enter to search now.
                </p>
              ) : null}

              <div
                className={`grid gap-3 sm:grid-cols-2 ${
                  query.category !== "BUSINESS"
                    ? "xl:grid-cols-6"
                    : "xl:grid-cols-4"
                }`}
              >
                {query.category !== "BUSINESS" ? (
                  <FilterSelect
                    id="audit-group"
                    label="Security groups"
                    value={query.group}
                    allLabel="All security groups"
                    onChange={(value) =>
                      changeDropdown({
                        group: value as AuditLogQuery["group"],
                      })
                    }
                  >
                    {options?.groups.includes("SIGN_IN_VERIFICATION") || query.group === "SIGN_IN_VERIFICATION" ? (
                      <SelectItem value="SIGN_IN_VERIFICATION">Sign-in &amp; Verification</SelectItem>
                    ) : null}
                    {options?.groups.includes("ACCOUNTS_PERMISSIONS") || query.group === "ACCOUNTS_PERMISSIONS" ? (
                      <SelectItem value="ACCOUNTS_PERMISSIONS">Accounts &amp; Permissions</SelectItem>
                    ) : null}
                  </FilterSelect>
                ) : null}

                <FilterSelect
                  id="audit-actor"
                  label="Performed by"
                  value={query.actor}
                  allLabel="All"
                  describedBy="audit-identity-help"
                  onChange={(value) => changeDropdown({ actor: value })}
                >
                  {query.actor &&
                  !options?.actors.some(
                    (actor) => actor.id === query.actor,
                  ) ? (
                    <SelectItem value={query.actor}>{query.actor}</SelectItem>
                  ) : null}
                  {groupAuditActors(options?.actors ?? []).map((group) => (
                    <SelectGroup key={group.label}>
                      <SelectLabel>{group.label}</SelectLabel>
                      {group.actors.map((actor) => (
                        <SelectItem key={actor.id} value={actor.id}>{auditActorLabel(actor)}</SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </FilterSelect>

                {query.category !== "BUSINESS" ? (
                  <FilterSelect
                    id="audit-affected-account"
                    label="Affected account"
                    value={query.affectedAccount}
                    allLabel="All accounts"
                    describedBy="audit-identity-help"
                    onChange={(value) => changeDropdown({ affectedAccount: value })}
                  >
                    {query.affectedAccount && !options?.affectedAccounts.some((account) => account.id === query.affectedAccount)
                      ? <SelectItem value={query.affectedAccount}>{query.affectedAccount}</SelectItem> : null}
                    {options?.affectedAccounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>{auditIdentityLabel(account)}</SelectItem>
                    ))}
                  </FilterSelect>
                ) : null}

                <FilterSelect
                  id="audit-action"
                  label="Actions"
                  value={query.action}
                  allLabel="All actions"
                  onChange={(value) => changeDropdown({ action: value })}
                >
                  {query.action &&
                  !options?.actions.some(
                    (action) => action.value === query.action,
                  ) ? (
                    <SelectItem value={query.action}>{query.action}</SelectItem>
                  ) : null}
                  {options?.actions.map((action) => (
                    <SelectItem key={action.value} value={action.value}>
                      {action.label}
                    </SelectItem>
                  ))}
                </FilterSelect>

                <FilterSelect
                  id="audit-outcome"
                  label="Results"
                  value={query.outcome}
                  allLabel="All results"
                  className="sm:col-span-2 xl:col-span-2"
                  onChange={(value) =>
                    changeDropdown({
                      outcome: value as AuditLogQuery["outcome"],
                    })
                  }
                  trailing={
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-auto! self-stretch border-line bg-surface px-3"
                        onClick={resetFilters}
                      >
                        Reset
                      </Button>
                    </>
                  }
                >
                  {query.outcome &&
                  !options?.outcomes.some(
                    (outcome) => outcome.value === query.outcome,
                  ) ? (
                    <SelectItem value={query.outcome}>
                      {query.outcome === "NOT_RECORDED" ? "Not recorded" : query.outcome === "UNKNOWN" ? "Outcome unknown" : query.outcome.toLowerCase().replace(/^./, (letter) => letter.toUpperCase())}
                    </SelectItem>
                  ) : null}
                  {options?.outcomes.map((outcome) => (
                    <SelectItem key={outcome.value} value={outcome.value}>
                      {outcome.label}
                    </SelectItem>
                  ))}
                </FilterSelect>
              </div>

              <p id="audit-identity-help" className="text-xs text-ink-muted">
                System processes record automatic activity. Unauthenticated means no verified caller;
                it can include failed sign-ins. “Not recorded” means the historical identity is missing.
                Affected account uses recorded account identities, including accounts that no longer exist.
              </p>
            </form>
          </div>

          <div aria-live="polite" aria-busy={resultsLoading}>
            <div className="hidden md:block">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                      <TableHead className="px-5 font-semibold text-ink-label">
                        Date & Time
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Performed by
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Role
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Action
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Target
                      </TableHead>
                      <TableHead className="font-semibold text-ink-label">
                        Result
                      </TableHead>
                      <TableHead className="px-5 text-right font-semibold text-ink-label">
                        View
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {resultsLoading ? (
                      <TableRow>
                        <TableCell colSpan={7} className="h-48 px-5">
                          <p
                            className="flex items-center justify-center gap-2 text-sm text-ink-muted"
                            role="status"
                          >
                            <Loader2 className="size-4 animate-spin" />
                            Loading audit history…
                          </p>
                        </TableCell>
                      </TableRow>
                    ) : error ? (
                      <TableRow>
                        <TableCell colSpan={7} className="h-48 px-5">
                          <div
                            className="flex flex-col items-center justify-center gap-3 text-center"
                            role="alert"
                          >
                            <p className="text-sm text-danger">{error}</p>
                            <Button
                              variant="outline"
                              className="border-line"
                              onClick={() =>
                                refresh()
                              }
                            >
                              Try again
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : !data?.items.length ? (
                      <TableRow>
                        <TableCell colSpan={7} className="h-48 px-5">
                          <div className="flex flex-col items-center justify-center text-center">
                            <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
                              <ScrollText className="size-5" />
                            </div>
                            <p className="mt-4 text-sm font-semibold text-ink">
                              No recorded activity
                            </p>
                            <p className="mt-1 max-w-sm text-sm text-ink-muted">
                              No events match these filters within your
                              permitted history.
                            </p>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      data.items.map((item) => (
                        <TableRow
                          key={item.id}
                          className="border-line-subtle hover:bg-surface-subtle/60"
                        >
                          <TableCell className="px-5 whitespace-nowrap text-ink-body">
                            <time dateTime={item.createdAt}>
                              {formatAuditTimestamp(item.createdAt)}
                            </time>
                            {item.isLegacy ? (
                              <span className="mt-0.5 block text-xs text-ink-muted">
                                Legacy record
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="max-w-44 wrap-break-word whitespace-normal font-medium text-ink">
                            {item.actor.name}
                          </TableCell>
                          <TableCell className="text-ink-body">
                            {item.actor.roleLabel}
                          </TableCell>
                          <TableCell className="max-w-52 whitespace-normal text-ink">
                            {item.actionLabel}
                          </TableCell>
                          <TableCell className="max-w-56 wrap-break-word whitespace-normal">
                            <span className="font-medium text-ink">
                              {item.target.name}
                            </span>
                            <span className="mt-0.5 block text-xs text-ink-muted">
                              {item.target.reference ?? item.target.id}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Outcome item={item} />
                          </TableCell>
                          <TableCell className="px-5 text-right">
                            <ViewEventButton item={item} onView={openEvent} />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="divide-y divide-line-subtle md:hidden">
              {resultsLoading ? (
                <p
                  className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-ink-muted"
                  role="status"
                >
                  <Loader2 className="size-4 animate-spin" />
                  Loading audit history…
                </p>
              ) : error ? (
                <div
                  className="space-y-3 px-4 py-10 text-center"
                  role="alert"
                >
                  <p className="text-sm text-danger">{error}</p>
                  <Button
                    variant="outline"
                    className="border-line"
                    onClick={() => refresh()}
                  >
                    Try again
                  </Button>
                </div>
              ) : !data?.items.length ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-sm font-semibold text-ink">
                    No recorded activity
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    No events match these filters within your permitted
                    history.
                  </p>
                </div>
              ) : (
                <ul aria-label="Audit events">
                  {data.items.map((item) => (
                    <li key={item.id} className="space-y-2 px-4 py-4">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-ink-strong">
                          {item.actionLabel}
                        </p>
                        <Outcome item={item} />
                      </div>
                      <p className="wrap-break-word text-sm">
                        {item.target.name}{" "}
                        <span className="text-ink-muted">
                          {item.target.reference ?? item.target.id}
                        </span>
                      </p>
                      <p className="text-xs text-ink-muted">
                        Performed by: {auditActorLabel(item.actor)}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <time
                          className="text-xs text-ink-muted"
                          dateTime={item.createdAt}
                        >
                          {formatAuditTimestamp(item.createdAt)}
                          {item.isLegacy ? " · Legacy" : ""}
                        </time>
                        <ViewEventButton item={item} onView={openEvent} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {data && datasetMatches && !error ? (
            <div className="flex flex-col gap-4 border-t border-line-subtle bg-surface-subtle/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-muted">
                Showing{" "}
                <span className="font-medium text-ink-label">{rangeStart}</span>{" "}
                to{" "}
                <span className="font-medium text-ink-label">{rangeEnd}</span> of{" "}
                <span className="font-medium text-ink-label">
                  {data.totalCount.toLocaleString()}
                </span>{" "}
                entries
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <div>
                  <Label htmlFor="audit-page-size" className="sr-only">
                    Events per page
                  </Label>
                  <Select
                    value={String(query.pageSize)}
                    onValueChange={(value) => {
                      const pageSize = AUDIT_PAGE_SIZE_OPTIONS.find((size) => String(size) === value);
                      if (pageSize === undefined) return;
                      saveAuditPageSize(currentUser.id, pageSize);
                      changeDropdown({ pageSize });
                    }}
                  >
                    <SelectTrigger
                      id="audit-page-size"
                      className="h-9 w-34 border-control bg-surface data-[size=default]:h-9"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {AUDIT_PAGE_SIZE_OPTIONS.map((size) => (
                        <SelectItem key={size} value={String(size)}>
                          {size} per page
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <nav
                  aria-label="Audit pagination"
                  className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-sm"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Previous page"
                    className="size-8 rounded-full p-0"
                    disabled={data.page <= 1 || resultsLoading}
                    onClick={() =>
                      setQuery({ ...query, page: query.page - 1 })
                    }
                  >
                    <ChevronLeft className="size-4" />
                  </Button>

                  <div className="flex items-center gap-1">
                    {getVisiblePages(
                      data.page,
                      Math.max(data.totalPages, 1),
                    ).map((visiblePage, index) =>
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
                          variant={
                            data.page === visiblePage ? "default" : "ghost"
                          }
                          size="sm"
                          aria-label={`Page ${visiblePage}`}
                          aria-current={
                            data.page === visiblePage ? "page" : undefined
                          }
                          className={`size-8 rounded-full text-xs font-semibold ${
                            data.page === visiblePage
                              ? "bg-brand text-brand-foreground hover:bg-brand-hover"
                              : ""
                          }`}
                          disabled={resultsLoading}
                          onClick={() =>
                            setQuery({ ...query, page: visiblePage })
                          }
                        >
                          {visiblePage}
                        </Button>
                      ),
                    )}
                  </div>

                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Next page"
                    className="size-8 rounded-full p-0"
                    disabled={
                      data.page >= data.totalPages ||
                      data.totalPages === 0 ||
                      resultsLoading
                    }
                    onClick={() =>
                      setQuery({ ...query, page: query.page + 1 })
                    }
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </nav>
              </div>
            </div>
          ) : null}
        </Card>
      </section>

      <p className="text-xs text-ink-muted">
        History contains recorded events only. Earlier business activity and
        missing historical account details are not reconstructed. CSV events
        describe generation for serving; they do not confirm a saved download.
      </p>

      <Sheet
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
            setDetail(null);
          }
        }}
      >
        <SheetContent
          showCloseButton={false}
          className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            viewButton.current?.focus();
          }}
        >
          <SheetHeader className="sticky top-0 z-10 bg-popover pr-14">
            <SheetClose asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="absolute top-3 right-3"
              >
                <X />
                <span className="sr-only">Close</span>
              </Button>
            </SheetClose>
            <SheetTitle>{event?.actionLabel ?? "Recorded event"}</SheetTitle>
            <SheetDescription>
              Event details · Manila time (UTC+8)
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-6 px-5 pb-8" aria-busy={detailLoading}>
            {detailLoading ? (
              <p role="status" className="text-ink-muted">
                Loading event…
              </p>
            ) : detailError ? (
              <div role="alert" className="space-y-3">
                <p>{detailError}</p>
                <Button
                  variant="outline"
                  className="border-line"
                  onClick={() => setDetailRevision((value) => value + 1)}
                >
                  Try again
                </Button>
              </div>
            ) : event ? (
              <>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      ["Date & Time", formatAuditTimestamp(event.createdAt)],
                      ["Performed by", event.actor.name],
                      ["Role", event.actor.roleLabel],
                      ["Target", event.target.name],
                      [
                        "Reference",
                        event.target.reference ??
                          event.target.id ??
                          "Not recorded",
                      ],
                      ["Result", event.outcomeLabel],
                      ["Source", event.source ?? "Not recorded"],
                      ...(["ACCOUNT", "AUTHENTICATION"].includes(event.target.type ?? "")
                        ? [
                            [
                              "Affected account",
                              event.affectedAccount ? auditIdentityLabel(event.affectedAccount) : "Not recorded",
                            ],
                          ]
                        : []),
                    ] as Array<[string, string]>
                  ).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs tracking-wide text-ink-muted">
                        {label}
                      </dt>
                      <dd className="mt-0.5 wrap-break-word text-sm text-ink-strong">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {event.isLegacy ? (
                  <p className="rounded-lg bg-surface-subtle p-3 text-sm text-ink-muted">
                    Legacy entry. Names, roles and results marked “Not
                    recorded” were absent from the original record.
                  </p>
                ) : null}

                {presentAuditDetails(event).map((section, index) => (
                  <section
                    key={`${section.title}-${index}`}
                    className="space-y-2"
                  >
                    <h3 className="text-sm font-semibold text-ink-strong">
                      {section.title}
                    </h3>
                    <dl className="space-y-2">
                      {section.rows.map((row) => (
                        <div
                          key={row.label}
                          className="grid gap-1 text-sm sm:grid-cols-[10rem_1fr]"
                        >
                          <dt className="text-ink-muted">{row.label}</dt>
                          <dd className="min-w-0 wrap-break-word">
                            {row.before !== undefined ? (
                              <span className="block text-ink-muted">
                                Before: {row.before}
                              </span>
                            ) : null}
                            <span>
                              {row.before !== undefined ? "After: " : ""}
                              {row.value}
                            </span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))}

                {detail?.links?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {detail.links.map((link) => (
                      <Button asChild variant="outline" key={link.href}>
                        <Link href={link.href}>{link.label}</Link>
                      </Button>
                    ))}
                  </div>
                ) : RECORD_LINK_TYPES.includes(event.target.type ?? "") ? (
                  <p className="text-xs text-ink-muted">
                    No surviving record link is available. These recorded
                    snapshots remain in history.
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
