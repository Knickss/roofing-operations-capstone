import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Tabs, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { KpiCard } from "@/components/analytics/kpi-card";
import type { AnalyticsResponse } from "@/lib/analytics-types";
import type { OutstandingSale } from "@/lib/sales/types";
import AnalyticsPage from "./analytics-client";
import DashboardPage from "../dashboard-client";

const hooks = vi.hoisted(() => ({
  state: [] as unknown[], index: 0, loaderIndex: 0,
  loaders: [] as ((signal: AbortSignal) => Promise<void>)[],
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState<T>(initial: T | (() => T)) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [hooks.state[index] as T, (next: T | ((value: T) => T)) => {
      hooks.state[index] = typeof next === "function" ? (next as (value: T) => T)(hooks.state[index] as T) : next;
    }];
  },
  useMemo: <T,>(factory: () => T) => factory(),
  useCallback: <T,>(callback: T) => callback,
}));
vi.mock("@/components/screen-refresh", () => ({
  useScreenLoader(loader: (signal: AbortSignal) => Promise<void>) {
    hooks.loaders[hooks.loaderIndex++] = loader;
    return () => loader(new AbortController().signal);
  },
}));
vi.mock("@/components/app-shell", () => ({
  useCurrentUser: () => ({ id: "fixture", role: "OWNER", displayName: "Owner" }),
}));

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const result = find(child, predicate); if (result) return result; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
function render() { hooks.index = 0; hooks.loaderIndex = 0; return AnalyticsPage(); }
function response(from = "2026-10-01", to = "2026-10-15", revenue = 45000): AnalyticsResponse {
  const range = { from, to, start: `${from}T00:00:00Z`, end: `${to}T23:59:59Z` };
  const metrics = { revenue, collected: 10000, transactionCount: 5, averageOrderValue: 9000 };
  return { range, previousRange: { ...range, from: "2026-09-01", to: "2026-09-15" },
    granularity: "day", current: metrics, previous: metrics,
    deltas: { revenue: 0, collected: 0, transactionCount: 0, averageOrderValue: 0 },
    revenueSeries: [], previousRevenueSeries: [], monthlyTransactions: [], collectionsSeries: [], previousCollectionsSeries: [],
    bestSellers: [], categorySales: [], paymentMethods: [], recentTransactions: [] };
}
async function load(payload = response()) {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(payload));
  await hooks.loaders[0](new AbortController().signal);
  return render();
}

beforeEach(() => {
  hooks.state = []; hooks.loaders = []; hooks.index = 0; hooks.loaderIndex = 0;
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("exports the selected range while old dashboard figures are displayed and locks range controls until it finishes", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-06T01:00:00Z"));
  render(); let tree = await load();
  (find(tree, element => element.type === Tabs)!.props.onValueChange as (value: string) => void)("today");
  tree = render();
  expect(text(tree)).toContain("Oct 1–15, 2026");
  expect(text(tree)).not.toContain("CSV:");
  const anchor = { href: "", download: "", rel: "", click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal("document", { createElement: () => anchor, body: { appendChild: vi.fn() } });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:export");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  (find(tree, element => element.type === Button && text(element) === "Export CSV")!.props.onClick as () => void)();
  tree = render();
  expect(fetch).toHaveBeenLastCalledWith("/api/analytics/export?from=2026-11-06&to=2026-11-06", { cache: "no-store" });
  expect(find(tree, element => element.type === TabsTrigger && element.props.disabled === false)).toBeUndefined();
  expect(find(tree, element => element.type === Button && text(element) === "Exporting…")!.props.disabled).toBe(true);
  resolve(new Response("\uFEFFSection,Scope", { headers: { "Content-Type": "text/csv; charset=utf-8", "X-Account-Id": "fixture", "X-Account-Role": "OWNER" } }));
  await vi.waitFor(() => expect(anchor.click).toHaveBeenCalledOnce());
  expect(anchor.download).toBe("sales-performance-2026-11-06-to-2026-11-06.csv");
  expect(find(render(), element => element.type === Button && text(element) === "Export CSV")!.props.disabled).toBe(false);
  await vi.runAllTimersAsync();
});

it.each([
  [503, { "Content-Type": "application/json" }, "Could not generate the CSV. Please try again."],
  [401, { "Content-Type": "application/json" }, "Sign in again"],
  [200, { "Content-Type": "text/csv", "X-Account-Id": "other", "X-Account-Role": "OWNER" }, "Your session or access changed. Reload this page."],
  [200, { "Content-Type": "text/html", "X-Account-Id": "fixture", "X-Account-Role": "OWNER" }, "The export response was not a CSV."],
])("explains export failure %s and allows another attempt", async (status, headers, message) => {
  let tree = render();
  vi.mocked(fetch).mockResolvedValueOnce(new Response(status === 401 ? JSON.stringify({ error: "Sign in again" }) : "failure", { status, headers }));
  (find(tree, element => element.type === Button && text(element) === "Export CSV")!.props.onClick as () => void)();
  await vi.waitFor(() => expect(text(render())).toContain(message));
  tree = render();
  expect(find(tree, element => element.type === Button && text(element) === "Export CSV")!.props.disabled).toBe(false);
});

it("requests Manila calendar ranges from every preset even before the UTC date changes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-15T16:30:00Z"));
  let tree = render();
  for (const [preset, from] of [["today", "2026-10-16"], ["week", "2026-10-12"], ["month", "2026-10-01"], ["year", "2026-01-01"]]) {
    const tabs = find(tree, element => element.type === Tabs)!;
    (tabs.props.onValueChange as (value: string) => void)(preset);
    tree = render();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(response(from, "2026-10-16")));
    await hooks.loaders[0](new AbortController().signal);
    expect(fetch).toHaveBeenLastCalledWith(`/api/analytics?from=${from}&to=2026-10-16`, expect.objectContaining({ cache: "no-store" }));
    tree = render();
  }
});

it("keeps displayed dates, values and bucket tooltips with the last successful response while a new range loads", async () => {
  render();
  let tree = await load();
  const tabs = find(tree, element => element.type === Tabs)!;
  (tabs.props.onValueChange as (value: string) => void)("today");
  tree = render();
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = hooks.loaders[0](new AbortController().signal);
  tree = render();
  expect(text(tree)).toContain("Oct 1–15, 2026");
  expect(text(tree)).not.toContain("Updating");
  expect(text(tree)).not.toContain("Showing last loaded figures");
  expect(find(tree, element => element.type === KpiCard && element.props.value === "₱45,000.00")).toBeDefined();
  const completed = find(tree, element => element.type === KpiCard && element.props.label === "Completed sales")!;
  const chart = completed.props.chart as ReactElement<{ from: string; to: string }>;
  expect(chart.props.from).toBe("2026-10-01");
  expect(chart.props.to).toBe("2026-10-15");
  resolve(Response.json(response("2026-10-15", "2026-10-15", 9000)));
  await pending;
  tree = render();
  expect(text(tree)).toContain("Oct 15, 2026 · vs");
  expect(find(tree, element => element.type === KpiCard && element.props.value === "₱9,000.00")).toBeDefined();
});

it("keeps loaded data after a refresh failure and offers retry", async () => {
  render(); await load();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Connection failed" }, { status: 503 }));
  await hooks.loaders[0](new AbortController().signal);
  const tree = render();
  expect(text(find(tree, element => element.props.role === "alert"))).toContain("Showing last loaded figures");
  expect(find(tree, element => element.type === KpiCard && element.props.value === "₱45,000.00")).toBeDefined();
  expect(text(tree)).toContain("Retry sales performance");
});

it("shows a first-load failure without inventing zero sales figures", async () => {
  render();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Offline" }, { status: 503 }));
  await hooks.loaders[0](new AbortController().signal);
  const tree = render();
  expect(text(tree)).toContain("Offline");
  expect(find(tree, element => element.type === KpiCard)).toBeUndefined();
  expect(text(tree)).toContain("Retry sales performance");
});

it("rejects an invalid custom range while retaining the loaded period", async () => {
  render(); let tree = await load();
  const input = (id: string, value: string) => {
    const field = find(tree, element => element.props.id === id)!;
    (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    tree = render();
  };
  input("analytics-from", "2026-10-10");
  input("analytics-to", "2026-10-01");
  (find(tree, element => element.type === "form")!.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} });
  tree = render();
  expect(text(tree)).toContain("Start date must be on or before end date.");
  expect(text(tree)).toContain("Oct 1–15, 2026");
});

it.each([
  ["", "2026-10-16", "Select both a start and end date."],
  ["2025-10-15", "2026-10-16", "Choose a date range of 366 days or fewer."],
])("rejects an incomplete or oversized custom range (%s to %s)", async (from, to, message) => {
  render(); let tree = await load();
  for (const [id, value] of [["analytics-from", from], ["analytics-to", to]]) {
    (find(tree, element => element.props.id === id)!.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    tree = render();
  }
  (find(tree, element => element.type === "form")!.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} });
  tree = render();
  expect(text(tree)).toContain(message);
  expect(find(tree, element => element.type === Tabs)!.props.value).toBe("month");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("accepts a 366-day custom range and keeps loaded labels until that response succeeds", async () => {
  render(); let tree = await load();
  for (const [id, value] of [["analytics-from", "2025-10-16"], ["analytics-to", "2026-10-16"]]) {
    (find(tree, element => element.props.id === id)!.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    tree = render();
  }
  (find(tree, element => element.type === "form")!.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} });
  tree = render();
  expect(find(tree, element => element.type === Tabs)!.props.value).toBe("custom");
  expect(text(tree)).toContain("Oct 1–15, 2026");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(response("2025-10-16", "2026-10-16")));
  await hooks.loaders[0](new AbortController().signal);
  expect(fetch).toHaveBeenLastCalledWith("/api/analytics?from=2025-10-16&to=2026-10-16", expect.objectContaining({ cache: "no-store" }));
  expect(text(render())).toContain("Oct 16, 2025 – Oct 16, 2026");
});

it("clears a retained-data error after retry succeeds", async () => {
  render(); await load();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline"));
  await hooks.loaders[0](new AbortController().signal);
  const failed = render();
  const retry = find(failed, element => text(element.props.children as ReactNode) === "Retry sales performance")!;
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(response("2026-10-01", "2026-10-15", 0)));
  (retry.props.onClick as () => void)();
  await vi.waitFor(() => {
    expect(find(render(), element => element.type === KpiCard && element.props.value === "₱0.00")).toBeDefined();
  });
  const recovered = render();
  expect(text(recovered)).not.toContain("Offline");
  expect(text(recovered)).not.toContain("Retry sales performance");
  expect(find(recovered, element => element.type === KpiCard && element.props.value === "₱0.00")).toBeDefined();
  expect(find(recovered, element => element.props.message === "No products sold in this period.")).toBeDefined();
  expect(find(recovered, element => element.props.message === "No sales recorded in this period.")).toBeDefined();
});

it("ignores a late aborted response after a newer range succeeds", async () => {
  render(); await load();
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const controller = new AbortController();
  const old = hooks.loaders[0](controller.signal);
  controller.abort();
  await load(response("2026-10-15", "2026-10-15", 9000));
  resolve(Response.json(response("2026-10-01", "2026-10-15", 99000)));
  await old;
  expect(find(render(), element => element.type === KpiCard && element.props.value === "₱9,000.00")).toBeDefined();
});

it("preserves the loaded response identity when an unchanged refresh succeeds", async () => {
  render(); await load();
  const accepted = hooks.state.find(value => typeof value === "object" && value !== null && "revenueSeries" in value);
  await load();
  expect(hooks.state).toContain(accepted);
});

it("retains all-date outstanding figures after their independent refresh fails", async () => {
  render(); await load();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: [] }));
  await hooks.loaders[1](new AbortController().signal);
  render();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline"));
  await hooks.loaders[1](new AbortController().signal);
  const tree = render();
  expect(text(tree)).toContain("Showing last loaded open invoices");
  const outstanding = find(tree, element => typeof element.type === "function" && element.type.name === "OutstandingKpiCards")!;
  expect(outstanding.props.outstandingSales).toEqual([]);
});

it("keeps nonzero all-date invoice totals independent of range changes and failed invoice refreshes", async () => {
  render(); let tree = await load();
  const invoices: OutstandingSale[] = [{
    id: "invoice-1", invoiceNumber: "INV-1", createdAt: "2026-09-01T00:00:00Z", customerName: "Fixture",
    quotationId: null, quotation: null, totalAmount: 125.55, amountPaid: 25.05, remainingBalance: 100.5,
    paymentDueAt: "2026-09-15T00:00:00Z", collectionState: "OVERDUE", fulfillment: "PICKUP", deliveryFee: 0,
  }];
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ items: invoices }));
  await hooks.loaders[1](new AbortController().signal);
  tree = render();
  (find(tree, element => element.type === Tabs)!.props.onValueChange as (value: string) => void)("today");
  tree = render();
  await load(response("2026-10-16", "2026-10-16", 0));
  vi.mocked(fetch).mockRejectedValueOnce(new Error("Offline"));
  await hooks.loaders[1](new AbortController().signal);
  tree = render();
  const outstanding = find(tree, element => typeof element.type === "function" && element.type.name === "OutstandingKpiCards")!;
  expect(outstanding.props.outstandingSales).toEqual(invoices);
  expect(outstanding.props.openCollections).toEqual({ collected: 25.05, outstanding: 100.5 });
  expect(outstanding.props.openCount).toBe(1);
  expect(outstanding.props.overdueCount).toBe(1);
  expect(text(tree)).toContain("Showing last loaded open invoices");
  expect(fetch).toHaveBeenLastCalledWith("/api/sales/outstanding", expect.objectContaining({ cache: "no-store" }));
});

it("keeps every transaction bucket accessible, including days with no sales", async () => {
  render();
  const payload = response();
  payload.revenueSeries = [
    { key: "2026-10-01", label: "Oct 1", revenue: 0, transactionCount: 0 },
    { key: "2026-10-02", label: "Oct 2", revenue: 100, transactionCount: 1 },
    { key: "2026-10-03", label: "Oct 3", revenue: 500, transactionCount: 5 },
  ];
  const tree = await load(payload);
  const card = find(tree, element => element.type === KpiCard && element.props.label === "Completed sales")!;
  const chart = card.props.chart as ReactElement<Record<string, unknown>>;
  const buckets = (chart.type as (props: typeof chart.props) => ReactNode)(chart.props);
  const labels: string[] = [];
  find(buckets, element => {
    if (element.type === "button") labels.push(element.props["aria-label"] as string);
    return false;
  });
  expect(labels).toHaveLength(3);
  expect(labels[0]).toContain("Oct 1, 2026: 0 completed sales");
  expect(labels[1]).toContain("Oct 2, 2026: 1 completed sale");
  expect(labels[2]).toContain("Oct 3, 2026: 5 completed sales");
});

it("supports arrow, Home and End navigation in the transaction chart", async () => {
  render();
  const payload = response();
  payload.revenueSeries = [1, 2, 3].map(day => ({
    key: `2026-10-0${day}`, label: `Oct ${day}`, revenue: 100, transactionCount: 1,
  }));
  const tree = await load(payload);
  const card = find(tree, element => element.type === KpiCard && element.props.label === "Completed sales")!;
  const chart = card.props.chart as ReactElement<Record<string, unknown>>;
  const buckets = (chart.type as (props: typeof chart.props) => ReactNode)(chart.props);
  const group = find(buckets, element => element.props.role === "group")!;
  const targets = [0, 1, 2].map(index => ({ tabIndex: index === 0 ? 0 : -1, focus: vi.fn() }));
  const press = (key: string, index: number) => {
    const preventDefault = vi.fn();
    (group.props.onKeyDown as (event: unknown) => void)({
      key, target: targets[index], currentTarget: { querySelectorAll: () => targets }, preventDefault,
    });
    return preventDefault;
  };
  expect(press("ArrowLeft", 0)).toHaveBeenCalledOnce();
  expect(targets[2].focus).toHaveBeenCalledOnce();
  expect(targets.map(target => target.tabIndex)).toEqual([-1, -1, 0]);
  press("Home", 2);
  expect(targets[0].focus).toHaveBeenCalledOnce();
  press("End", 0);
  expect(targets[2].focus).toHaveBeenCalledTimes(2);
  press("ArrowRight", 2);
  expect(targets[0].focus).toHaveBeenCalledTimes(2);
  expect(press("Tab", 0)).not.toHaveBeenCalled();
});

it("draws zero, small and maximum transaction counts against one fixed baseline", async () => {
  render();
  const payload = response();
  payload.revenueSeries = [0, 1, 25, 100].map((count, index) => ({
    key: `2026-10-0${index + 1}`, label: `Oct ${index + 1}`, revenue: 100, transactionCount: count,
  }));
  const tree = await load(payload);
  const card = find(tree, element => element.type === KpiCard && element.props.label === "Completed sales")!;
  const chart = card.props.chart as ReactElement<Record<string, unknown>>;
  const buckets = (chart.type as (props: typeof chart.props) => ReactNode)(chart.props);
  const fills: Element[] = [];
  find(buckets, element => {
    if (element.type === "g" && element.props["data-reveal-target"] !== undefined) {
      const rectangles = element.props.children as Element[];
      fills.push(...rectangles);
    }
    return false;
  });
  expect(fills.map(fill => fill.props.height)).toEqual([0, 5, 19, 76]);
  expect(fills.map(fill => Number(fill.props.y) + Number(fill.props.height))).toEqual([76, 76, 76, 76]);
});

it("keeps both dashboard sales KPIs mounted during refresh and after a failure", async () => {
  const dashboard = () => { hooks.index = 0; hooks.loaderIndex = 0; return DashboardPage(); };
  dashboard();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    todaySales: { date: "2026-10-15", revenue: 45000, previousRevenue: 30000,
      transactionCount: 12, previousTransactionCount: 10, revenueDelta: 50, transactionCountDelta: 20 },
    quotationWorkflow: { drafts: 0, pendingReview: 0, approvedReady: 0 },
    outstanding: { totalRemainingBalance: 0, openCount: 0, partiallyPaidCount: 0, overdueCount: 0, items: [] },
    recentTransactions: [],
  }));
  await hooks.loaders[0](new AbortController().signal);
  dashboard();
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const pending = hooks.loaders[0](new AbortController().signal);
  const loading = dashboard();
  expect(find(loading, element => element.type === KpiCard && element.props.value === "₱45,000.00")).toBeDefined();
  expect(find(loading, element => element.type === KpiCard && element.props.value === "12")).toBeDefined();
  resolve(Response.json({ error: "Offline" }, { status: 503 }));
  await pending;
  const failed = dashboard();
  expect(find(failed, element => element.type === KpiCard && element.props.value === "₱45,000.00")).toBeDefined();
  expect(text(failed)).toContain("Showing last loaded figures");
  expect(text(failed)).toContain("Retry dashboard");
});
