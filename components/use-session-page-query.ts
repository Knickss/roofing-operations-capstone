"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import { sessionChannel, SESSION_ENDED_EVENT, SessionPageCache } from "@/lib/session-page-cache";
import { useScreenRefresh } from "@/components/screen-refresh";

export function useSessionPageQuery<T extends { page: number; totalPages: number }>(
  url: string,
  account: { id: string; role: string },
  fallback: string,
  onSecurityReset: () => void,
  onLoaded?: (data: T) => void,
) {
  const { id, role } = account;
  const cache = useMemo(() => new SessionPageCache<T>({ id, role }, fallback), [id, role, fallback]);
  const generation = useSyncExternalStore(cache.subscribe, cache.snapshot, cache.snapshot);
  const [result, setResult] = useState<{ cache: typeof cache; url: string; generation: number; data?: T; error?: string }>();
  const resetSensitive = useEffectEvent(onSecurityReset);
  const loaded = useEffectEvent((data: T) => onLoaded?.(data));
  const refresh = useCallback(() => cache.clear(), [cache]);
  useScreenRefresh(async () => {
    cache.clear();
    await cache.load(url);
  });

  useEffect(() => {
    const unsubscribe = cache.subscribe(() => { if (cache.error) resetSensitive(); });
    const revalidate = () => {
      if (document.visibilityState !== "visible" || cache.error) return;
      void cache.revalidateSession();
    };
    const endSession = () => cache.rejectAccess(401, "You have signed out. Sign in again to view these records.");
    const hide = () => { resetSensitive(); cache.clear(); };
    const show = (event: PageTransitionEvent) => { if (event.persisted) revalidate(); };
    const channel = sessionChannel();
    if (channel) channel.onmessage = (event: MessageEvent<unknown>) => { if (event.data === "signed-out") endSession(); };
    window.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    window.addEventListener(SESSION_ENDED_EVENT, endSession);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
      window.removeEventListener(SESSION_ENDED_EVENT, endSession);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      channel?.close();
      cache.clear();
    };
  }, [cache]);

  useEffect(() => {
    if (cache.error) return;
    let active = true;
    const valid = cache.guard();
    void cache.load(url).then((data) => {
      if (!active || !valid()) return;
      setResult({ cache, url, generation, data });
      loaded(data);
      cache.prefetchNext(url, data);
    }).catch((error: unknown) => {
      if (!active || !valid()) return;
      setResult({ cache, url, generation, error: error instanceof Error ? error.message : fallback });
    });
    return () => { active = false; };
  }, [cache, url, generation, fallback]);

  const current = result?.cache === cache && result.url === url && result.generation === generation ? result : undefined;
  const data = cache.peek(url) ?? current?.data ?? null;
  const error = cache.error ?? current?.error ?? null;
  return { data, error, loading: !data && !error, refresh, cache };
}
