import type { FocusEvent, KeyboardEvent } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useChartKeyboardNavigation } from "./chart-keyboard";

const hooks = vi.hoisted(() => ({ activeKey: null as string | null }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: () => [hooks.activeKey, (key: string) => { hooks.activeKey = key; }],
}));

function Chart(keys: string[]) {
  const keyboard = useChartKeyboardNavigation(keys.map(key => ({ key })));
  const buttons: { tabIndex: number; focus: () => void }[] = keys.map((_, index) => ({
    tabIndex: index === keyboard.tabStopIndex ? 0 : -1,
    focus: vi.fn(() => keyboard.onFocus({
      target: buttons[index], currentTarget: { querySelectorAll: () => buttons },
    } as unknown as FocusEvent<HTMLDivElement>)),
  }));
  const press = (key: string, index: number) => {
    const preventDefault = vi.fn();
    keyboard.onKeyDown({
      key, target: buttons[index], currentTarget: { querySelectorAll: () => buttons }, preventDefault,
    } as unknown as KeyboardEvent<HTMLDivElement>);
    return preventDefault;
  };
  return { buttons, press };
}

beforeEach(() => { hooks.activeKey = null; });

it("keeps one tab stop when the focused bucket survives a narrower date range", () => {
  const month = Chart(["Oct 1", "Oct 12", "Oct 13", "Oct 16"]);
  month.press("End", 0);
  const week = Chart(["Oct 12", "Oct 13", "Oct 16"]);
  expect(week.buttons.map(button => button.tabIndex)).toEqual([-1, -1, 0]);
});

it("falls back to the first bucket when the focused date is no longer present", () => {
  Chart(["Oct 1", "Oct 2"]).press("End", 0);
  expect(Chart(["Oct 12", "Oct 13"]).buttons.map(button => button.tabIndex)).toEqual([0, -1]);
});

it("keeps the same focused date when its position changes", () => {
  Chart(["Oct 16"]).buttons[0].focus();
  expect(Chart(["Oct 1", "Oct 12", "Oct 16", "Oct 17"]).buttons.map(button => button.tabIndex)).toEqual([-1, -1, 0, -1]);
});

it("tracks direct focus as well as arrow navigation across unrelated rerenders", () => {
  Chart(["a", "b", "c"]).buttons[1].focus();
  expect(Chart(["a", "b", "c"]).buttons.map(button => button.tabIndex)).toEqual([-1, 0, -1]);
});

it("wraps arrows, supports Home/End, and leaves Tab to the browser", () => {
  let current = Chart(["a", "b", "c"]);
  expect(current.press("ArrowLeft", 0)).toHaveBeenCalledOnce();
  expect(hooks.activeKey).toBe("c");
  current = Chart(["a", "b", "c"]);
  current.press("ArrowRight", 2);
  expect(hooks.activeKey).toBe("a");
  current.press("End", 0);
  expect(hooks.activeKey).toBe("c");
  current.press("Home", 2);
  expect(hooks.activeKey).toBe("a");
  expect(current.press("Tab", 0)).not.toHaveBeenCalled();
  expect(hooks.activeKey).toBe("a");
});

it("handles an empty chart and single bucket without extra tab stops", () => {
  expect(Chart([]).buttons).toEqual([]);
  const single = Chart(["a"]);
  single.press("ArrowRight", 0);
  expect(single.buttons[0].focus).toHaveBeenCalledOnce();
  expect(Chart(["a"]).buttons.map(button => button.tabIndex)).toEqual([0]);
});
