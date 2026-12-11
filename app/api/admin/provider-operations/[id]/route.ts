import { isAuthError, requireApiUser } from "@/lib/auth";
import { authJson } from "@/lib/auth/http";
import { ProviderOperationError } from "@/lib/auth/provider-operation-contract";
import { providerOperationErrorResponse } from "@/lib/auth/provider-operation-http";
import { getProviderOperation } from "@/lib/auth/provider-operations";
import { prisma } from "@/lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireApiUser("OWNER");
  if (isAuthError(viewer)) return viewer;
  try {
    const operation = await getProviderOperation(prisma, viewer.id, (await params).id);
    return operation ? authJson({ operation }) : providerOperationErrorResponse(new ProviderOperationError("NOT_FOUND"));
  } catch (error) { return providerOperationErrorResponse(error); }
}
