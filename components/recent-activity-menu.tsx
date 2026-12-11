"use client";

import { useScreenLoader } from "@/components/screen-refresh";
import Link from "next/link";
import { useCallback, useId, useState } from "react";
import { ArrowUpRight, FileText, LoaderCircle, Logs, Package, RefreshCw, ShieldCheck, ShoppingCart, SquarePen, X } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isAdministratorRole } from "@/lib/auth/policy";
import type { AppRole } from "@/lib/navigation";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { formatDateTime } from "@/lib/formatters";
import { formatActivityTime, RECENT_ACTIVITY_LIMIT, type RecentActivityCategory, type RecentActivityItem, type RecentActivityResponse } from "@/lib/recent-activity/types";

const ACTIVITY_ICONS = { sale: ShoppingCart, quotation: FileText, draft: SquarePen, inventory: Package, account: ShieldCheck };

export function RecentActivityList({ items, now, onNavigate }: {
  items: RecentActivityItem[]; now: number; onNavigate: () => void;
}) {
  return (
    <ul aria-label="Recent events" className="divide-y divide-line-subtle">
      {items.map((item) => {
        const Icon = ACTIVITY_ICONS[item.kind];
        const description = [item.reference, item.targetName].filter(Boolean).join(" · ");
        const content = <>
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body">
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-ink-strong">{item.title}</span>
            {description ? <span className="mt-0.5 block truncate text-xs text-ink-body" title={description}>{description}</span> : null}
            <span className="mt-1 flex min-w-0 items-center gap-2 text-xs text-ink-muted">
              <span className="truncate">{item.actorName}</span>
              <span aria-hidden="true">·</span>
              <time dateTime={item.createdAt} title={`${formatDateTime(item.createdAt)} (Manila)`} className="shrink-0">
                {formatActivityTime(item.createdAt, now)}
              </time>
            </span>
          </span>
          {item.href ? <ArrowUpRight aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-ink-muted" /> : null}
        </>;
        return <li key={item.id}>
          {item.href ? (
            <Link href={item.href} prefetch={false} onClick={onNavigate}
              className="flex gap-3 px-4 py-3 transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              {content}
            </Link>
          ) : <div className="flex gap-3 px-4 py-3">{content}</div>}
        </li>;
      })}
    </ul>
  );
}

export function RecentActivityMenu({ role }: { role: AppRole }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<RecentActivityCategory>("BUSINESS");
  const [session, setSession] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string; items: RecentActivityItem[]; error: string | null; now: number;
  } | null>(null);
  const administrator = isAdministratorRole(role);
  const activeCategory = administrator ? category : "BUSINESS";
  const requestKey = `${role}:${activeCategory}:${session}:${refresh}`;
  const current = loaded?.key === requestKey ? loaded : null;
  const loading = open && !current;

  const loadActivity = useCallback(async (signal: AbortSignal) => {
    if (!open) return;
    try {
      const response = await fetch(`/api/recent-activity?category=${activeCategory}`, { cache: "no-store", signal });
      const result = await readJsonObjectResponse<RecentActivityResponse>(response, "Could not load recent activity. Please try again.");
      if (signal.aborted) return;
      const valid = result.ok && result.data.category === activeCategory && Array.isArray(result.data.items);
      setLoaded({ key: requestKey, items: valid ? result.data.items : [],
        error: !result.ok ? result.error : !valid ? "Could not load recent activity. Please try again." : null, now: Date.now() });
    } catch {
      if (!signal.aborted) setLoaded({ key: requestKey, items: [], error: "Unable to connect. Please try again.", now: Date.now() });
    }
  }, [open, activeCategory, requestKey]);
  useScreenLoader(loadActivity);

  const close = () => setOpen(false);
  const panel = <div className="min-h-32 overflow-y-auto overscroll-contain" style={{ maxHeight: "min(24rem, 50dvh)" }} aria-busy={loading}>
    {loading ? (
      <p role="status" className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-ink-muted">
        <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> Loading recent activity…
      </p>
    ) : current?.error ? (
      <div className="space-y-3 px-4 py-8 text-center">
        <p role="alert" className="text-sm text-ink-body">{current.error}</p>
        <Button type="button" variant="outline" onClick={() => setRefresh((value) => value + 1)}>Try again</Button>
      </div>
    ) : current?.items.length ? (
      <RecentActivityList items={current.items} now={current.now} onNavigate={close} />
    ) : (
      <p role="status" className="px-4 py-10 text-center text-sm text-ink-muted">
        {activeCategory === "SECURITY" ? "No recent account activity yet." : "No recent business activity yet."}
      </p>
    )}
  </div>;

  return <Popover.Root open={open} onOpenChange={(next) => {
    if (next) setSession((value) => value + 1);
    setOpen(next);
  }}>
    <Popover.Trigger asChild>
      <Button type="button" variant="brand" aria-label="Recent activity"
        className="h-12 rounded-xl px-4 shadow-sm max-xl:size-12 max-xl:px-0 max-sm:size-11">
        <Logs aria-hidden="true" />
        <span className="hidden xl:inline">Recent activity</span>
      </Button>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={12} collisionPadding={16}
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
        className="z-50 w-[min(25rem,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border border-line bg-popover text-popover-foreground shadow-xl outline-none">
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4">
          <div>
            <h2 id={`${id}-title`} className="text-sm font-semibold text-ink-strong">Recent activity</h2>
            <p id={`${id}-description`} className="mt-1 text-xs text-ink-muted">
              {administrator ? `Latest ${RECENT_ACTIVITY_LIMIT} workspace events` : "Shared quotations and sales"}
            </p>
          </div>
          <div className="flex gap-1">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh recent activity" title="Refresh" disabled={loading}
              onClick={() => setRefresh((value) => value + 1)}><RefreshCw aria-hidden="true" className="size-4" /></Button>
            <Popover.Close asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Close recent activity"><X aria-hidden="true" className="size-4" /></Button>
            </Popover.Close>
          </div>
        </div>
        {administrator ? (
          <Tabs value={activeCategory} onValueChange={(value) => {
            if (value === "BUSINESS" || value === "SECURITY") setCategory(value);
          }} className="gap-0">
            <TabsList aria-label="Activity category" className="mx-4 mb-2 w-[calc(100%-2rem)] dark:bg-background">
              <TabsTrigger value="BUSINESS">Business</TabsTrigger>
              <TabsTrigger value="SECURITY">Security</TabsTrigger>
            </TabsList>
            <TabsContent value={activeCategory}>{panel}</TabsContent>
          </Tabs>
        ) : panel}
        <div className="flex items-center justify-between gap-3 border-t border-line-subtle px-4 py-3 text-xs font-medium text-ink-body">
          {administrator ? (
            <Link href="/admin/audit-logs" onClick={close} className="flex items-center gap-1 rounded-sm hover:text-brand-text focus-visible:outline-2 focus-visible:outline-ring">
              View audit log <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link>
          ) : <>
            <Link href="/quotations" onClick={close} className="rounded-sm hover:text-brand-text focus-visible:outline-2 focus-visible:outline-ring">Quotations</Link>
            <Link href="/pos/history" onClick={close} className="rounded-sm hover:text-brand-text focus-visible:outline-2 focus-visible:outline-ring">Transactions</Link>
          </>}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
