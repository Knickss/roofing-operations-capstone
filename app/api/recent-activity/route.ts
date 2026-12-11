import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { auditDatabaseNotReadyResponse, auditNoStore } from "@/lib/audit/http";
import { parseRecentActivityCategory, RecentActivityAccessError, RecentActivityQueryError } from "@/lib/recent-activity/policy";
import { listRecentActivity } from "@/lib/recent-activity/service";

export async function GET(request: Request) {
  const viewer = await requireApiUser();
  if (isAuthError(viewer)) return auditNoStore(viewer);
  try {
    const category = parseRecentActivityCategory(new URL(request.url).searchParams);
    const result = await listRecentActivity(prisma, viewer.id, category);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RecentActivityQueryError || error instanceof RecentActivityAccessError) {
      return auditNoStore(NextResponse.json({ error: error.message }, { status: error.status }));
    }
    const unavailable = auditDatabaseNotReadyResponse(error);
    if (unavailable) return unavailable;
    console.error("Could not load recent activity.");
    return auditNoStore(NextResponse.json({ error: "Could not load recent activity. Please try again." }, { status: 503 }));
  }
}
