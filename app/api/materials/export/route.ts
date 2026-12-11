import { isAuthError } from "@/lib/auth";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { prisma } from "@/lib/prisma";
import { parseInventoryExportQuery } from "@/lib/catalog/export-query";
import { exportInventoryCsv } from "@/lib/audit/exports";
import { csvExportResponse, csvExportError } from "@/lib/audit/export-http";
import { auditNoStore } from "@/lib/audit/http";

export async function GET(request: Request) {
  const actor = await requireSecurityActor(undefined, "EXPORT", request);
  if (isAuthError(actor)) return auditNoStore(actor);
  try { return csvExportResponse(await exportInventoryCsv(prisma, actor.id, parseInventoryExportQuery(new URL(request.url).searchParams), request)); }
  catch (error) { return csvExportError(error); }
}
