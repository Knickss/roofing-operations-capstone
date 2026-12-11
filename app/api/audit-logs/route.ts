import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { parseAuditLogQuery } from "@/lib/audit/query";
import { listAuditLogs } from "@/lib/audit/service";
import { auditNoStore, auditReadError } from "@/lib/audit/http";

export async function GET(request: Request) {
  const viewer = await requireApiUser("ADMIN");
  if (isAuthError(viewer)) return auditNoStore(viewer);
  try {
    const query = parseAuditLogQuery(new URL(request.url).searchParams);
    return auditNoStore(NextResponse.json(await listAuditLogs(prisma, viewer.id, query), {
      headers: { "X-Account-Id": viewer.id, "X-Account-Role": viewer.role },
    }));
  } catch (error) {
    return auditReadError(error);
  }
}
