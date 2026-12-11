import { isAuthError, requireApiUser } from "@/lib/auth";
import { authJson } from "@/lib/auth/http";
import { providerOperationErrorResponse } from "@/lib/auth/provider-operation-http";
import { listProviderOperations, parseProviderOperationQuery } from "@/lib/auth/provider-operations";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  const viewer = await requireApiUser("OWNER");
  if (isAuthError(viewer)) return viewer;
  try {
    const query = parseProviderOperationQuery(new URL(request.url).searchParams);
    return authJson(await listProviderOperations(prisma, viewer.id, query));
  } catch (error) { return providerOperationErrorResponse(error); }
}
