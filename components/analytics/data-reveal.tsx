"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { animateDataReveal, type DataRevealKind } from "@/lib/ui-motion";

export function DataReveal({
  signature,
  kind = "fade",
  ...props
}: ComponentProps<"div"> & { signature: string; kind?: DataRevealKind }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) return animateDataReveal(ref.current, kind);
  }, [signature, kind]);
  return <div ref={ref} data-reveal-kind={kind} {...props} />;
}
