import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenRefreshProvider, useScreenLoader, useScreenRefresh } from "./screen-refresh";

type RefreshContext = { register: (handler: () => void | Promise<unknown>) => () => void; refresh: () => void; refreshing: boolean };
// Match the project's stateful hook harnesses without a separate DOM runtime.
const hooks = vi.hoisted(() => ({
  state: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0,
  effects: [] as (() => void | (() => void))[], context: null as RefreshContext | null,
  routeRefresh: vi.fn(), error: vi.fn(), pending: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: hooks.routeRefresh }) }));
vi.mock("sonner", () => ({ toast: { error: hooks.error } }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.stateIndex++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (value: T) => { hooks.state[index] = value; }];
  },
  useRef<T>(initial: T) {
    const index = hooks.refIndex++;
    hooks.refs[index] ??= { current: initial };
    return hooks.refs[index];
  },
  useCallback<T>(callback: T) { return callback; },
  useContext() { return hooks.context; },
  useEffect(effect: () => void | (() => void)) { hooks.effects.push(effect); },
  useTransition() { return [hooks.pending, (action: () => void) => action()]; },
}));

function renderProvider() {
  hooks.stateIndex = 0; hooks.refIndex = 0;
  const tree = ScreenRefreshProvider({ children: null });
  hooks.context = tree.props.value as RefreshContext;
  return hooks.context;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  hooks.state = []; hooks.refs = []; hooks.effects = []; hooks.context = null;
  hooks.routeRefresh.mockReset(); hooks.error.mockReset(); hooks.pending = false;
});

describe("current screen refresh", () => {
  it("waits for all mounted loaders and prevents repeated requests", async () => {
    const first = deferred(); const second = deferred();
    const context = renderProvider();
    const loader = vi.fn(() => first.promise);
    context.register(loader); context.register(() => second.promise);
    context.refresh(); context.refresh();
    await settle();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(hooks.routeRefresh).toHaveBeenCalledTimes(1);
    expect(renderProvider().refreshing).toBe(true);
    first.resolve(); await settle();
    expect(renderProvider().refreshing).toBe(true);
    second.resolve(); await settle();
    expect(renderProvider().refreshing).toBe(false);
  });

  it("removes a previous screen's callback on unmount", async () => {
    const context = renderProvider(); const oldLoader = vi.fn(); const currentLoader = vi.fn();
    useScreenRefresh(oldLoader);
    const cleanup = hooks.effects.pop()!();
    if (cleanup) cleanup();
    context.register(currentLoader); context.refresh(); await settle();
    expect(oldLoader).not.toHaveBeenCalled();
    expect(currentLoader).toHaveBeenCalledTimes(1);
  });

  it("settles other loaders when one fails, reports errors, and allows retry", async () => {
    const context = renderProvider(); const successful = vi.fn();
    const remove = context.register(() => Promise.reject(new Error("Offline")));
    context.register(successful); context.refresh(); await settle();
    expect(successful).toHaveBeenCalledTimes(1);
    expect(hooks.error).toHaveBeenCalledTimes(1);
    expect(renderProvider().refreshing).toBe(false);
    remove(); renderProvider().refresh(); await settle();
    expect(successful).toHaveBeenCalledTimes(2);
  });

  it("keeps the button busy for the route transition and ignores cancelled requests", async () => {
    const context = renderProvider();
    context.register(() => Promise.reject(new DOMException("Cancelled", "AbortError")));
    context.refresh(); hooks.pending = true; await settle();
    expect(renderProvider().refreshing).toBe(true);
    expect(hooks.error).not.toHaveBeenCalled();
    renderProvider().refresh(); expect(hooks.routeRefresh).toHaveBeenCalledTimes(1);
    hooks.pending = false; expect(renderProvider().refreshing).toBe(false);
  });

  it("cancels initial loading on refresh and cancels the latest request on unmount", async () => {
    const context = renderProvider(); const signals: AbortSignal[] = [];
    const load = vi.fn(async (signal: AbortSignal) => { signals.push(signal); });
    useScreenLoader(load);
    const cleanups = hooks.effects.splice(0).map((effect) => effect());
    await settle(); context.refresh(); await settle();
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    cleanups.forEach((cleanup) => { if (cleanup) cleanup(); });
    expect(signals[1].aborted).toBe(true);
  });
});
