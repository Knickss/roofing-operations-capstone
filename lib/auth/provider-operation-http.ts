import "server-only";
import { authJson } from "./http";
import { ProviderOperationError } from "./provider-operation-contract";

export function providerOperationErrorResponse(error: unknown) {
  if (error instanceof ProviderOperationError) {
    if (error.code === "ACCESS_DENIED") return authJson({ error: "Owner access required." }, { status: 403 });
    if (error.code === "NOT_FOUND") return authJson({ error: "Provider operation not found." }, { status: 404 });
    if (error.code === "INVALID_INPUT") return authJson({ error: "Invalid provider operation request." }, { status: 400 });
    return authJson({ error: "This operation already has a provider response or has been reviewed." }, { status: 409 });
  }
  console.error("[audit] Provider operation inspection unavailable.");
  return authJson({ error: "Provider operation inspection is temporarily unavailable." }, { status: 503 });
}
