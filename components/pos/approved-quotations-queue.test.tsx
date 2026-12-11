import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { QueuePagination } from "./queue-pagination";
import type { QuotationListItem } from "@/lib/quotation-types";
import { ApprovedQuotationsQueue } from "./approved-quotations-queue";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0 }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T) => { hooks.state[index] = next; }];
  },
}));
// Rendering the queue must not load full document components.
vi.mock("@/components/quotation-preview-dialog", () => { throw new Error("Preview loaded with the queue"); });

const quotes: QuotationListItem[] = Array.from({ length: 45 }, (_, index) => ({
  id: `quote-${String(index + 1).padStart(4, "0")}`, clientName: `Customer ${index + 1}`,
  status: "Approved", totalAmount: 100, createdAt: "2026-10-07T00:00:00Z",
  updatedAt: "2026-10-07T00:00:00Z", itemCount: 7, sale: null,
}));
type Props = Parameters<typeof ApprovedQuotationsQueue>[0];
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
  return ApprovedQuotationsQueue({ quotations: quotes, selectedQuotationId: null, searchTerm: "",
    onSearchChange: vi.fn(), onPreview: vi.fn(), isLoading: false, pageSize: 20, ...props });
}
function clickPage(tree: ReactNode, page: number) {
  const button = find(tree, (element) => element.type === Button && element.props["aria-label"] === `Page ${page}`)!;
  (button.props.onClick as () => void)();
}
function html(props: Partial<Props> = {}) { return renderToStaticMarkup(render(props)); }

beforeEach(() => { hooks.state = []; hooks.index = 0; });

describe("approved quotation queue pagination", () => {
  it("renders only the preferred page size using item counts without full quotation details", () => {
    const markup = html();
    expect(markup.match(/aria-label="Preview quotation /g)).toHaveLength(20);
    expect(markup).toContain("Showing 1 to 20 of 45 entries");
    expect(markup).not.toContain("Customer 21");
    expect(markup).toContain('aria-label="Page 3"');
    expect(markup).toContain(">7</td>");
  });

  it("switches to the last page without requesting data and preserves the selected basket", () => {
    clickPage(render(), 3);
    const markup = html({ selectedQuotationId: quotes[40].id });
    expect(markup.match(/aria-label="Preview quotation /g)).toHaveLength(5);
    expect(markup).toContain("Showing 41 to 45 of 45 entries");
    expect(markup).toContain("In basket");
    expect(markup).not.toContain("Customer 1<");
  });

  it("resets to the first page for search matches even when they were on a later page", () => {
    clickPage(render(), 3);
    const markup = html({ searchTerm: "Customer 25", quotations: [quotes[24]] });
    expect(markup).toContain("Customer 25");
    expect(markup).toContain("Showing 1 to 1 of 1 entries");
  });

  it("keeps page one after clearing a search instead of restoring an old page", () => {
    clickPage(render(), 3);
    const changeSearch = (tree: ReactNode, value: string) => {
      const input = find(tree, (element) => element.props["aria-label"] === "Search accepted quotations")!;
      (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    };
    changeSearch(render(), "Customer 25");
    changeSearch(render({ searchTerm: "Customer 25", quotations: [quotes[24]] }), "");
    expect(html()).toContain("Showing 1 to 20 of 45 entries");
  });

  it("clamps the current page after a quotation is sold and the queue shrinks", () => {
    clickPage(render(), 3);
    const markup = html({ quotations: quotes.slice(0, 40) });
    expect(markup.match(/aria-label="Preview quotation /g)).toHaveLength(20);
    expect(markup).toContain("Showing 21 to 40 of 40 entries");
  });

  it("resets pagination when the account page-size preference changes", () => {
    clickPage(render(), 3);
    const markup = html({ pageSize: 10 });
    expect(markup.match(/aria-label="Preview quotation /g)).toHaveLength(10);
    expect(markup).toContain("Showing 1 to 10 of 45 entries");
  });

  it("passes only the clicked quotation ID to the on-demand preview", () => {
    const onPreview = vi.fn();
    const button = find(render({ onPreview }), (element) => element.props["aria-label"] === "Preview quotation QT-20261007-0001")!;
    expect(onPreview).not.toHaveBeenCalled();
    (button.props.onClick as () => void)();
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(quotes[0].id);
  });

  it("locks preview, checkout and pagination while payment is processing", () => {
    const markup = html({ disabled: true });
    expect(markup.match(/<button[^>]*aria-label="Preview quotation [^"]+"[^>]*>/g)?.every((button) => button.includes('disabled=""'))).toBe(true);
    expect(markup.match(/<button[^>]*aria-label="Page \d+"[^>]*>/g)?.every((button) => button.includes('disabled=""'))).toBe(true);
    expect(markup).not.toContain("quotationId=");
  });

  it("hides pagination during loading and for an empty queue", () => {
    expect(html({ isLoading: true })).toContain("Loading accepted quotations...");
    expect(html({ isLoading: true })).not.toContain('aria-label="Approved quotation pages"');
    expect(html({ quotations: [] })).toContain("No accepted quotations ready");
    expect(html({ quotations: [] })).not.toContain('aria-label="Approved quotation pages"');
  });
});
