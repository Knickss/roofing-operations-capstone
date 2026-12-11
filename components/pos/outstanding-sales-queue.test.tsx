import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import type { OutstandingSale } from "@/lib/sales/types";
import { outstandingSaleMatchesQuery } from "@/lib/pos/cart";
import { OutstandingSalesQueue } from "./outstanding-sales-queue";
import { QueuePagination } from "./queue-pagination";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T) => { hooks.state[index] = next; }];
  },
}));

const sales: OutstandingSale[] = Array.from({ length: 45 }, (_, index) => ({
  id: `sale-${index + 1}`, invoiceNumber: `INV-${String(index + 1).padStart(4, "0")}`,
  customerName: `Customer ${index + 1}`, createdAt: "2026-10-08T00:00:00Z",
  quotationId: null, quotation: null, totalAmount: 1000, amountPaid: 250,
  remainingBalance: 750, paymentDueAt: null, collectionState: "PARTIALLY_PAID",
  fulfillment: "PICKUP", deliveryFee: 0,
}));
type Props = Parameters<typeof OutstandingSalesQueue>[0];
type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (node.type === QueuePagination) return find(QueuePagination(node.props as Parameters<typeof QueuePagination>[0]), predicate);
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function render(props: Partial<Props> = {}) {
  hooks.index = 0;
  return OutstandingSalesQueue({ sales, selectedSaleId: null, searchTerm: "", onSearchChange: vi.fn(),
    onOpenInvoice: vi.fn(), isLoading: false, pageSize: 20, ...props });
}
function html(props: Partial<Props> = {}) { return renderToStaticMarkup(render(props)); }
function clickPage(page: number) {
  const button = find(render(), (element) => element.type === Button && element.props["aria-label"] === `Page ${page}`)!;
  (button.props.onClick as () => void)();
}
function changeSearch(tree: ReactNode, value: string) {
  const input = find(tree, (element) => element.props["aria-label"] === "Search outstanding invoices")!;
  (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
}

beforeEach(() => { hooks.state = []; hooks.index = 0; vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => vi.unstubAllGlobals());

describe("outstanding invoice pagination", () => {
  it("limits visible invoices to the account preference without altering their financial values", () => {
    const markup = html();
    expect(markup.match(/aria-label="View transaction details for /g)).toHaveLength(20);
    expect(markup).toContain("Showing 1 to 20 of 45 entries");
    expect(markup).toContain("₱1,000.00");
    expect(markup).toContain("₱250.00");
    expect(markup).toContain("₱750.00");
    expect(markup).not.toContain("INV-0021");
  });

  it("changes pages without fetching and keeps collection and invoice actions on the correct sale", () => {
    clickPage(3);
    const onOpenInvoice = vi.fn();
    const tree = render({ selectedSaleId: sales[40].id, onOpenInvoice });
    const markup = renderToStaticMarkup(tree);
    expect(markup.match(/aria-label="View transaction details for /g)).toHaveLength(5);
    expect(markup).toContain("Showing 41 to 45 of 45 entries");
    expect(markup).toContain("Collecting");
    expect(markup).toContain("saleId=sale-42");
    const preview = find(tree, (element) => element.props["aria-label"] === "View transaction details for INV-0041")!;
    (preview.props.onClick as () => void)();
    expect(onOpenInvoice).toHaveBeenCalledExactlyOnceWith("sale-41");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("searches across pages and remains on the first page after clearing search", () => {
    clickPage(3);
    changeSearch(render(), "INV-0025");
    const props = { searchTerm: "INV-0025", sales: sales.filter((sale) => outstandingSaleMatchesQuery(sale, "INV-0025")) };
    expect(html(props)).toContain("Showing 1 to 1 of 1 entries");
    expect(html(props)).toContain("INV-0025");
    changeSearch(render(props), "");
    expect(html()).toContain("Showing 1 to 20 of 45 entries");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns to the last valid page when settled invoices disappear after payment", () => {
    clickPage(3);
    const markup = html({ sales: sales.slice(0, 40) });
    expect(markup).toContain("Showing 21 to 40 of 40 entries");
    expect(markup.match(/aria-label="View transaction details for /g)).toHaveLength(20);
  });

  it("resets to the first page when the page-size preference changes", () => {
    clickPage(3);
    const markup = html({ pageSize: 5 });
    expect(markup).toContain("Showing 1 to 5 of 45 entries");
    expect(markup.match(/aria-label="View transaction details for /g)).toHaveLength(5);
  });

  it("locks pagination and invoice selection while payment is processing", () => {
    const markup = html({ disabled: true });
    expect(markup.match(/<button[^>]*aria-label="Page \d+"[^>]*>/g)?.every((button) => button.includes('disabled=""'))).toBe(true);
    expect(markup.match(/<button[^>]*aria-label="View transaction details for [^"]+"[^>]*>/g)?.every((button) => button.includes('disabled=""'))).toBe(true);
    expect(markup).not.toContain("saleId=");
  });

  it("hides pagination for loading and empty results", () => {
    expect(html({ isLoading: true })).toContain("Loading outstanding invoices...");
    expect(html({ isLoading: true })).not.toContain('aria-label="Outstanding invoice pages"');
    expect(html({ sales: [] })).toContain("No outstanding invoices");
    expect(html({ sales: [] })).not.toContain('aria-label="Outstanding invoice pages"');
  });
});
