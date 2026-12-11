import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compile } from "@tailwindcss/node";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function properties(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[\da-f]{6}|var\(--[\w-]+\));/g)].map((match) => [match[1], match[2]]),
  );
}

function resolveProperties(properties: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => {
      let resolved = value;
      const references = new Set<string>();

      while (resolved.startsWith("var(")) {
        const reference = resolved.match(/^var\(--([\w-]+)\)$/)?.[1];
        if (!reference || !properties[reference] || references.has(reference)) {
          throw new Error(`Cannot resolve theme variable ${name}: ${resolved}`);
        }
        references.add(reference);
        resolved = properties[reference];
      }

      return [name, resolved];
    }),
  );
}

const light = properties(":root");
const dark = resolveProperties({ ...light, ...properties(".dark") });

it("generates the background utility used by dashboard and analytics skeletons", async () => {
  const compiler = await compile(css, {
    base: fileURLToPath(new URL("../", import.meta.url)),
    onDependency() {},
  });
  const generated = compiler.build(["bg-surface-muted"]);

  expect(generated).toMatch(/\.bg-surface-muted\s*\{\s*background-color:\s*var\(--surface-muted\);/);
  for (const palette of [light, dark]) {
    expect(palette["surface-muted"]).toMatch(/^#[\da-f]{6}$/);
    expect(palette["surface-muted"]).not.toBe(palette.surface);
  }
});

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe.each([ ["light", light], ["dark", dark] ] as const)("%s appearance contrast", (_, palette) => {
  it.each(["canvas", "surface", "surface-subtle", "surface-muted"])("keeps normal text readable on %s", (background) => {
    for (const text of ["ink-strong", "ink-label", "ink-body", "ink-muted", "ink-faint", "brand-text"]) {
      expect(contrast(palette[text], palette[background]), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(["success", "warning", "info", "danger", "violet"])("keeps %s labels readable", (tone) => {
    expect(contrast(palette[tone], palette[`${tone}-soft`])).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps brand actions and summary amounts readable", () => {
    for (const role of ["brand", "summary", "total"]) {
      expect(contrast(palette[`${role}-foreground`], palette[role])).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(palette["brand-foreground"], palette["brand-hover"])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(palette["summary-foreground"], palette["summary-hover"])).toBeGreaterThanOrEqual(4.5);
  });

});

it("distinguishes dark field outlines from their surfaces", () => {
  for (const surface of ["canvas", "surface", "surface-subtle"]) {
    expect(contrast(dark.control, dark[surface])).toBeGreaterThanOrEqual(3);
  }
});

it("keeps dark chart series distinct from the panel background", () => {
  for (const category of ["roofing", "accessories", "hardware", "insulation", "structural", "spandrel", "fallback"]) {
    expect(contrast(dark[`chart-${category}`], dark.surface)).toBeGreaterThanOrEqual(3);
  }
});
