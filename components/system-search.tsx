"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, FileText, History, LoaderCircle, Package, Search, SquarePen, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import {
  SEARCH_GROUP_LABELS, SEARCH_MAX_LENGTH, SEARCH_MIN_LENGTH,
  rankSearchResults, searchPages, type SearchGroup, type SearchResponse, type SearchResult,
} from "@/lib/search";
import type { AppRole } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const GROUP_ICONS = { pages: ArrowUpRight, materials: Package, quotations: FileText, drafts: SquarePen, sales: History, users: Users };

export function SystemSearch({ role }: { role: AppRole }) {
  const router = useRouter();
  const id = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [session, setSession] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string; data: SearchResponse; error: string | null;
  } | null>(null);
  const needle = query.trim();
  const requestKey = `${role}:${session}:${retry}:${needle}`;
  const records = needle.length >= SEARCH_MIN_LENGTH && loaded?.key === requestKey ? loaded.data.results : [];
  const unavailable = loaded?.key === requestKey ? loaded.data.unavailableGroups : [];
  const error = loaded?.key === requestKey ? loaded.error : null;
  const loading = open && needle.length >= SEARCH_MIN_LENGTH && loaded?.key !== requestKey;
  const ranked = rankSearchResults([...searchPages(needle, role), ...records]);
  // Keep each group together, ordering groups by their best match. The keyboard
  // follows this same visible order, even when a record outranks a page shortcut.
  const groups = [...new Set(ranked.map((result) => result.group))];
  const results = groups.flatMap((group) => ranked.filter((result) => result.group === group));
  const selected = results.find((result) => result.id === selectedId) ?? results[0];
  const listId = `${id}-${mobileOpen ? "mobile" : "desktop"}-results`;
  const optionId = (result: SearchResult) => `${listId}-${result.id}`;
  const selectedOptionId = selected ? optionId(selected) : undefined;

  function closeSearch() {
    setOpen(false);
    setMobileOpen(false);
    setQuery("");
    setSelectedId(null);
  }

  function openSearch(mobile: boolean) {
    if (!open) setSession((value) => value + 1);
    setOpen(true);
    setMobileOpen(mobile);
  }

  useEffect(() => {
    function handleShortcut(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || (!event.ctrlKey && !event.metaKey) || event.altKey) return;
      // Leave an already-open modal's focus trap and unfinished form intact.
      if (document.querySelector('[role="dialog"][data-state="open"]') && !mobileInputRef.current) return;
      event.preventDefault();
      setSession((value) => value + 1);
      setOpen(true);
      const mobile = window.matchMedia("(max-width: 639px)").matches;
      setMobileOpen(mobile);
      if (!mobile) desktopInputRef.current?.focus();
    }
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (!open || mobileOpen) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !wrapperRef.current?.contains(event.target)) {
        setOpen(false);
        setQuery("");
        setSelectedId(null);
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open, mobileOpen]);

  useEffect(() => {
    if (!open || needle.length < SEARCH_MIN_LENGTH) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(needle)}`, { signal: controller.signal, cache: "no-store" });
        const result = await readJsonObjectResponse<SearchResponse>(response, "Unable to search records. Please try again.");
        if (controller.signal.aborted) return;
        setLoaded({ key: requestKey, data: result.ok ? result.data : { results: [], unavailableGroups: [] }, error: result.ok ? null : result.error });
      } catch {
        if (!controller.signal.aborted) {
          setLoaded({ key: requestKey, data: { results: [], unavailableGroups: [] }, error: "Unable to connect. Please try again." });
        }
      }
    }, 250);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [open, needle, requestKey]);

  useEffect(() => {
    if (!open || !selectedOptionId) return;
    const option = document.getElementById(selectedOptionId);
    // Scroll only the result panel; scrolling the document would move the page
    // underneath the toolbar while someone is choosing a destination.
    const panel = resultsRef.current;
    if (option && panel) {
      const itemRect = option.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      if (itemRect.top < panelRect.top) panel.scrollTop -= panelRect.top - itemRect.top;
      else if (itemRect.bottom > panelRect.bottom) panel.scrollTop += itemRect.bottom - panelRect.bottom;
    }
  }, [open, selectedOptionId]);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openSearch(false);
        setSelectedId((event.key === "ArrowDown" ? results[0] : results.at(-1))?.id ?? null);
        return;
      }
      const index = results.findIndex((result) => result.id === selected?.id);
      const next = (index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      setSelectedId(results[next]?.id ?? null);
    } else if (event.key === "Enter" && open && selected) {
      event.preventDefault();
      router.push(selected.href);
      closeSearch();
    }
  }

  const searchInput = (mobile: boolean) => (
    <div className="relative flex min-w-0 items-center">
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-4 text-ink-muted" />
      <Input
        ref={mobile ? mobileInputRef : desktopInputRef}
        role="combobox"
        aria-label="Search the system"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={open && mobile === mobileOpen}
        aria-controls={open && mobile === mobileOpen ? listId : undefined}
        aria-activedescendant={open && mobile === mobileOpen ? selectedOptionId : undefined}
        value={query}
        maxLength={SEARCH_MAX_LENGTH}
        placeholder="Search the system…"
        autoComplete="off"
        spellCheck={false}
        onFocus={() => openSearch(mobile)}
        onChange={(event) => { setQuery(event.target.value); setSelectedId(null); openSearch(mobile); }}
        onKeyDown={handleKeyDown}
        className={cn("rounded-xl border-transparent pl-10 text-ink-strong placeholder:text-ink-muted", mobile ? "h-10 bg-surface-subtle pr-9 dark:bg-surface-subtle" : "h-12 bg-surface pr-20 shadow-sm ring-1 ring-line dark:bg-surface")}
      />
      {query ? (
        <button type="button" aria-label="Clear search" className="absolute right-2 rounded-md p-1 text-ink-muted hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-ring"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { setQuery(""); setSelectedId(null); (mobile ? mobileInputRef : desktopInputRef).current?.focus(); }}>
          <X className="size-4" />
        </button>
      ) : !mobile ? <kbd aria-hidden="true" className="pointer-events-none absolute right-3 hidden text-xs text-ink-muted lg:block">Ctrl / ⌘ K</kbd> : null}
    </div>
  );

  const searchResults = (
    <>
      <div ref={resultsRef} className="max-h-[min(28rem,55dvh)] overflow-y-auto overscroll-contain p-2" id={listId} role="listbox" aria-label="Search results" aria-busy={loading}>
        {groups.map((group) => (
          <div key={group} role="group" aria-labelledby={`${listId}-${group}-label`} className="mb-2 last:mb-0">
            <p id={`${listId}-${group}-label`} className="px-3 pb-1 pt-2 text-xs font-medium text-ink-muted">{SEARCH_GROUP_LABELS[group]}</p>
            {results.filter((result) => result.group === group).map((result) => {
              const Icon = GROUP_ICONS[result.group];
              const active = selected?.id === result.id;
              return (
                <Link key={result.id} id={optionId(result)} href={result.href} prefetch={false} role="option" aria-selected={active} tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerMove={() => setSelectedId(result.id)}
                  onClick={closeSearch}
                  className={cn("flex items-center gap-3 rounded-lg px-3 py-2.5 text-ink-strong transition-colors", active ? "bg-surface-hover" : "hover:bg-surface-hover")}>
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{result.title}</span>
                    <span className="block truncate text-xs text-ink-muted">{result.description}</span>
                  </span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
                </Link>
              );
            })}
          </div>
        ))}
        {!results.length && !loading && !error && !unavailable.length ? <p className="px-3 py-8 text-center text-sm text-ink-muted">No matches. Try a page, material, customer, or record number.</p> : null}
      </div>
      <div role="status" aria-live="polite" className="flex min-h-10 items-center gap-2 border-t border-line-subtle px-4 py-2 text-xs text-ink-muted">
        {loading ? <><LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />Searching records…</> : error || unavailable.length ? (
          <><span className="flex-1">{error || `${unavailable.map((group: SearchGroup) => SEARCH_GROUP_LABELS[group]).join(", ")} temporarily unavailable.`}</span>
            <button type="button" className="shrink-0 rounded px-1 font-medium text-brand-text hover:underline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => setRetry((value) => value + 1)}>Retry</button></>
        ) : needle.length < SEARCH_MIN_LENGTH ? "Type at least 2 characters to find records." : `${results.length} quick ${results.length === 1 ? "match" : "matches"}. Open a page for more results.`}
        <span aria-hidden="true" className="ml-auto hidden shrink-0 sm:inline">↑ ↓ select · Enter open · Esc close</span>
      </div>
    </>
  );

  return (
    <div ref={wrapperRef} className="relative min-w-0 flex-1 sm:max-w-sm lg:max-w-md" onKeyDown={(event) => {
      if (event.key === "Escape" && open && !mobileOpen) {
        event.preventDefault();
        event.stopPropagation();
        desktopInputRef.current?.focus();
        closeSearch();
      }
    }}>
      <div className="hidden sm:block">{searchInput(false)}</div>
      <Button type="button" variant="ghost" size="icon" className="size-12 rounded-xl bg-surface text-ink-body shadow-sm ring-1 ring-line max-sm:size-11 sm:hidden" aria-label="Search the system" aria-haspopup="dialog" onClick={() => openSearch(true)}><Search /></Button>
      {open && !mobileOpen ? <div className="absolute left-0 top-[calc(100%+0.75rem)] z-50 hidden w-[min(36rem,calc(100vw-var(--sidebar-width)-4rem))] min-w-full rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-line sm:block max-md:w-[min(36rem,calc(100vw-3rem))]">{searchResults}</div> : null}
      <Dialog open={mobileOpen} onOpenChange={(nextOpen) => { if (!nextOpen) closeSearch(); }}>
        <DialogContent className="top-4 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}
          onOpenAutoFocus={(event) => { event.preventDefault(); mobileInputRef.current?.focus(); }}
          onCloseAutoFocus={(event) => { event.preventDefault(); wrapperRef.current?.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')?.focus(); }}>
          <DialogTitle className="sr-only">Search the system</DialogTitle>
          <DialogDescription className="sr-only">Find pages, inventory, quotations, drafts, sales, and permitted user accounts.</DialogDescription>
          <div className="flex items-center gap-2 p-3"><div className="min-w-0 flex-1">{searchInput(true)}</div><Button variant="ghost" size="icon-sm" aria-label="Close search" onClick={closeSearch}><X /></Button></div>
          {searchResults}
        </DialogContent>
      </Dialog>
    </div>
  );
}
