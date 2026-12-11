import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { QuotationCustomerActions } from "./quotation-customer-actions";
import { QuotationRowActions } from "./quotation-row-actions";
import { Select, SelectItem } from "./ui/select";
import { DropdownMenuItem } from "./ui/dropdown-menu";
import type { Quotation } from "@/lib/quotation-types";
import { parseCustomerEvent } from "@/lib/quotations/customer-decision";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, push: vi.fn() }));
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
}));
vi.mock("next/dynamic", () => ({ default: () => function LazyViewer() { return null; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: hooks.push }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const quote: Quotation = {
  id: "q-1", clientName: "Customer", clientPhone: "09123456789", status: "Pending",
  totalAmount: 200, createdAt: "2026-10-01T01:00:00Z", updatedAt: "2026-10-01T01:00:00Z",
  roofWidth: 0, roofLength: 0, pitchDegrees: 0, gutterRun: 0,
  items: [{ id: "line", materialId: "product", quantity: 2, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE", subtotal: 200,
    material: { id: "product", name: "Stocked product", category: "HARDWARE", unitType: "PIECE", pricePerMeter: 100, fulfillmentMode: "STOCKED" } }],
};
type Element = ReactElement<Record<string, unknown>>;
function all(node: ReactNode, predicate: (element: Element) => boolean): Element[] {
  if (Array.isArray(node)) return node.flatMap(child => all(child, predicate));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [...(predicate(node) ? [node] : []), ...all(node.props.children as ReactNode, predicate)];
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
function select(tree: ReactNode, id: string) {
  return all(tree, element => element.type === Select && all(element.props.children as ReactNode, child => child.props.id === id).length > 0)[0];
}
const closed = vi.fn(), updated = vi.fn();
function render(mode: "decision" | "sharing" = "decision") {
  hooks.index = 0;
  return QuotationCustomerActions({ quotationId: quote.id, mode, onClose: closed, onUpdated: updated });
}
function change(tree: ReactNode, id: string, value: string) {
  const field = all(tree, element => element.props.id === id)[0];
  (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
}
function choose(tree: ReactNode, id: string, value: string) {
  (select(tree, id).props.onValueChange as (value: string) => void)(value);
}
function confirm(tree: ReactNode) {
  const checkbox = all(tree, element => element.props.id === "customer-confirmed")[0];
  (checkbox.props.onCheckedChange as (value: boolean) => void)(true);
}
function submit(tree: ReactNode) {
  const form = all(tree, element => element.type === "form")[0];
  (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} });
}
async function payload() {
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  return JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
}

beforeEach(() => {
  vi.clearAllMocks(); hooks.state = [quote]; hooks.index = 0;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ quotation: quote })));
});
afterEach(() => vi.unstubAllGlobals());

it("defaults to acceptance and keeps optional sharing out of customer decisions", () => {
  const tree = render();
  expect(select(tree, "customer-action").props.value).toBe("ACCEPTED");
  expect(all(select(tree, "customer-action"), el => el.type === SelectItem).map(el => el.props.value)).toEqual(["ACCEPTED", "DECLINED", "REVISION_STARTED"]);
  expect(text(tree)).toContain("No separate sharing step is needed.");
  expect(select(tree, "customer-method")).toBeUndefined();
  expect(all(tree, el => el.props.id === "accepting-customer" || el.props.id === "customer-reference")).toHaveLength(0);
  expect(text(tree)).toContain("I verified that Customer signed this quotation");
  expect(fetch).not.toHaveBeenCalled();
});

it.each([false, true])("records acceptance in one submission (previously shared: %s)", async (shared) => {
  hooks.state = [{ ...quote, customerPresentedAt: shared ? "2026-10-01T01:30:00Z" : null }];
  const tree = render(); choose(tree, "signed-copy-format", "PAPER"); confirm(tree); submit(render());
  const body = await payload();
  expect(body).toMatchObject({ type: "ACCEPTED", method: "SIGNED", signedCopyFormat: "PAPER", confirmed: true });
  expect(body.customerName).toBeUndefined(); expect(body.reference).toBeUndefined();
  expect(body.presentationMethod).toBe(shared ? undefined : "IN_PERSON");
  expect(parseCustomerEvent(body).type).toBe("ACCEPTED");
  await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce());
});

it("does not submit acceptance without explicit customer agreement", () => {
  choose(render(), "signed-copy-format", "PAPER"); submit(render()); expect(fetch).not.toHaveBeenCalled();
});

it("requires a signed-copy selection even after the employee checks the signature", () => {
  confirm(render()); submit(render()); expect(fetch).not.toHaveBeenCalled();
});

it("provides an independent sharing form and preserves the presentation event contract", async () => {
  const tree = render("sharing");
  expect(select(tree, "customer-action")).toBeUndefined();
  expect(text(tree)).toContain("Mark as shared with customer");
  expect(text(tree)).toContain("This does not send it or record acceptance.");
  choose(tree, "customer-method", "PDF_SHARED");
  change(render("sharing"), "customer-reference", "Messenger conversation with the customer");
  submit(render("sharing"));
  const body = await payload();
  expect(parseCustomerEvent(body)).toMatchObject({ type: "PRESENTED", method: "PDF_SHARED", reference: "Messenger conversation with the customer" });
  expect(body.confirmed).toBe(false); expect(body.presentationMethod).toBeUndefined();
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Quotation marked as shared. Awaiting customer acceptance."));
});

it("requires the same signed-copy workflow for custom orders and retains inline PDF sharing", async () => {
  hooks.state = [{ ...quote, items: quote.items.map(item => ({ ...item, fulfillmentModeSnapshot: "MADE_TO_ORDER" })) }];
  let tree = render();
  expect(all(select(tree, "signed-copy-format"), el => el.type === SelectItem).map(el => el.props.value)).toEqual(["PAPER", "PDF"]);
  choose(tree, "signed-copy-format", "PDF"); choose(render(), "inline-presentation", "PDF_SHARED"); tree = render();
  change(tree, "presentation-reference", "Email containing quotation PDF"); confirm(tree); submit(render());
  expect(parseCustomerEvent(await payload())).toMatchObject({ type: "ACCEPTED", method: "SIGNED", signedCopyFormat: "PDF", presentationMethod: "PDF_SHARED", presentationReference: "Email containing quotation PDF" });
});

it.each([
  { effectiveAcceptanceId: "accepted", status: "Approved" },
  { customerPresentedAt: "2026-10-01T01:30:00Z" },
  { status: "Rejected" },
])("blocks a stale sharing form when sharing is no longer available: %o", (patch) => {
  hooks.state = [{ ...quote, ...patch }]; submit(render("sharing"));
  expect(fetch).not.toHaveBeenCalled();
});

it("opens optional sharing from More actions while the primary button opens decisions", () => {
  hooks.state = [];
  const row = () => { hooks.index = 0; return QuotationRowActions({ quotation: quote, onUpdated: updated }); };
  let tree = row();
  const share = all(tree, el => el.type === DropdownMenuItem && text(el) === "Mark as shared with customer")[0];
  expect(share).toBeDefined(); (share.props.onSelect as () => void)();
  tree = row();
  const dialog = all(tree, el => el.props.mode === "sharing")[0];
  expect(dialog.props.quotationId).toBe(quote.id); (dialog.props.onClose as () => void)();
  tree = row();
  const primary = all(tree, el => typeof el.props.onClick === "function" && text(el) === "Customer actions")[0];
  (primary.props.onClick as () => void)();
  expect(all(row(), el => el.props.mode === "decision")).toHaveLength(1);
});

it.each([
  { effectiveAcceptanceId: "accepted", status: "Approved" },
  { customerPresentedAt: "2026-10-01T01:30:00Z" },
  { status: "Rejected" },
  { archivedAt: "2026-10-01T01:30:00Z" },
  { activeRevision: { id: "draft", kind: "draft" as const, reference: null } },
])("hides optional sharing once it is unavailable: %o", (patch) => {
  hooks.state = []; hooks.index = 0;
  const tree = QuotationRowActions({ quotation: { ...quote, ...patch }, onUpdated: updated });
  expect(all(tree, el => el.type === DropdownMenuItem && text(el) === "Mark as shared with customer")).toHaveLength(0);
});
