import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { QuotationDraftViewer } from "@/components/quotation-draft-viewer";
import { QuotationPreviewDialog } from "@/components/quotation-preview-dialog";
import QuotationsPage from "@/app/(app)/quotations/quotations-client";
import { panelPreviewFixture } from "@/lib/quotation-preview.test-fixtures";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, search: "view=drafts&draftId=draft-1", push: vi.fn(), replace: vi.fn() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState<T>(initial: T | (() => T)) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [hooks.state[index] as T, (next: T | ((value: T) => T)) => {
      hooks.state[index] = typeof next === "function" ? (next as (value: T) => T)(hooks.state[index] as T) : next;
    }];
  },
  useRef<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = { current: initial };
    return hooks.state[index] as { current: T };
  },
  useEffect() {},
  useMemo: <T,>(factory: () => T) => factory(),
  useCallback: <T,>(callback: T) => callback,
}));
vi.mock("next/dynamic", () => ({ default: () => function LazyViewer() { return null; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: hooks.push }), useSearchParams: () => new URLSearchParams(hooks.search) }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "staff", role: "OWNER" }) }));
vi.mock("@/components/user-preferences-provider", () => ({ useUserPreferences: () => DEFAULT_USER_PREFERENCES }));
vi.mock("@/components/screen-refresh", () => ({ useScreenRefresh() {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const result = find(child, predicate); if (result) return result; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
const quotation = panelPreviewFixture().quotation;
const preview = { ...quotation, draftId: "draft-1" };
const closed = vi.fn(), created = vi.fn();
function viewer(confirmOnLoad = true) {
  hooks.index = 0;
  return QuotationDraftViewer({ draftId: "draft-1", confirmOnLoad, onClose: closed, onCreated: created });
}
function confirmation(tree: ReactNode) {
  return find(tree, (element) => element.type === CatalogConfirmDialog)!.props as {
    open: boolean; onOpenChange: (value: boolean) => void; onConfirm: () => void;
  };
}
function workspace() {
  hooks.index = 0;
  const child = QuotationsPage().props.children as ReactElement;
  return (child.type as () => ReactNode)();
}

beforeEach(() => {
  vi.clearAllMocks(); hooks.index = 0; hooks.state = []; hooks.search = "view=drafts&draftId=draft-1";
  hooks.replace.mockImplementation((_data: unknown, _title: string, url: string) => { hooks.search = url.split("?")[1] ?? ""; });
  vi.stubGlobal("window", { history: { replaceState: hooks.replace } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json([])));
});
afterEach(() => vi.unstubAllGlobals());

it("dismisses direct creation on cancel without revealing a draft preview", () => {
  hooks.state = [{ id: "draft-1", preview, error: null }];
  const tree = viewer();
  expect(find(tree, (element) => element.type === QuotationPreviewDialog)).toBeUndefined();
  confirmation(tree).onOpenChange(false);
  expect(closed).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  expect(created).not.toHaveBeenCalled();
});

it("returns to an explicitly opened draft preview when its creation confirmation is canceled", () => {
  hooks.state = [{ id: "draft-1", preview, error: null }];
  const tree = viewer(false);
  confirmation(tree).onOpenChange(true);
  expect(confirmation(viewer(false)).open).toBe(true);
  confirmation(viewer(false)).onOpenChange(false);
  expect(find(viewer(false), (element) => element.type === QuotationPreviewDialog)?.props.open).toBe(true);
  expect(closed).not.toHaveBeenCalled();
});

it("creates once from direct confirmation without rendering the draft preview", async () => {
  hooks.state = [{ id: "draft-1", preview, error: null }];
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(quotation, { status: 201 }));
  const confirm = confirmation(viewer()); confirm.onConfirm(); confirm.onConfirm();
  await vi.waitFor(() => expect(created).toHaveBeenCalledWith(quotation, null));
  expect(fetch).toHaveBeenCalledOnce();
  expect(find(viewer(), (element) => element.type === QuotationPreviewDialog)).toBeUndefined();
});

it("keeps a failed direct creation in confirmation instead of opening a preview", async () => {
  hooks.state = [{ id: "draft-1", preview, error: null }];
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Please try again." }, { status: 503 }));
  confirmation(viewer()).onConfirm();
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Please try again."));
  expect(confirmation(viewer()).open).toBe(true);
  expect(find(viewer(), (element) => element.type === QuotationPreviewDialog)).toBeUndefined();
  expect(created).not.toHaveBeenCalled();
});

it.each([false, true])("opens the created quotation only through the toast action (catalog changed: %s)", async (changed) => {
  const onCreated = find(workspace(), (element) => element.props.draftId === "draft-1")!.props.onCreated as Parameters<typeof QuotationDraftViewer>[0]["onCreated"];
  onCreated(quotation, changed ? { quotationId: quotation.id, previousTotal: 10, savedTotal: quotation.totalAmount, changes: ["Price changed"] } : null);
  expect(hooks.replace).toHaveBeenCalledWith(null, "", "/quotations?view=active");
  expect(hooks.push).not.toHaveBeenCalled();
  expect(find(workspace(), (element) => "quotationId" in element.props || "draftId" in element.props)).toBeUndefined();
  const notify = changed ? vi.mocked(toast.warning) : vi.mocked(toast.success);
  const options = notify.mock.calls[0][1]!;
  expect(options.action).toMatchObject({ label: "Preview" });
  const action = options.action;
  if (!action || typeof action !== "object" || !("onClick" in action)) throw new Error("Expected a toast preview action");
  action.onClick({} as Parameters<typeof action.onClick>[0]);
  expect(hooks.push).toHaveBeenCalledWith(`/quotations?view=active&quotationId=${quotation.id}`);
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
});
