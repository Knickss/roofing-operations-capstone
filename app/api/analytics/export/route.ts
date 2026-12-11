import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { parseAnalyticsRange } from "@/lib/analytics-dates";
import { exportAnalyticsCsv } from "@/lib/audit/exports";
import { csvExportResponse, csvExportError } from "@/lib/audit/export-http";
import { auditNoStore } from "@/lib/audit/http";

export async function GET(request: Request) {
  const actor = await requireSecurityActor("ADMIN", "EXPORT", request);
  if (isAuthError(actor)) return auditNoStore(actor);
  try {
    const range = parseAnalyticsRange(new URL(request.url).searchParams);
    const response = csvExportResponse(await exportAnalyticsCsv(prisma, actor.id, range, request));
    response.headers.set("X-Account-Id", actor.id);
    response.headers.set("X-Account-Role", actor.role);
    return response;
  } catch (error) {
    return csvExportError(error);
  }
}
