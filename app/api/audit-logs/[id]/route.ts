import { NextResponse } from "next/server";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getAuditLog } from "@/lib/audit/service";
import { auditNoStore, auditReadError } from "@/lib/audit/http";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireApiUser("ADMIN");
  if (isAuthError(viewer)) return auditNoStore(viewer);
  try {
    const { id } = await params;
    const result = await getAuditLog(prisma, viewer.id, id);
    return auditNoStore(result ? NextResponse.json(result, {
      headers: { "X-Account-Id": viewer.id, "X-Account-Role": viewer.role },
    }) : NextResponse.json(
      { error: "Audit event not found.", code: "AUDIT_EVENT_NOT_FOUND" }, { status: 404 },
    ));
  } catch (error) {
    return auditReadError(error);
  }
}
