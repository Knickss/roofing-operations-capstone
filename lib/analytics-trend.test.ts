import { describe, expect, it } from "vitest";
import type { RevenueSeriesPoint } from "./analytics-types";
import { buildCumulativeSalesTrend } from "./analytics-trend";

function point(
  overrides: Partial<RevenueSeriesPoint> & Pick<RevenueSeriesPoint, "key">,
): RevenueSeriesPoint {
  return {
    label: overrides.label ?? overrides.key,
    revenue: 0,
    transactionCount: 0,
    ...overrides,
  };
}

describe("buildCumulativeSalesTrend", () => {
  it("accumulates running totals for the current and previous periods", () => {
    const trend = buildCumulativeSalesTrend(
      [
        point({ key: "2026-09-01", label: "Sep 1", revenue: 100_000 }),
        point({ key: "2026-09-02", label: "Sep 2", revenue: 50_000.555 }),
        point({ key: "2026-09-03", label: "Sep 3", revenue: 0 }),
      ],
      [
        point({ key: "2026-08-08", label: "Aug 8", revenue: 10_000 }),
        point({ key: "2026-08-09", label: "Aug 9", revenue: 20_000 }),
        point({ key: "2026-08-10", label: "Aug 10", revenue: 30_000 }),
      ],
    );

    expect(trend).toEqual([
      {
        key: "2026-09-01",
        label: "Sep 1",
        previousLabel: "Aug 8",
        current: 100_000,
        previous: 10_000,
        periodAmount: 100_000,
      },
      {
        key: "2026-09-02",
        label: "Sep 2",
        previousLabel: "Aug 9",
        current: 150_000.56,
        previous: 30_000,
        periodAmount: 50_000.555,
      },
      {
        key: "2026-09-03",
        label: "Sep 3",
        previousLabel: "Aug 10",
        current: 150_000.56,
        previous: 60_000,
        periodAmount: 0,
      },
    ]);
  });

  it("leaves previous null when the previous series is shorter", () => {
    const trend = buildCumulativeSalesTrend(
      [
        point({ key: "a", label: "A", revenue: 10 }),
        point({ key: "b", label: "B", revenue: 5 }),
        point({ key: "c", label: "C", revenue: 1 }),
      ],
      [
        point({ key: "x", label: "X", revenue: 8 }),
        point({ key: "y", label: "Y", revenue: 2 }),
      ],
    );

    expect(trend.map((entry) => entry.previous)).toEqual([8, 10, null]);
    expect(trend[2]).toMatchObject({
      previousLabel: null,
      current: 16,
      periodAmount: 1,
    });
  });

  it("returns an empty series when the current period has no buckets", () => {
    expect(buildCumulativeSalesTrend([], [])).toEqual([]);
    expect(
      buildCumulativeSalesTrend([], [point({ key: "x", revenue: 40 })]),
    ).toEqual([]);
  });
});
