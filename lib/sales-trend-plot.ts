import type { SalesTrendPoint } from "@/lib/analytics-trend";

export const TREND_PLOT_SIZE = 1000;

/** Data coordinates only: container dimensions never enter the chart geometry. */
export function buildSalesTrendPlot(points: readonly SalesTrendPoint[]) {
  const largest = points.reduce((max, point) => Math.max(max, point.current, point.previous ?? 0), 0);
  const roughStep = Math.max(largest, 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .find(value => value * magnitude >= roughStep)! * magnitude;
  const maximum = step * 4;
  const coordinates = points.map((point, index) => ({
    x: points.length === 1 ? TREND_PLOT_SIZE / 2 : index / (points.length - 1) * TREND_PLOT_SIZE,
    y: (1 - point.current / maximum) * TREND_PLOT_SIZE,
    previousY: point.previous === null ? null : (1 - point.previous / maximum) * TREND_PLOT_SIZE,
  }));
  const number = (value: number) => Number(value.toFixed(3));
  const currentLine = coordinates.map((point, index) => `${index === 0 ? "M" : "L"}${number(point.x)},${number(point.y)}`).join(" ");
  let connected = false;
  const previousLine = coordinates.map(point => {
    if (point.previousY === null) { connected = false; return ""; }
    const command = connected ? "L" : "M";
    connected = true;
    return `${command}${number(point.x)},${number(point.previousY)}`;
  }).filter(Boolean).join(" ");
  const currentArea = coordinates.length
    ? `${currentLine} L${number(coordinates.at(-1)!.x)},${TREND_PLOT_SIZE} L${number(coordinates[0].x)},${TREND_PLOT_SIZE} Z`
    : "";
  const ticks = Array.from({ length: 5 }, (_, index) => ({
    value: Number((index * step).toPrecision(12)),
    y: TREND_PLOT_SIZE * (1 - index / 4),
  }));
  return { coordinates, currentLine, currentArea, previousLine, maximum, ticks };
}

export function salesTrendLabelIndices(length: number, limit: number): number[] {
  const count = Math.min(length, limit);
  if (count <= 0) return [];
  if (count === 1) return [0];
  return Array.from({ length: count }, (_, index) => Math.round(index * (length - 1) / (count - 1)));
}
