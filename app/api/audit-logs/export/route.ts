import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { prisma } from "@/lib/prisma";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { exportAuditCsv } from "@/lib/audit/exports";
import { csvExportResponse, csvExportError } from "@/lib/audit/export-http";
import { auditNoStore } from "@/lib/audit/http";

export async function GET(request: Request) {
  const actor = await requireSecurityActor("ADMIN", "EXPORT", request);
  if (isAuthError(actor)) return auditNoStore(actor);
  try {
    const response = csvExportResponse(await exportAuditCsv(prisma, actor.id, parseAuditLogQuery(new URL(request.url).searchParams), request));
    response.headers.set("X-Account-Id", actor.id);
    response.headers.set("X-Account-Role", actor.role);
    return response;
  }
  catch (error) { return csvExportError(error); }
}
