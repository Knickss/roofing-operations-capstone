import { isAuthError } from "@/lib/auth";
import { authJson, requireSameOrigin } from "@/lib/auth/http";
import { ProviderOperationError } from "@/lib/auth/provider-operation-contract";
import { providerOperationErrorResponse } from "@/lib/auth/provider-operation-http";
import { reviewInterruptedProviderOperation } from "@/lib/auth/provider-operations";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { isAuditObject } from "@/lib/audit/schema";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originFailure = requireSameOrigin(request);
  if (originFailure) return originFailure;
  try {
    const viewer = await requireSecurityActor("OWNER", "MANAGE_ACCOUNT", request);
    if (isAuthError(viewer)) return viewer;
    const body: unknown = await request.json().catch(() => null);
    if (!isAuditObject(body) || Object.keys(body).length !== 1 || body.decision !== "MARK_UNCERTAIN") {
      return providerOperationErrorResponse(new ProviderOperationError("INVALID_INPUT"));
    }
    const operation = await reviewInterruptedProviderOperation(prisma, viewer.id, (await params).id);
    return authJson({ operation, message: "The uncertain outcome is retained. No provider request was sent." });
  } catch (error) { return providerOperationErrorResponse(error); }
}
