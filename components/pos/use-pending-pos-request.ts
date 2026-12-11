"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCurrentUser } from "@/components/app-shell";
import { pendingPosStorageKey, readPendingPosRequest, type PendingPosRequest } from "@/lib/pos/pending-request";

export function usePendingPosRequest(scope: string) {
  const user = useCurrentUser();
  const key = pendingPosStorageKey(user.id, scope);
  const requestRef = useRef<PendingPosRequest | null>(null);
  const [pending, setPending] = useState<PendingPosRequest | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);

  const read = useCallback(() => {
    try {
      const request = readPendingPosRequest(window.sessionStorage, key);
      requestRef.current = request;
      setPending(request);
      setStorageError(null);
      return request;
    } catch {
      setStorageError("Payment recovery storage is unavailable. Restore browser storage before continuing.");
      throw new Error("Payment recovery storage is unavailable. Restore browser storage before continuing.");
    }
  }, [key]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      try { read(); } catch { /* The basket shows the storage error. */ }
    });
    return () => { cancelled = true; };
  }, [read]);

  const save = (request: PendingPosRequest) => {
    const existing = readPendingPosRequest(window.sessionStorage, key);
    if (existing && (existing.idempotencyKey !== request.idempotencyKey || existing.body !== request.body)) {
      requestRef.current = existing;
      setPending(existing);
      throw new Error("An earlier payment needs recovery before another can be recorded.");
    }
    // Persist before POST; an unavailable/quota-full store must never cause an unprotected write.
    window.sessionStorage.setItem(key, JSON.stringify(request));
    requestRef.current = request;
    setPending(request);
  };
  const clear = (idempotencyKey: string) => {
    const saved = readPendingPosRequest(window.sessionStorage, key);
    // A delayed response from an unmounted basket must not clear a newer attempt.
    if (saved?.idempotencyKey === idempotencyKey) window.sessionStorage.removeItem(key);
    if (requestRef.current?.idempotencyKey === idempotencyKey) {
      requestRef.current = null;
      setPending(null);
    }
  };
  return { pending, storageError, read, save, clear, requestRef };
}
