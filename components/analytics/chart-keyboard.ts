"use client";

import { useState, type FocusEvent, type KeyboardEvent } from "react";

/** Keep React's tab-stop props in sync with focus when bucket keys are reused. */
export function useChartKeyboardNavigation(points: readonly { key: string }[]) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const tabStopIndex = Math.max(0, points.findIndex(point => point.key === activeKey));

  function onFocus(event: FocusEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    const target: EventTarget = event.target;
    const index = buttons.findIndex(button => button === target);
    if (index >= 0) setActiveKey(points[index].key);
  }

  return { tabStopIndex, onFocus, onKeyDown: handleChartKeyDown };
}

/** Treat chart buckets as one tab stop, with arrow-key access to every value. */
export function handleChartKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
    : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  buttons[index].tabIndex = -1;
  buttons[next].tabIndex = 0;
  buttons[next].focus();
}
