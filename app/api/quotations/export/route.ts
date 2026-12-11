import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { parseQuotationExportQuery } from "@/lib/quotations/export-query";
import { exportQuotationsCsv } from "@/lib/audit/exports";
import { csvExportResponse, csvExportError } from "@/lib/audit/export-http";
import { auditNoStore } from "@/lib/audit/http";

export async function GET(request: Request) {
  const actor = await requireSecurityActor(undefined, "EXPORT", request);
  if (isAuthError(actor)) return auditNoStore(actor);
  try {
    const query = parseQuotationExportQuery(new URL(request.url).searchParams);
    const response = csvExportResponse(await exportQuotationsCsv(prisma, actor.id, query, request));
    response.headers.set("X-Account-Id", actor.id);
    response.headers.set("X-Account-Role", actor.role);
    return response;
  } catch (error) {
    return csvExportError(error);
  }
}
