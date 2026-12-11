import { describe, expect, it, vi } from "vitest";
import { PageAccessError, SessionPageCache } from "./session-page-cache";

type Page = { page: number; totalPages: number; items: string[] };
const account = { id: "owner-a", role: "OWNER" };
function response(page = 1, scope = account, totalPages = 3) {
  return Response.json({ page, totalPages, items: [`${scope.id}-${page}`] }, {
    headers: { "X-Account-Id": scope.id, "X-Account-Role": scope.role },
  });
}
const url = (page = 1, query = "q=roof&pageSize=20") => `/api/sales?${query}&page=${page}`;
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("screen-local pagination cache", () => {
  it.each(["/api/audit-logs", "/api/sales"])("calls browser fetch with the global receiver for %s, including prefetch and refresh", async (endpoint) => {
    const browserFetch = vi.fn<typeof fetch>(function (this: unknown, input) {
      if (this !== globalThis) {
        throw new TypeError("'fetch' called on an object that does not implement interface Window.");
      }
      const page = Number(new URL(String(input), "http://local").searchParams.get("page"));
      return Promise.resolve(response(page));
    });
    vi.stubGlobal("fetch", browserFetch);
    try {
      // Use the default transport so a permissive injected mock cannot hide a browser binding error.
      const cache = new SessionPageCache<Page>(account, "Failed");
      const firstUrl = `${endpoint}?page=1&pageSize=20`;
      const secondUrl = `${endpoint}?page=2&pageSize=20`;
      const first = await cache.load(firstUrl);
      cache.prefetchNext(firstUrl, first);
      await cache.load(secondUrl);
      await cache.load(firstUrl);
      expect(browserFetch).toHaveBeenCalledTimes(2);
      cache.clear();
      await cache.load(firstUrl);
      expect(browserFetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reuses visited pages, separates all filters/page sizes, and expires after 30 seconds", async () => {
    let now = 1_000;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response());
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher, () => now);
    await cache.load(url());
    await cache.load(url());
    expect(fetcher).toHaveBeenCalledTimes(1);
    await cache.load(url(1, "q=other&pageSize=20"));
    await cache.load(url(1, "q=roof&pageSize=50"));
    expect(fetcher).toHaveBeenCalledTimes(3);
    now += 30_000;
    expect(cache.peek(url())).toBeNull();
    await cache.load(url());
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ cache: "no-store", credentials: "same-origin" });
  });

  it("prefetches just the next page and shares its in-flight request with navigation", async () => {
    const pending = deferred();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise);
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    const first = await cache.load(url());
    cache.prefetchNext(url(), first);
    const navigation = cache.load(url(2));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toBe(url(2));
    pending.resolve(response(2));
    await navigation;
    expect(cache.peek(url(2))?.page).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    cache.prefetchNext(url(3), { page: 3, totalPages: 3, items: [] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("evicts least recently used pages and refresh removes every filter's pages", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response());
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher, Date.now, 30_000, 2);
    await cache.load(url(1));
    await cache.load(url(2));
    await cache.load(url(1));
    await cache.load(url(3));
    expect(cache.peek(url(2))).toBeNull();
    expect(cache.peek(url(1))).not.toBeNull();
    cache.clear();
    expect(cache.peek(url(1))).toBeNull();
    expect(cache.peek(url(3))).toBeNull();
    await cache.load(url(1));
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it.each([401, 403])("clears foreground data when background prefetch loses access (%s)", async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ error: "Denied" }, { status }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    const notify = vi.fn();
    cache.subscribe(notify);
    cache.prefetchNext(url(), await cache.load(url()));
    await vi.waitFor(() => expect(cache.error).toBe("Denied"));
    expect(cache.peek(url())).toBeNull();
    expect(notify).toHaveBeenCalledOnce();
    await expect(cache.load(url())).rejects.toBeInstanceOf(PageAccessError);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    { id: "other-account", role: "OWNER" },
    { id: account.id, role: "EMPLOYEE" },
  ])("rejects responses authorized for another account or role: %j", async (scope) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockResolvedValueOnce(response(2, scope));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    await expect(cache.load(url(2))).rejects.toBeInstanceOf(PageAccessError);
    expect(cache.peek(url())).toBeNull();
    const otherCache = new SessionPageCache<Page>(scope, "Failed", fetcher);
    expect(otherCache.peek(url())).toBeNull();
  });

  it("aborts old requests and prevents late responses restoring data after refresh, logout or unmount", async () => {
    const pending = deferred();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(response());
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    const old = cache.load(url());
    const oldResult = expect(old).rejects.toMatchObject({ name: "AbortError" });
    const valid = cache.guard();
    cache.clear();
    expect((fetcher.mock.calls[0][1]?.signal as AbortSignal).aborted).toBe(true);
    expect(valid()).toBe(false);
    await cache.load(url());
    pending.resolve(response(1, account, 99));
    await oldResult;
    expect(cache.peek(url())?.totalPages).toBe(3);
  });

  it("does not poison usable pages on an ordinary prefetch failure", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error("Offline"));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    cache.prefetchNext(url(), await cache.load(url()));
    await expect(cache.load(url(2))).rejects.toThrow("Offline");
    expect(cache.error).toBeNull();
    expect(cache.peek(url())).not.toBeNull();
  });

  it("clears list data for denied or mismatched detail/export responses", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    expect(cache.acceptResponse(response(1, { id: "other", role: "OWNER" }))).toBe(false);
    expect(cache.peek(url())).toBeNull();
    expect(cache.acceptResponse(new Response(null, { status: 403 }))).toBe(false);
  });

  it("preserves pages and detail guards while checking the same session on focus, without renewing page expiry", async () => {
    let now = 1_000;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user: { ...account, isActive: true } }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher, () => now);
    await cache.load(url());
    const notify = vi.fn();
    cache.subscribe(notify);
    const valid = cache.guard();
    now += 29_000;
    await cache.revalidateSession();
    expect(cache.peek(url())?.page).toBe(1);
    expect(valid()).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    await cache.load(url());
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1]).toEqual(["/api/auth/me", expect.objectContaining({ cache: "no-store", credentials: "same-origin" })]);
    now += 1_000;
    expect(cache.peek(url())).toBeNull();
  });

  it("deduplicates focus and visibility checks while pending and just after completion", async () => {
    let now = 1_000;
    const pending = deferred();
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(pending.promise)
      .mockImplementation(async () => Response.json({ user: { ...account, isActive: true } }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher, () => now);
    const first = cache.revalidateSession();
    const second = cache.revalidateSession();
    expect(second).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(1);
    pending.resolve(Response.json({ user: { ...account, isActive: true } }));
    await first;
    await cache.revalidateSession();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now += 500;
    await cache.revalidateSession();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])("clears cached records when the background session check denies access (%s)", async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ error: "Denied" }, { status }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    const valid = cache.guard();
    await cache.revalidateSession();
    expect(cache.peek(url())).toBeNull();
    expect(cache.error).toBe("Denied");
    expect(valid()).toBe(false);
  });

  it.each([
    { id: "other-account", role: "OWNER", isActive: true },
    { ...account, role: "EMPLOYEE", isActive: true },
    { ...account, isActive: false },
  ])("clears records when background verification finds a changed or disabled account: %j", async (user) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response())
      .mockResolvedValueOnce(Response.json({ user }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    await cache.revalidateSession();
    expect(cache.peek(url())).toBeNull();
    expect(cache.error).not.toBeNull();
  });

  it.each(["offline", "server-error"])("keeps already authorized records on temporary session-check failure (%s)", async (failure) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response());
    if (failure === "offline") fetcher.mockRejectedValueOnce(new Error("Offline"));
    else fetcher.mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503 }));
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    await cache.revalidateSession();
    expect(cache.peek(url())).not.toBeNull();
    expect(cache.error).toBeNull();
  });

  it("aborts session checks on refresh and ignores late denials from the old request", async () => {
    const pending = deferred();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response()).mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(response());
    const cache = new SessionPageCache<Page>(account, "Failed", fetcher);
    await cache.load(url());
    const check = cache.revalidateSession();
    cache.clear();
    expect((fetcher.mock.calls[1][1]?.signal as AbortSignal).aborted).toBe(true);
    await cache.load(url());
    pending.resolve(Response.json({ error: "Old denial" }, { status: 403 }));
    await check;
    expect(cache.peek(url())).not.toBeNull();
    expect(cache.error).toBeNull();
  });
});
