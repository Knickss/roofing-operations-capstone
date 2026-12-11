import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { parseSalesHistoryQuery, SalesHistoryQueryError } from "@/lib/sales/history-query";
import { exportSalesCsv } from "@/lib/audit/exports";
import { csvExportResponse, csvExportError } from "@/lib/audit/export-http";
import { auditNoStore } from "@/lib/audit/http";

export async function GET(request: Request) {
  const actor = await requireSecurityActor("ADMIN", "EXPORT", request);
  if (isAuthError(actor)) return auditNoStore(actor);

  try {
    const params = new URL(request.url).searchParams;
    for (const key of params.keys()) {
      if (!["from", "to", "q", "paymentMethod", "fulfillment", "source", "status", "page", "pageSize"].includes(key) || params.getAll(key).length !== 1) {
        throw new SalesHistoryQueryError("Unsupported or repeated sales export filter.");
      }
    }
    const query = parseSalesHistoryQuery(params);
    if (/[\u0000-\u001f\u007f]/u.test(params.get("q") ?? "")) throw new SalesHistoryQueryError("Search cannot contain control characters.");
    const response = csvExportResponse(await exportSalesCsv(prisma, actor.id, query, request));
    response.headers.set("X-Account-Id", actor.id);
    response.headers.set("X-Account-Role", actor.role);
    return response;
  } catch (error) {
    return csvExportError(error);
  }
}
