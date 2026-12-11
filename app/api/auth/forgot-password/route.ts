import { authJson, authMutation, requestOrigin } from "@/lib/auth/http";
import { runCredentialOperation } from "@/lib/auth/credential-operations";
import { securityRequestContext } from "@/lib/auth/login-audit";
import { unauthenticatedAuditActor } from "@/lib/audit/contract";
import { validRecord } from "@/lib/auth/user-management";
import { RECOVERY_REQUEST_MESSAGE } from "@/lib/auth/recovery-messages";

export async function POST(request: Request) {
  return authMutation(request, async () => {
    const body: unknown = await request.json().catch(() => null);
    const email = validRecord(body) && typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!validRecord(body) || Object.keys(body).some((key) => key !== "email") ||
        email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return authJson({ error: "Enter a valid email address." }, { status: 400 });
    }
    // No identity lookup, email snapshot, operation ID, or provider-specific
    // response is returned. Known, missing, disabled and failed requests match.
    try {
      const callback = new URL("/auth/callback", requestOrigin(request));
      callback.searchParams.set("next", "/reset-password");
      const result = await runCredentialOperation({ action: "RECOVERY_REQUEST", actor: unauthenticatedAuditActor(),
        subject: null, source: "APP", context: securityRequestContext(request) },
      (client) => client.auth.resetPasswordForEmail(email, { redirectTo: callback.toString() }));
      if (!result.processingComplete) console.error("[auth] Recovery request processing incomplete.");
    } catch { console.error("[auth] Recovery request unavailable."); }
    return authJson({ message: RECOVERY_REQUEST_MESSAGE }, { status: 202 });
  });
}
