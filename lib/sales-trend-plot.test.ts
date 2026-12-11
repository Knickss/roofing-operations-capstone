import { describe, expect, it } from "vitest";
import type { SalesTrendPoint } from "./analytics-trend";
import { buildSalesTrendPlot, salesTrendLabelIndices, TREND_PLOT_SIZE } from "./sales-trend-plot";

const point = (current: number, previous: number | null = null): SalesTrendPoint => ({
  key: String(current), label: String(current), current, previous, periodAmount: current,
  previousLabel: previous === null ? null : String(previous),
});

describe("sales trend plot", () => {
  it("preserves the zero baseline and proportional values on one shared scale", () => {
    const plot = buildSalesTrendPlot([point(0), point(200), point(400)]);
    expect(plot.maximum).toBe(400);
    expect(plot.coordinates.map(({ x, y }) => [x, y])).toEqual([[0, 1000], [500, 500], [1000, 0]]);
    expect(plot.currentLine).toBe("M0,1000 L500,500 L1000,0");
    expect(plot.currentArea).toBe("M0,1000 L500,500 L1000,0 L1000,1000 L0,1000 Z");
    expect(plot.ticks.map(tick => tick.value)).toEqual([0, 100, 200, 300, 400]);
  });

  it("includes a larger previous period in the domain", () => {
    const plot = buildSalesTrendPlot([point(100, 200), point(200, 1000)]);
    expect(plot.maximum).toBeGreaterThanOrEqual(1000);
    expect(plot.coordinates[0].previousY).toBeLessThan(plot.coordinates[0].y);
    expect(plot.coordinates[1].previousY).toBeGreaterThanOrEqual(0);
  });

  it("leaves gaps where previous-period data is absent rather than drawing invented zeroes", () => {
    const plot = buildSalesTrendPlot([point(100, 100), point(200), point(300, 300)]);
    expect(plot.coordinates[1].previousY).toBeNull();
    expect(plot.previousLine.match(/M/g)).toHaveLength(2);
    expect(plot.previousLine).not.toContain("L");
  });

  it("handles empty, zero-only and single-bucket periods without invalid coordinates", () => {
    expect(buildSalesTrendPlot([]).currentArea).toBe("");
    const zero = buildSalesTrendPlot([point(0, 0)]);
    expect(zero.coordinates).toEqual([{ x: TREND_PLOT_SIZE / 2, y: TREND_PLOT_SIZE, previousY: TREND_PLOT_SIZE }]);
    expect(zero.maximum).toBeGreaterThan(0);
    expect(zero.currentLine).not.toMatch(/NaN|Infinity/);
  });

  it.each([0.01, 0.03, 1.2, 581794.91, 979971.94, 1000000000])("keeps five finite ticks and covers a maximum of %s", value => {
    const plot = buildSalesTrendPlot([point(value)]);
    expect(plot.maximum).toBeGreaterThanOrEqual(value);
    expect(plot.ticks).toHaveLength(5);
    expect(plot.ticks.every(tick => Number.isFinite(tick.value))).toBe(true);
    expect(plot.coordinates[0].y).toBeGreaterThanOrEqual(0);
    expect(plot.coordinates[0].y).toBeLessThanOrEqual(TREND_PLOT_SIZE);
  });

  it("keeps first, middle and last dates visible as label density changes", () => {
    for (let length = 1; length <= 366; length++) {
      const compact = salesTrendLabelIndices(length, 3);
      const wide = salesTrendLabelIndices(length, 5);
      expect(wide[0]).toBe(0);
      expect(wide.at(-1)).toBe(length - 1);
      expect(new Set(wide).size).toBe(wide.length);
      expect(compact.every(index => wide.includes(index))).toBe(true);
    }
    expect(salesTrendLabelIndices(0, 5)).toEqual([]);
  });
});
