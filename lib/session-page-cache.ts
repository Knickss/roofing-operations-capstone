import { readJsonObjectResponse } from "./fetch-json";

export const SESSION_ENDED_EVENT = "roofing:session-ended";
export const SESSION_CHANNEL = "roofing-session";
type AccountScope = { id: string; role: string };
type Page = { page: number; totalPages: number };

export class PageAccessError extends Error {}

/** Screen-local memory only. Never share this instance across accounts or persist it. */
export class SessionPageCache<T extends Page> {
  private entries = new Map<string, { data: T; expires: number }>();
  private requests = new Map<string, { controller: AbortController; promise: Promise<T> }>();
  private listeners = new Set<() => void>();
  private generation = 0;
  private sessionRequest: { controller: AbortController; promise: Promise<void> } | null = null;
  private lastSessionCheck = -Infinity;
  error: string | null = null;

  constructor(
    private account: AccountScope,
    private fallback: string,
    private fetcher: typeof fetch = fetch,
    private now: () => number = Date.now,
    private ttl = 30_000,
    private limit = 20,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.generation;
  guard = () => {
    const generation = this.generation;
    return () => generation === this.generation && !this.error;
  };

  clear(error: string | null = null) {
    this.generation++;
    this.error = error;
    this.sessionRequest?.controller.abort();
    this.sessionRequest = null;
    for (const request of this.requests.values()) request.controller.abort();
    this.requests.clear();
    this.entries.clear();
    for (const listener of this.listeners) listener();
  }

  rejectAccess(status: number, message = "Your session or access changed. Reload this page.") {
    if (status !== 401 && status !== 403) return false;
    this.clear(message);
    return true;
  }

  peek(url: string): T | null {
    const entry = this.entries.get(url);
    return !this.error && entry && entry.expires > this.now() ? entry.data : null;
  }

  acceptResponse(response: Response) {
    if (this.rejectAccess(response.status)) return false;
    if (response.ok && (response.headers.get("X-Account-Id") !== this.account.id ||
        response.headers.get("X-Account-Role") !== this.account.role)) {
      this.rejectAccess(403);
      return false;
    }
    return true;
  }

  /** Check access on focus without discarding already loaded pages or extending their TTL. */
  revalidateSession(): Promise<void> {
    if (this.error) return Promise.resolve();
    if (this.sessionRequest) return this.sessionRequest.promise;
    // Returning to a tab can emit both visibilitychange and focus.
    if (this.now() - this.lastSessionCheck < 500) return Promise.resolve();
    this.lastSessionCheck = this.now();
    const controller = new AbortController();
    const valid = this.guard();
    const promise = (async () => {
      try {
        const response = await this.fetcher.call(globalThis, "/api/auth/me", {
          cache: "no-store", credentials: "same-origin", signal: controller.signal,
        });
        const result = await readJsonObjectResponse<{ user: AccountScope & { isActive: boolean } }>(
          response, "Could not verify your session.",
        );
        if (!valid()) return;
        if (!result.ok) {
          this.rejectAccess(result.status, result.error);
          return;
        }
        const user = result.data.user;
        if (user?.id !== this.account.id || user?.role !== this.account.role || user?.isActive !== true) {
          this.rejectAccess(403);
        }
      } catch {
        // Temporary connectivity failures do not erase previously authorized records.
      }
    })().finally(() => {
      if (this.sessionRequest?.controller === controller) this.sessionRequest = null;
    });
    this.sessionRequest = { controller, promise };
    return promise;
  }

  load(url: string): Promise<T> {
    if (this.error) return Promise.reject(new PageAccessError(this.error));
    const cached = this.peek(url);
    if (cached) {
      const entry = this.entries.get(url)!;
      this.entries.delete(url);
      this.entries.set(url, entry);
      return Promise.resolve(cached);
    }
    const pending = this.requests.get(url);
    if (pending) return pending.promise;
    const controller = new AbortController();
    const valid = this.guard();
    const promise = (async () => {
      // Native browser fetch requires Window/WorkerGlobalScope, not this cache, as its receiver.
      const response = await this.fetcher.call(globalThis, url, {
        cache: "no-store", credentials: "same-origin", signal: controller.signal,
      });
      const result = await readJsonObjectResponse<T>(response, this.fallback);
      if (!valid()) throw new DOMException("Stale request", "AbortError");
      if (!result.ok) {
        if (this.rejectAccess(result.status, result.error)) throw new PageAccessError(result.error);
        throw new Error(result.error);
      }
      // These headers come from server authorization, never from user-editable metadata.
      if (!this.acceptResponse(response)) {
        throw new PageAccessError(this.error!);
      }
      if (!Number.isInteger(result.data.page) || !Number.isInteger(result.data.totalPages) ||
          result.data.page < 1 || result.data.totalPages < 1) throw new Error(this.fallback);
      for (const [key, entry] of this.entries) {
        if (entry.expires <= this.now()) this.entries.delete(key);
      }
      this.entries.set(url, { data: result.data, expires: this.now() + this.ttl });
      while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
      return result.data;
    })().finally(() => {
      if (this.requests.get(url)?.controller === controller) this.requests.delete(url);
    });
    this.requests.set(url, { controller, promise });
    return promise;
  }

  prefetchNext(url: string, data: T) {
    if (data.page >= data.totalPages) return;
    const next = new URL(url, "http://screen.local");
    next.searchParams.set("page", String(data.page + 1));
    // Access failures still clear the entire cache; ordinary background failures stay quiet.
    void this.load(`${next.pathname}${next.search}`).catch(() => {});
  }
}

export function sessionChannel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(SESSION_CHANNEL) : null;
  } catch {
    // Browsers may block cross-tab channels; focus still revalidates authorization.
    return null;
  }
}

export function notifySessionEnded() {
  window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
  const channel = sessionChannel();
  if (channel) {
    channel.postMessage("signed-out");
    channel.close();
  }
}
