import type { RevenueSeriesPoint } from "@/lib/analytics-types";
import { roundMoney } from "@/lib/sales/money";

export type SalesTrendPoint = {
  key: string;
  label: string;
  previousLabel: string | null;
  current: number;
  previous: number | null;
  periodAmount: number;
};

export function buildCumulativeSalesTrend(
  current: RevenueSeriesPoint[],
  previous: RevenueSeriesPoint[],
): SalesTrendPoint[] {
  let runningCurrent = 0;
  let runningPrevious = 0;

  return current.map((point, index) => {
    const prior = previous[index];
    runningCurrent = roundMoney(runningCurrent + point.revenue);
    if (prior) {
      runningPrevious = roundMoney(runningPrevious + prior.revenue);
    }

    return {
      key: point.key,
      label: point.label,
      previousLabel: prior?.label ?? null,
      current: runningCurrent,
      previous: prior ? runningPrevious : null,
      periodAmount: point.revenue,
    };
  });
}
