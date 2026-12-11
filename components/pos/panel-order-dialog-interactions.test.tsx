import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { LengthInput, NumberInput } from "@/components/length-input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { PanelOrderDialog } from "./panel-order-dialog";

const hooks = vi.hoisted(() => ({ state: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0, effects: [] as (() => void)[] }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T | (() => T)) {
    const index = hooks.stateIndex++;
    if (index >= hooks.state.length) hooks.state[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    return [hooks.state[index] as T, (next: T | ((previous: T) => T)) => {
      hooks.state[index] = typeof next === "function" ? (next as (previous: T) => T)(hooks.state[index] as T) : next;
    }];
  },
  useRef<T>(initial: T) {
    const index = hooks.refIndex++;
    hooks.refs[index] ??= { current: initial };
    return hooks.refs[index];
  },
  useEffect(effect: () => void) { hooks.effects.push(effect); },
}));

type Props = Parameters<typeof PanelOrderDialog>[0];
type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
const onSave = vi.fn<Props["onSave"]>().mockReturnValue(null);
const onClose = vi.fn();
function render(props: Partial<Props> = {}) {
  hooks.stateIndex = 0; hooks.refIndex = 0;
  return PanelOrderDialog({ product: { id: "deck", name: "Webdeck", category: "STEEL_DECKING", unitType: "METER",
    pricePerMeter: 550, stockQuantity: 1000, canSellDirectly: true, allowedColors: [] }, onSave, onClose, ...props });
}
function field(tree: ReactNode, id: string) { return find(tree, (element) => element.props.id === id)!; }
function enter(tree: ReactNode, id: string, value: string) { (field(tree, id).props.onValueChange as (value: string) => void)(value); }
function button(tree: ReactNode, label: string) {
  return find(tree, (element) => element.type === Button && (element.props["aria-label"] === label || text(element.props.children as ReactNode) === label))!;
}
function click(tree: ReactNode, label: string) { (button(tree, label).props.onClick as () => void)(); }
function submit(tree: ReactNode) { (find(tree, (element) => element.type === "form")!.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() }); }
function setFocusTargets(tree: ReactNode) {
  const focus = vi.fn();
  const query = vi.fn().mockReturnValue({ focus });
  (find(tree, (element) => element.type === "form")!.props.ref as { current: unknown }).current = { querySelector: query };
  const summary = find(tree, (element) => element.props["aria-live"] === "polite")!;
  (summary.props.ref as { current: unknown }).current = { focus };
  return { focus, query };
}

beforeEach(() => {
  hooks.state = []; hooks.refs = []; hooks.effects = [];
  onSave.mockReset().mockReturnValue(null); onClose.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("panel order interactions", () => {
  it("keeps count and length together while adding, removing and submitting multiple groups", () => {
    enter(render(), "panel-count-0", "10"); enter(render(), "panel-length-0", "6");
    click(render(), "Add length group");
    const targets = setFocusTargets(render());
    for (const effect of hooks.effects.splice(0)) effect();
    expect(targets.query).toHaveBeenCalledWith("#panel-count-1");
    enter(render(), "panel-count-1", "5"); enter(render(), "panel-length-1", "4");
    expect(text(render())).toContain("15 panels");
    submit(render());
    expect(onSave).toHaveBeenCalledWith([{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }], null);
    click(render(), "Remove length group 1");
    for (const effect of hooks.effects.splice(0)) effect();
    expect(targets.query).toHaveBeenCalledWith("#panel-count-1");
    expect(field(render(), "panel-count-1").props.value).toBe("5");
    expect(field(render(), "panel-length-1").props.value).toBe("4");
    submit(render());
    expect(onSave).toHaveBeenLastCalledWith([{ panelCount: 5, panelLengthM: 4 }], null);
  });

  it.each([
    { count: "", length: "1", id: "panel-count-0" }, { count: "1.5", length: "1", id: "panel-count-0" },
    { count: "0", length: "1", id: "panel-count-0" }, { count: "100001", length: "1", id: "panel-count-0" },
    { count: "1", length: "0.1401", id: "panel-length-0" }, { count: "1", length: "100.001", id: "panel-length-0" },
    { count: "1", length: "Infinity", id: "panel-length-0" }, { count: "1", length: "", id: "panel-length-0" },
  ])("focuses and describes invalid input without saving or erasing it: $count / $length", ({ count, length, id }) => {
    enter(render(), "panel-count-0", count); enter(render(), "panel-length-0", length);
    const targets = setFocusTargets(render());
    submit(render());
    expect(targets.query).toHaveBeenCalledWith(`#${id}`);
    expect(targets.focus).toHaveBeenCalledOnce();
    expect(field(render(), id).props["aria-invalid"]).toBe(true);
    expect(field(render(), id).props["aria-describedby"]).toBe(`${id}-error`);
    expect(field(render(), "panel-count-0").props.value).toBe(count);
    expect(field(render(), "panel-length-0").props.value).toBe(length);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows field feedback after blur and clears it when corrected", () => {
    enter(render(), "panel-count-0", "1.5");
    expect(field(render(), "panel-count-0").props["aria-invalid"]).toBe(false);
    (field(render(), "panel-count-0").props.onBlur as () => void)();
    expect(field(render(), "panel-count-0").props["aria-invalid"]).toBe(true);
    enter(render(), "panel-count-0", "3"); enter(render(), "panel-length-0", "0.125");
    expect(field(render(), "panel-count-0").props["aria-invalid"]).toBe(false);
    submit(render());
    expect(onSave).toHaveBeenCalledWith([{ panelCount: 3, panelLengthM: 0.125 }], null);
  });

  it("focuses the summary and preserves drafts after a save adapter rejection", () => {
    enter(render(), "panel-count-0", "10"); enter(render(), "panel-length-0", "6");
    onSave.mockReturnValueOnce("Stock changed. Review the order.");
    const targets = setFocusTargets(render());
    submit(render());
    expect(targets.focus).toHaveBeenCalledOnce();
    expect(text(render())).toContain("Stock changed. Review the order.");
    expect(field(render(), "panel-length-0").props.value).toBe("6");
    expect(onClose).not.toHaveBeenCalled();
    enter(render(), "panel-length-0", "4");
    expect(text(render())).not.toContain("Stock changed");
    submit(render());
    expect(onSave).toHaveBeenLastCalledWith([{ panelCount: 10, panelLengthM: 4 }], null);
  });

  it("rejects empty/over-budget groups and focuses their summary", () => {
    click(render(), "Remove length group 1");
    const targets = setFocusTargets(render()); submit(render());
    expect(targets.focus).toHaveBeenCalledOnce(); expect(onSave).not.toHaveBeenCalled();
    for (let i = 0; i < 32; i++) click(render(), "Add length group");
    expect(button(render(), "Add length group").props.disabled).toBe(true);
    click(render(), "Add length group");
    expect(find(render(), (element) => element.props.id === "panel-count-33")).toBeUndefined();
  });

  it("keeps catalog color selectable, and rejects stale or absent selections", () => {
    const props: Partial<Props> = { product: { id: "panel", name: "Woodseries", category: "SPANDREL", unitType: "METER", pricePerMeter: 80,
      canSellDirectly: true, fulfillmentMode: "MADE_TO_ORDER", allowedColors: ["White", "Blue"] }, initialColor: "Old color",
      initialCuts: [{ panelCount: 515, panelLengthM: 0.6 }] };
    const targets = setFocusTargets(render(props)); submit(render(props));
    expect(targets.query).toHaveBeenCalledWith("#panel-color"); expect(onSave).not.toHaveBeenCalled();
    const select = find(render(props), (element) => element.type === Select)!;
    (select.props.onValueChange as (value: string) => void)("Blue"); submit(render(props));
    expect(onSave).toHaveBeenCalledWith([{ panelCount: 515, panelLengthM: 0.6 }], "Blue");
  });

  it("focuses the first count on open and restores the launching button on close", () => {
    const focus = vi.fn();
    vi.stubGlobal("document", { activeElement: { isConnected: true, focus } });
    const tree = render(); const targets = setFocusTargets(tree);
    const content = find(tree, (element) => element.type === DialogContent)!;
    const preventDefault = vi.fn();
    (content.props.onOpenAutoFocus as (event: { preventDefault: () => void }) => void)({ preventDefault });
    expect(targets.query).toHaveBeenCalledWith("input"); expect(targets.focus).toHaveBeenCalledOnce();
    (content.props.onCloseAutoFocus as (event: { preventDefault: () => void }) => void)({ preventDefault });
    expect(focus).toHaveBeenCalledOnce(); expect(preventDefault).toHaveBeenCalledTimes(2);
  });

  it("returns focus to basket items when a color merge removes the launching edit button", () => {
    const focus = vi.fn();
    const querySelector = vi.fn().mockReturnValue({ focus });
    vi.stubGlobal("document", { activeElement: { isConnected: false }, querySelector });
    const content = find(render(), (element) => element.type === DialogContent)!;
    const preventDefault = vi.fn();
    (content.props.onCloseAutoFocus as (event: { preventDefault: () => void }) => void)({ preventDefault });
    expect(querySelector).toHaveBeenCalledWith('[aria-label="Basket items"]');
    expect(focus).toHaveBeenCalledOnce(); expect(preventDefault).toHaveBeenCalledOnce();
  });

  it("allows cancel/Escape dismissal normally and blocks all actions while pending", () => {
    click(render(), "Cancel");
    (find(render(), (element) => element.type === Dialog)!.props.onOpenChange as (open: boolean) => void)(false);
    expect(onClose).toHaveBeenCalledTimes(2);
    const props = { disabled: true, initialCuts: [{ panelCount: 10, panelLengthM: 6 }] };
    const locked = render(props);
    click(locked, "Cancel"); click(locked, "Add length group"); click(locked, "Remove length group 1");
    submit(locked); enter(locked, "panel-count-0", "99");
    (find(locked, (element) => element.type === Dialog)!.props.onOpenChange as (open: boolean) => void)(false);
    expect(onClose).toHaveBeenCalledTimes(2); expect(onSave).not.toHaveBeenCalled();
    expect(find(locked, (element) => element.type === DialogContent)!.props.showCloseButton).toBe(false);
    for (const type of [NumberInput, LengthInput]) expect(find(locked, (element) => element.type === type)!.props.disabled).toBe(true);
    const preventDefault = vi.fn();
    const content = find(locked, (element) => element.type === DialogContent)!;
    for (const handler of ["onEscapeKeyDown", "onInteractOutside"]) (content.props[handler] as (event: { preventDefault: () => void }) => void)({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });
});
