export type DataRevealKind = "fade" | "bar" | "bars" | "plot" | "pie";

/** Browser-driven motion only: no frame callbacks, chart layout, or React updates. */
export function animateDataReveal(element: HTMLElement, kind: DataRevealKind) {
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
  const sidebarGap = document.querySelector('[data-slot="sidebar-gap"]');
  // Plain comparison/product fills have no tooltip to interrupt on hover.
  const hoverable = kind !== "bar";
  const blocked = () => preference.matches ||
    sidebarGap?.getAnimations().some(animation => animation.playState === "running") ||
    (hoverable && element.matches(":hover")) || element.contains(document.activeElement);
  element.dataset.revealKind = kind;
  element.dataset.revealState = "complete";
  if (!element.animate || blocked()) {
    return;
  }

  const selected = Array.from(element.querySelectorAll<Element>("[data-reveal-target]"));
  const targets = selected.length ? selected : [element];
  const radial = kind === "pie" && typeof CSS !== "undefined" && "registerProperty" in CSS &&
    CSS.supports("mask-image", "conic-gradient(#000, transparent)");
  const frames: Keyframe[] = kind === "bar" || kind === "plot"
    ? [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }]
    : kind === "bars"
      ? [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }]
      : radial
        ? [{ "--chart-reveal-angle": "0deg" }, { "--chart-reveal-angle": "360deg" }]
        : [{ opacity: 0 }, { opacity: 1 }];
  const animations: Animation[] = [];
  let observer: IntersectionObserver | undefined;
  let active = true;
  let remaining = targets.length;

  function finish() {
    if (!active) return;
    active = false;
    observer?.disconnect();
    preference.removeEventListener("change", finish);
    window.removeEventListener("resize", finish);
    document.removeEventListener("transitionrun", onTransition);
    element.removeEventListener("pointerenter", finish);
    element.removeEventListener("pointerdown", finish);
    element.removeEventListener("focusin", finish);
    element.removeEventListener("keydown", finish);
    element.dataset.revealState = "complete";
    for (const animation of animations) {
      animation.onfinish = null;
      animation.oncancel = null;
      animation.cancel();
    }
  }
  function onTransition(event: Event) {
    if (event.target === sidebarGap) finish();
  }
  function play() {
    if (!active) return;
    if (blocked()) { finish(); return; }
    observer?.disconnect();
    element.dataset.revealState = "running";
    animations.forEach(animation => animation.play());
  }

  element.dataset.revealState = "pending";
  // Prepare the first frame before paint, including charts initially below the fold.
  // Without JS/animation support the underlying styles always show the final data.
  try {
    for (const target of targets) {
      const animation = target.animate(frames, {
        duration: kind === "fade" ? 250 : 500,
        easing: radial ? "linear" : "cubic-bezier(0.2, 0, 0, 1)",
        fill: "both",
      });
      animations.push(animation);
      animation.pause();
      animation.currentTime = 0;
      animation.onfinish = () => { if (--remaining === 0) finish(); };
      animation.oncancel = finish;
    }
  } catch {
    finish();
    return;
  }
  preference.addEventListener("change", finish);
  window.addEventListener("resize", finish);
  document.addEventListener("transitionrun", onTransition);
  if (hoverable) element.addEventListener("pointerenter", finish);
  element.addEventListener("pointerdown", finish);
  element.addEventListener("focusin", finish);
  element.addEventListener("keydown", finish);
  if (typeof IntersectionObserver === "undefined") {
    play();
  } else {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.15)) play();
    }, { threshold: 0.15 });
    observer.observe(element);
  }
  return finish;
}
