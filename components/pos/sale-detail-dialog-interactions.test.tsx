import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import type { SaleDetail } from "@/lib/sales/types";
import { SaleDetailDialog } from "./sale-detail-dialog";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, onVoided: vi.fn(), onOpenChange: vi.fn(), toastError: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T) => { hooks.state[index] = next; }];
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: hooks.toastError } }));

const sale: SaleDetail = {
  id: "sale-1", invoiceNumber: "INV-1", customerName: "Jamie", createdAt: "2026-10-01T00:00:00Z",
  totalAmount: 100, amountPaid: 25, remainingBalance: 75, paymentMethod: "CASH", collectionState: "PARTIALLY_PAID",
  fulfillment: "PICKUP", deliveryFee: 0, quotationId: null, quotation: null, status: "COMPLETED", createdBy: null,
  itemCount: 0, changeDue: 0, paymentDueAt: null, payments: [], items: [], voidedAt: null, voidedBy: null, voidReason: null,
};
type Props = Parameters<typeof SaleDetailDialog>[0];
type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, predicate);
      if (match) return match;
    }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
function render(props: Partial<Props> = {}) {
  hooks.index = 0;
  return SaleDetailDialog({ open: true, sale, isLoading: false, error: null, role: "OWNER", allowVoid: true,
    onOpenChange: hooks.onOpenChange, onVoided: hooks.onVoided, onReprint: vi.fn(), ...props });
}
function button(tree: ReactNode, label: string) {
  return find(tree, (element) => element.type === Button && text(element.props.children as ReactNode) === label)!;
}
function click(tree: ReactNode, label: string) { (button(tree, label).props.onClick as () => void)(); }
function confirmation(tree: ReactNode) { return find(tree, (element) => element.type === CatalogConfirmDialog)!; }
function enterReason(reason = "Wrong quantity") {
  click(render(), "Void sale");
  const field = find(render(), (element) => element.props.id === "void-reason")!;
  (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: reason } });
}

beforeEach(() => {
  hooks.state = []; hooks.index = 0;
  hooks.onVoided.mockReset(); hooks.onOpenChange.mockReset(); hooks.toastError.mockReset();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

it("requires a separate confirmation before sending the void request", async () => {
  const updated = { ...sale, status: "VOIDED", voidReason: "Wrong quantity" };
  vi.mocked(fetch).mockResolvedValue(Response.json(updated));
  enterReason("  Wrong quantity  ");
  expect(confirmation(render()).props.open).toBe(false);
  click(render(), "Void sale");
  const review = confirmation(render());
  expect(review.props.open).toBe(true);
  expect(review.props.description).toContain("INV-1");
  expect(review.props.description).toContain("sales and collection totals");
  expect(review.props.description).toContain("No refund is issued or recorded");
  expect(find(review.props.children as ReactNode, (element) => element.props.label === "Reason for void")?.props.value).toBe("Wrong quantity");
  expect(fetch).not.toHaveBeenCalled();
  (review.props.onConfirm as () => void)();
  await vi.waitFor(() => expect(hooks.onVoided).toHaveBeenCalledWith(updated));
  expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/sales/sale-1/void", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Wrong quantity" }),
  });
  expect(confirmation(render()).props.open).toBe(false);
});

it("cancels confirmation without voiding the sale or losing the entered reason", () => {
  enterReason(); click(render(), "Void sale");
  (confirmation(render()).props.onOpenChange as (open: boolean) => void)(false);
  expect(confirmation(render()).props.open).toBe(false);
  expect(find(render(), (element) => element.props.id === "void-reason")?.props.value).toBe("Wrong quantity");
  expect(fetch).not.toHaveBeenCalled();
});

it("rejects an empty reason and cannot send a request without confirmation", () => {
  enterReason("   "); click(render(), "Void sale");
  expect(confirmation(render()).props.open).toBe(false);
  expect(hooks.toastError).toHaveBeenCalledWith("Enter a reason before voiding this sale.");
  (confirmation(render()).props.onConfirm as () => void)();
  expect(fetch).not.toHaveBeenCalled();
});

it("locks confirmation and prevents additional submissions while the void is pending", async () => {
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockReturnValue(new Promise<Response>((done) => { resolve = done; }));
  enterReason(); click(render(), "Void sale");
  (confirmation(render()).props.onConfirm as () => void)();
  const pending = confirmation(render());
  expect(pending.props.pending).toBe(true);
  (pending.props.onConfirm as () => void)();
  (pending.props.onOpenChange as (open: boolean) => void)(false);
  expect(confirmation(render()).props.open).toBe(true);
  expect(find(render(), (element) => element.props.id === "void-reason")?.props.disabled).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  resolve(Response.json({ ...sale, status: "VOIDED" }));
  await vi.waitFor(() => expect(hooks.onVoided).toHaveBeenCalledOnce());
});

it("keeps the confirmation and reason available after a failed void", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: "Unable to void" }, { status: 500 }));
  enterReason(); click(render(), "Void sale");
  (confirmation(render()).props.onConfirm as () => void)();
  await vi.waitFor(() => expect(hooks.toastError).toHaveBeenCalledWith("Unable to void"));
  expect(confirmation(render()).props).toMatchObject({ open: true, pending: false });
  expect(hooks.onVoided).not.toHaveBeenCalled();
  expect(find(render(), (element) => element.props.id === "void-reason")?.props.value).toBe("Wrong quantity");
});

it.each([
  { open: false }, { sale: { ...sale, id: "other-sale" } }, { isLoading: true },
  { error: "Unable to load sale" }, { role: "EMPLOYEE" as const }, { sale: { ...sale, status: "VOIDED" as const } },
])("does not confirm a closed, changed, unavailable, or ineligible sale: %j", (props) => {
  enterReason(); click(render(), "Void sale");
  const review = confirmation(render(props));
  expect(review.props.open).toBe(false);
  (review.props.onConfirm as () => void)();
  expect(fetch).not.toHaveBeenCalled();
});
