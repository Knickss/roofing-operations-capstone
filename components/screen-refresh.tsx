"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type RefreshHandler = () => void | Promise<unknown>;
type RefreshContextValue = {
  register: (handler: RefreshHandler) => () => void;
  refresh: () => void;
  refreshing: boolean;
};
const ScreenRefreshContext = createContext<RefreshContextValue | null>(null);

export function ScreenRefreshProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const handlers = useRef(new Set<RefreshHandler>());
  const inFlight = useRef(false);
  const [loading, setLoading] = useState(false);
  const [pending, startTransition] = useTransition();
  const register = useCallback((handler: RefreshHandler) => {
    handlers.current.add(handler);
    return () => { handlers.current.delete(handler); };
  }, []);

  function refresh() {
    if (inFlight.current || pending) return;
    inFlight.current = true;
    setLoading(true);
    startTransition(() => router.refresh());
    // Only mounted loaders participate. Settling every loader keeps the button
    // busy until client data has finished as well as the server route refresh.
    void Promise.allSettled([...handlers.current].map((handler) => Promise.resolve().then(handler)))
      .then((results) => {
        if (results.some((result) => result.status === "rejected" &&
            !(result.reason instanceof Error && result.reason.name === "AbortError"))) {
          toast.error("Some page data could not be refreshed. Check the page and try again.");
        }
      }).finally(() => { inFlight.current = false; setLoading(false); });
  }

  return <ScreenRefreshContext.Provider value={{ register, refresh, refreshing: loading || pending }}>
    {children}
  </ScreenRefreshContext.Provider>;
}

/** Register read-only data loading without remounting the screen or its forms. */
export function useScreenRefresh(handler: RefreshHandler) {
  const register = useContext(ScreenRefreshContext)?.register;
  useEffect(() => register?.(handler), [register, handler]);
}

/** Initial load and manual refresh share cancellation and the same data loader. */
export function useScreenLoader(loader: (signal: AbortSignal) => Promise<void>) {
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    await loader(controller.signal);
  }, [loader]);
  useScreenRefresh(refresh);
  useEffect(() => {
    void refresh();
    return () => { request.current?.abort(); };
  }, [refresh]);
  return refresh;
}

export function ScreenRefreshButton() {
  const context = useContext(ScreenRefreshContext);
  if (!context) return null;
  const label = context.refreshing ? "Refreshing page data…" : "Refresh page data";
  return <>
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={label} disabled={context.refreshing}
          onClick={context.refresh} className="size-12 shrink-0 rounded-xl bg-surface text-ink-body shadow-sm ring-1 ring-line hover:bg-surface-hover max-sm:size-11">
          <RefreshCw aria-hidden="true" className={context.refreshing ? "size-4 motion-safe:animate-spin" : "size-4"} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
    <span role="status" aria-live="polite" className="sr-only">{context.refreshing ? "Refreshing page data." : ""}</span>
  </>;
}
