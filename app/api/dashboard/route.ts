import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { loadDashboardSummary } from "@/lib/dashboard-server";

export async function GET() {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const payload = await loadDashboardSummary({
      now: new Date(),
    });
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error("Failed to load dashboard summary:", error);
    return NextResponse.json(
      { error: "Failed to load dashboard." },
      { status: 500 },
    );
  }
}
