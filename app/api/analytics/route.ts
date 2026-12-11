import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import {
  buildAnalyticsResponse,
  buildMonthlyTransactionSeries,
  loadCollections,
  loadMonthlySaleDates,
  loadSales,
} from "@/lib/analytics-server";
import {
  AnalyticsRangeError,
  parseAnalyticsRange,
  previousEqualRange,
} from "@/lib/analytics-dates";

export async function GET(request: Request) {
  const auth = await requireApiUser("ADMIN");
  if (isAuthError(auth)) return auth;

  try {
    const { from, to } = parseAnalyticsRange(new URL(request.url).searchParams);

    const previous = previousEqualRange(from, to);
    const [year, month] = to.slice(0, 7).split("-").map(Number);
    const monthlyFrom = new Date(Date.UTC(year, month - 6, 1))
      .toISOString()
      .slice(0, 10);

    const [
      currentSales,
      previousSales,
      currentCollections,
      previousCollections,
      monthlySaleDates,
    ] = await Promise.all([
      loadSales(from, to),
      loadSales(previous.from, previous.to),
      loadCollections(from, to),
      loadCollections(previous.from, previous.to),
      loadMonthlySaleDates(monthlyFrom, to),
    ]);

    const payload = buildAnalyticsResponse({
      from,
      to,
      currentSales,
      previousSales,
      currentCollections,
      previousCollections,
    });

    payload.monthlyTransactions = buildMonthlyTransactionSeries(
      monthlySaleDates,
      monthlyFrom,
      to,
    );

    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    if (error instanceof AnalyticsRangeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Failed to compute sales analytics:", error);
    return NextResponse.json(
      { error: "Failed to compute sales analytics." },
      { status: 500 },
    );
  }
}
