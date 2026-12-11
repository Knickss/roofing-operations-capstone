import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { animateDataReveal } from "./ui-motion";

class Preference extends EventTarget { matches = false; }
class NativeAnimation {
  currentTime = 0;
  onfinish: (() => void) | null = null;
  oncancel: (() => void) | null = null;
  pause = vi.fn();
  play = vi.fn();
  cancel = vi.fn(() => this.oncancel?.());
  complete() { this.onfinish?.(); }
}
class MotionElement extends EventTarget {
  dataset: Record<string, string> = {};
  animations: NativeAnimation[] = [];
  matches = vi.fn(() => false);
  contains = vi.fn(() => false);
  querySelectorAll = vi.fn((): MotionElement[] => []);
  animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => NativeAnimation>(() => {
    const animation = new NativeAnimation();
    this.animations.push(animation);
    return animation;
  });
}
class VisibilityObserver {
  static instances: VisibilityObserver[] = [];
  observe = vi.fn();
  disconnect = vi.fn();
  constructor(private callback: IntersectionObserverCallback) { VisibilityObserver.instances.push(this); }
  emit(visible: boolean) {
    this.callback([{ isIntersecting: visible, intersectionRatio: visible ? 1 : 0 }] as IntersectionObserverEntry[], this as unknown as IntersectionObserver);
  }
}

let preference: Preference;
let viewport: EventTarget;
let documentEvents: EventTarget;
let element: MotionElement;
const getAnimations = vi.fn((): { playState: string }[] => []);
const gap = { getAnimations };
const reveal = (kind: Parameters<typeof animateDataReveal>[1] = "bar") => animateDataReveal(element as unknown as HTMLElement, kind);
const observer = () => VisibilityObserver.instances.at(-1)!;

beforeEach(() => {
  preference = new Preference();
  viewport = new EventTarget();
  documentEvents = new EventTarget();
  element = new MotionElement();
  VisibilityObserver.instances = [];
  getAnimations.mockReset().mockReturnValue([]);
  vi.stubGlobal("window", Object.assign(viewport, { matchMedia: () => preference }));
  vi.stubGlobal("document", Object.assign(documentEvents, { querySelector: () => gap, activeElement: null }));
  vi.stubGlobal("CSS", { registerProperty: vi.fn(), supports: () => true });
  vi.stubGlobal("IntersectionObserver", VisibilityObserver);
});
afterEach(() => vi.unstubAllGlobals());

it("shows final data immediately when reduced motion is enabled", () => {
  preference.matches = true;
  expect(reveal()).toBeUndefined();
  expect(element.animate).not.toHaveBeenCalled();
  expect(element.dataset.revealState).toBe("complete");
});

it("skips reveals during sidebar resizing", () => {
  getAnimations.mockReturnValue([{ playState: "running" }]);
  reveal();
  expect(element.animate).not.toHaveBeenCalled();
});

it("keeps inspected or keyboard-focused charts readable when data changes", () => {
  element.matches.mockReturnValueOnce(true);
  reveal("plot");
  element.contains.mockReturnValueOnce(true);
  reveal("plot");
  expect(element.animate).not.toHaveBeenCalled();
});

it("waits at the initial frame until an offscreen chart enters view", () => {
  reveal();
  const animation = element.animations[0];
  expect(animation.pause).toHaveBeenCalledOnce();
  expect(animation.currentTime).toBe(0);
  expect(animation.play).not.toHaveBeenCalled();
  expect(element.dataset.revealState).toBe("pending");
  observer().emit(false);
  expect(animation.play).not.toHaveBeenCalled();
  observer().emit(true);
  expect(animation.play).toHaveBeenCalledOnce();
  expect(element.dataset.revealState).toBe("running");
});

it("does not replay completed reveals when scrolling back into view", () => {
  reveal();
  observer().emit(true);
  element.animations[0].complete();
  observer().emit(false);
  observer().emit(true);
  expect(element.animations[0].play).toHaveBeenCalledOnce();
  expect(element.dataset.revealState).toBe("complete");
});

it("finishes all fills together and releases native animation effects", () => {
  const fills = [new MotionElement(), new MotionElement()];
  element.querySelectorAll.mockReturnValue(fills);
  reveal();
  observer().emit(true);
  expect(element.animate).not.toHaveBeenCalled();
  expect(fills.every(fill => fill.animations[0].play.mock.calls.length === 1)).toBe(true);
  fills[0].animations[0].complete();
  expect(element.dataset.revealState).toBe("running");
  fills[1].animations[0].complete();
  expect(element.dataset.revealState).toBe("complete");
  expect(fills.every(fill => fill.animations[0].cancel.mock.calls.length === 1)).toBe(true);
});

it.each(["pointerenter", "pointerdown", "focusin", "keydown"])("finishes immediately on %s so interaction uses the final chart", event => {
  reveal("plot");
  observer().emit(true);
  element.dispatchEvent(new Event(event));
  expect(element.animations[0].cancel).toHaveBeenCalledOnce();
  expect(element.dataset.revealState).toBe("complete");
});

it("lets passive product fills reveal when scrolling under the pointer", () => {
  element.matches.mockReturnValue(true);
  reveal("bar");
  observer().emit(true);
  element.dispatchEvent(new Event("pointerenter"));
  expect(element.animations[0].play).toHaveBeenCalledOnce();
  expect(element.dataset.revealState).toBe("running");
});

it("finishes a pending reveal if resizing starts before it enters view", () => {
  reveal();
  viewport.dispatchEvent(new Event("resize"));
  observer().emit(true);
  expect(element.animations[0].play).not.toHaveBeenCalled();
  expect(element.dataset.revealState).toBe("complete");
});

it("ignores unrelated transitions and finishes on the sidebar's transition", () => {
  reveal();
  documentEvents.dispatchEvent(new Event("transitionrun"));
  expect(element.animations[0].cancel).not.toHaveBeenCalled();
  const transition = new Event("transitionrun");
  Object.defineProperty(transition, "target", { value: gap });
  documentEvents.dispatchEvent(transition);
  expect(element.animations[0].cancel).toHaveBeenCalledOnce();
});

it("rechecks resize and accessibility preferences when visibility changes", () => {
  reveal();
  getAnimations.mockReturnValue([{ playState: "running" }]);
  observer().emit(true);
  expect(element.animations[0].play).not.toHaveBeenCalled();
  expect(element.dataset.revealState).toBe("complete");
});

it("finishes when reduced motion is enabled midway through a reveal", () => {
  reveal();
  observer().emit(true);
  preference.matches = true;
  preference.dispatchEvent(new Event("change"));
  expect(element.animations[0].cancel).toHaveBeenCalledOnce();
  expect(element.dataset.revealState).toBe("complete");
});

it("disposes stale range reveals and ignores their late visibility callbacks", () => {
  const cleanup = reveal();
  const stale = observer();
  cleanup?.();
  reveal();
  stale.emit(true);
  expect(element.animations[0].play).not.toHaveBeenCalled();
  expect(element.animations[1].play).not.toHaveBeenCalled();
  observer().emit(true);
  expect(element.animations[1].play).toHaveBeenCalledOnce();
});

it("cleans up listeners and observers exactly once on unmount", () => {
  const cleanup = reveal();
  cleanup?.(); cleanup?.();
  viewport.dispatchEvent(new Event("resize"));
  preference.dispatchEvent(new Event("change"));
  element.dispatchEvent(new Event("focusin"));
  expect(element.animations[0].cancel).toHaveBeenCalledOnce();
  expect(observer().disconnect).toHaveBeenCalledOnce();
});

it("removes listeners when animation finishes naturally", () => {
  reveal();
  observer().emit(true);
  element.animations[0].complete();
  viewport.dispatchEvent(new Event("resize"));
  expect(element.animations[0].cancel).toHaveBeenCalledOnce();
});

it("animates the pie's reveal angle instead of its slice geometry", () => {
  reveal("pie");
  expect(element.animate.mock.calls[0][0]).toEqual([
    { "--chart-reveal-angle": "0deg" }, { "--chart-reveal-angle": "360deg" },
  ]);
  expect(element.animate.mock.calls[0][1].easing).toBe("linear");
});

it.each(["bar", "bars", "plot"] as const)("uses only a transform for %s reveals", kind => {
  reveal(kind);
  const frames = element.animate.mock.calls[0][0];
  expect(frames.every(frame => Object.keys(frame).every(key => key === "transform"))).toBe(true);
});

it("uses an opacity fallback when typed custom properties are unsupported", () => {
  vi.stubGlobal("CSS", undefined);
  reveal("pie");
  expect(element.animate.mock.calls[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
});

it("uses an opacity fallback when conic masks are unsupported", () => {
  vi.stubGlobal("CSS", { registerProperty: vi.fn(), supports: () => false });
  reveal("pie");
  expect(element.animate.mock.calls[0][0]).toEqual([{ opacity: 0 }, { opacity: 1 }]);
});

it("plays immediately without an intersection observer", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  reveal();
  expect(element.animations[0].play).toHaveBeenCalledOnce();
});

it("remains readable without the Web Animations API", () => {
  Object.defineProperty(element, "animate", { value: undefined });
  expect(reveal()).toBeUndefined();
  expect(element.dataset.revealState).toBe("complete");
});

it("restores the final chart if native animation creation fails", () => {
  element.animate.mockImplementation(() => { throw new Error("Unsupported animation"); });
  reveal();
  expect(element.dataset.revealState).toBe("complete");
});

