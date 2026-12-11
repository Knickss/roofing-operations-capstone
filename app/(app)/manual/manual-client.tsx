"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Copy, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  MANUAL_CATEGORIES, MANUAL_SCREENS, manualGuideHref, resolveManualGuide,
  searchManualGuides, type GuideId,
} from "@/lib/manual";

const linkClass = "rounded-sm text-info underline underline-offset-4 transition-colors hover:text-info-strong hover:decoration-2 focus-visible:text-info-strong focus-visible:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-info";

export function ManualClient({ guideId }: { guideId: GuideId }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [copyFeedback, setCopyFeedback] = useState<{ id: GuideId; message: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousGuide = useRef(guideId);
  const guide = resolveManualGuide(guideId);
  const groups = searchManualGuides(query);
  const resultCount = groups.reduce((count, group) => count + group.guides.length, 0);
  const selectedInResults = groups.some((group) => group.guides.some((item) => item.id === guide.id));

  useEffect(() => {
    if (previousGuide.current !== guideId) {
      headingRef.current?.focus();
      previousGuide.current = guideId;
    }
  }, [guideId]);

  async function copyGuideLink() {
    try {
      await navigator.clipboard.writeText(new URL(manualGuideHref(guide.id), window.location.origin).href);
      setCopyFeedback({ id: guide.id, message: "Guide link copied." });
    } catch {
      setCopyFeedback({ id: guide.id, message: "Could not copy the link. Open this guide and copy its topic URL from the address bar." });
    }
  }

  return (
    <div className="min-w-0 space-y-8 text-ink-strong">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-ink-strong">User manual</h1>
        <p className="mt-2 text-base text-muted-foreground">Step-by-step guides for inventory, sales, payments, and receipts.</p>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside aria-label="Guide navigation" className="flex min-w-0 flex-col rounded-lg bg-surface/70 shadow-sm ring-1 ring-line lg:sticky lg:top-24 lg:max-h-[min(40rem,calc(100dvh-12rem))]">
          <div className="shrink-0 space-y-2 border-b border-line-subtle p-4">
            <Label htmlFor="manual-search">Search guides</Label>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
              <Input id="manual-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try stock, deposit, or receipt" className="h-10 border-control bg-surface pl-9" aria-describedby="manual-result-count" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p id="manual-result-count" role="status" className="text-xs text-ink-muted">{resultCount} guide{resultCount === 1 ? "" : "s"}{query.trim() ? " found" : " available"}</p>
              {query ? <Button type="button" size="sm" variant="ghost" onClick={() => setQuery("")}>Clear search</Button> : null}
            </div>
          </div>

          {resultCount === 0 ? <div className="shrink-0 space-y-2 p-4 text-sm text-ink-muted">
            <p>No guides match your search. Your current guide stays open.</p>
            <Button type="button" variant="outline" onClick={() => setQuery("")}>Show all guides</Button>
          </div> : null}

          <div className="space-y-2 p-4 lg:hidden">
            <Label htmlFor="manual-guide">Guide</Label>
            <select id="manual-guide" value={guide.id} onChange={(event) => router.push(manualGuideHref(resolveManualGuide(event.target.value).id), { scroll: false })}
              className="h-11 w-full min-w-0 rounded-lg border border-control bg-surface px-3 text-sm text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {!selectedInResults ? <optgroup label="Current guide"><option value={guide.id}>{guide.title}</option></optgroup> : null}
              {groups.map((group) => <optgroup key={group.id} label={group.title}>
                {group.guides.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </optgroup>)}
            </select>
          </div>

          <nav aria-label="Manual topics" className="hidden min-h-0 space-y-5 overflow-y-auto px-2 py-3 lg:block">
            {groups.map((group) => <div key={group.id} className="space-y-1">
              <h2 className="px-2 py-1 text-xs font-semibold text-ink-muted">{group.title}</h2>
              <ul className="space-y-1">
                {group.guides.map((item) => <li key={item.id}>
                  <Link href={manualGuideHref(item.id)} scroll={false} aria-current={item.id === guide.id ? "page" : undefined}
                    className={cn("block rounded-md px-2 py-2 text-sm leading-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", item.id === guide.id ? "bg-brand-selected font-medium text-brand-emphasis" : "text-ink-body hover:bg-surface-hover hover:text-ink-strong")}>
                    {item.title}
                  </Link>
                </li>)}
              </ul>
            </div>)}
          </nav>
        </aside>

        <article aria-labelledby="manual-article-heading" className="min-w-0 space-y-8 pb-8 text-sm leading-7 text-ink-body lg:pt-4">
          <header className="space-y-3">
            <p className="text-xs font-medium text-ink-muted">{MANUAL_CATEGORIES.find((category) => category.id === guide.category)?.title}</p>
            <h2 id="manual-article-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-24 rounded-sm text-2xl font-semibold tracking-tight text-ink-strong focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring">{guide.title}</h2>
            <p className="text-ink-muted">{guide.summary}</p>
            <div className="flex flex-wrap gap-2">
              {guide.screens.map((screen) => <Button key={screen} asChild variant="outline" className="h-auto min-h-9 whitespace-normal py-1.5 text-left">
                <Link href={MANUAL_SCREENS[screen].href}>{MANUAL_SCREENS[screen].label}<ArrowUpRight aria-hidden className="size-4" /></Link>
              </Button>)}
              <Button type="button" variant="ghost" className="min-h-9" onClick={() => void copyGuideLink()}><Copy aria-hidden className="size-4" />Copy guide link</Button>
            </div>
            <p role="status" aria-live="polite" className="text-xs leading-5 text-ink-muted">{copyFeedback?.id === guide.id ? copyFeedback.message : ""}</p>
          </header>

          <section aria-labelledby="manual-prerequisites" className="space-y-2">
            <h3 id="manual-prerequisites" className="text-base font-semibold text-ink-strong">Before you start</h3>
            <ul className="list-disc space-y-1 pl-5">{guide.prerequisites.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>

          <aside aria-labelledby="manual-warnings" className="space-y-2 rounded-lg bg-warning-soft px-4 py-3 text-warning-strong dark:bg-[#29261c] dark:text-[#e8d18a]">
            <h3 id="manual-warnings" className="text-base font-semibold">Keep in mind</h3>
            <ul className="list-disc space-y-2 pl-5">{guide.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </aside>

          <section aria-labelledby="manual-steps" className="space-y-3">
            <h3 id="manual-steps" className="text-base font-semibold text-ink-strong">Steps</h3>
            <ol className="list-decimal space-y-4 pl-5 marker:font-semibold marker:text-ink-strong">{guide.steps.map((step) => <li key={step} className="pl-1">{step}</li>)}</ol>
          </section>

          {guide.example ? <section aria-labelledby="manual-example" className="space-y-2 bg-surface-subtle px-4 py-3">
            <h3 id="manual-example" className="text-base font-semibold text-ink-strong">Example</h3>
            <p>{guide.example}</p>
          </section> : null}

          <section aria-labelledby="manual-result" className="space-y-2">
            <h3 id="manual-result" className="text-base font-semibold text-ink-strong">Expected result</h3>
            <p>{guide.result}</p>
          </section>

          <section aria-labelledby="manual-problems" className="space-y-3">
            <h3 id="manual-problems" className="text-base font-semibold text-ink-strong">Common problems</h3>
            <dl className="space-y-4">{guide.problems.map((item) => <div key={item.problem}>
              <dt className="font-medium text-ink-strong">{item.problem}</dt><dd className="mt-1 text-ink-muted">{item.solution}</dd>
            </div>)}</dl>
          </section>

          <footer className="space-y-3 border-t border-line-subtle pt-5">
            <h3 className="text-base font-semibold text-ink-strong">Related guides</h3>
            <ul className="space-y-2">{guide.related.map((id) => <li key={id}><Link href={manualGuideHref(id)} scroll={false} className={linkClass}>{resolveManualGuide(id).title}</Link></li>)}</ul>
          </footer>
        </article>
      </div>
    </div>
  );
}
