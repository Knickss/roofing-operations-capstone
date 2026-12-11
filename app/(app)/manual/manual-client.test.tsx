import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { ManualClient } from "./manual-client";
import type { GuideId } from "@/lib/manual";

const hooks = vi.hoisted(() => ({
  state: [] as unknown[], refs: [] as { current: unknown }[], effects: [] as (() => void)[],
  stateIndex: 0, refIndex: 0, push: vi.fn(), focus: vi.fn(), writeText: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: hooks.push }) }));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState<T>(initial: T) {
    const index = hooks.stateIndex++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (value: T) => { hooks.state[index] = value; }];
  },
  useRef<T>(initial: T) {
    const index = hooks.refIndex++;
    if (index >= hooks.refs.length) hooks.refs[index] = { current: initial };
    return hooks.refs[index];
  },
  useEffect(effect: () => void) { hooks.effects.push(effect); },
}));

type Element = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const match = find(child, predicate); if (match) return match; }
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return predicate(node) ? node : find(node.props.children as ReactNode, predicate);
}
function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
}
function render(guideId: GuideId = "getting-started") {
  hooks.stateIndex = 0; hooks.refIndex = 0; hooks.effects = [];
  const tree = ManualClient({ guideId });
  const heading = find(tree, (item) => item.props.id === "manual-article-heading")!;
  (heading.props.ref as { current: unknown }).current = { focus: hooks.focus };
  for (const effect of hooks.effects) effect();
  return tree;
}
function button(tree: ReactNode, label: string) {
  return find(tree, (item) => item.type === Button && text(item.props.children as ReactNode) === label)!;
}
function search(query: string, guideId?: GuideId) {
  const input = find(render(guideId), (item) => item.props.id === "manual-search")!;
  (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: query } });
  return render(guideId);
}

beforeEach(() => {
  hooks.state = []; hooks.refs = []; hooks.effects = [];
  hooks.push.mockReset(); hooks.focus.mockReset(); hooks.writeText.mockReset();
  vi.stubGlobal("window", { location: { origin: "http://local" } });
  vi.stubGlobal("navigator", { clipboard: { writeText: hooks.writeText } });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("manual reading controls", () => {
  it("retains the article and selected mobile option when search has no matches, then clears search", () => {
    const tree = search("no-such-task", "roofing-sheets");
    expect(text(tree)).toContain("0 guides found");
    expect(text(tree)).toContain("No guides match your search. Your current guide stays open.");
    expect(text(find(tree, (item) => item.type === "article"))).toContain("Enter roofing sheet groups and cut lengths");
    const selector = find(tree, (item) => item.props.id === "manual-guide")!;
    expect(selector.props.value).toBe("roofing-sheets");
    expect(find(selector, (item) => item.type === "option")?.props.value).toBe("roofing-sheets");
    (button(tree, "Show all guides").props.onClick as () => void)();
    expect(text(render("roofing-sheets"))).toContain("16 guides available");
  });

  it("focuses the article after topic navigation, including Back/Forward, without moving focus during search", () => {
    render(); expect(hooks.focus).not.toHaveBeenCalled();
    search("stock"); expect(hooks.focus).not.toHaveBeenCalled();
    render("adjust-stock"); expect(hooks.focus).toHaveBeenCalledTimes(1);
    render(); expect(hooks.focus).toHaveBeenCalledTimes(2);
    render("adjust-stock"); expect(hooks.focus).toHaveBeenCalledTimes(3);
  });

  it("uses a topic URL for mobile selection while keeping the filter", () => {
    const tree = search("roof");
    const selector = find(tree, (item) => item.props.id === "manual-guide")!;
    (selector.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: "roofing-sheets" } });
    expect(hooks.push).toHaveBeenCalledWith("/manual?topic=roofing-sheets", { scroll: false });
    expect(find(render("roofing-sheets"), (item) => item.props.id === "manual-search")?.props.value).toBe("roof");
  });

  it("copies only the selected topic URL and announces success", async () => {
    hooks.writeText.mockResolvedValue(undefined);
    await (button(render("adjust-stock"), "Copy guide link").props.onClick as () => Promise<void>)();
    await vi.waitFor(() => expect(text(render("adjust-stock"))).toContain("Guide link copied."));
    expect(hooks.writeText).toHaveBeenCalledExactlyOnceWith("http://local/manual?topic=adjust-stock");
    expect(text(render("roofing-sheets"))).not.toContain("Guide link copied.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["denied", "unavailable"])("keeps reading available if the clipboard is %s", async (failure) => {
    if (failure === "denied") hooks.writeText.mockRejectedValue(new Error("Permission denied"));
    else vi.stubGlobal("navigator", {});
    await (button(render("adjust-stock"), "Copy guide link").props.onClick as () => Promise<void>)();
    await vi.waitFor(() => expect(text(render("adjust-stock"))).toContain("Could not copy the link."));
    expect(text(render("adjust-stock"))).toContain("Steps");
    expect(fetch).not.toHaveBeenCalled();
  });
});
