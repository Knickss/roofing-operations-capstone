import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { auditActorFromProfile, auditSubjectFromProfile } from "@/lib/audit/contract";
import { prisma } from "@/lib/prisma";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createMutationClient } from "@/lib/supabase/server";
import { clearLoginCookie } from "./login-session";
import { securityRequestContext, type SecuritySnapshot } from "./login-audit";
import { runProviderOperation } from "./provider-operations";
import type { ProviderOperationIntent } from "./provider-operation-contract";
import { authJson } from "./http";
import { providerResponseObservation } from "./provider-request";

export function credentialIntent(action: ProviderOperationIntent["action"], profile: SecuritySnapshot, request: Request): ProviderOperationIntent {
  return { action, actor: auditActorFromProfile(profile), subject: auditSubjectFromProfile(profile),
    source: "APP", context: securityRequestContext(request) };
}

// Observe the selected HTTP response before SDK session/cookie processing. A
// cookie callback can throw AFTER the provider has committed the mutation.
// The transport is scoped to this request and also cancels its actual HTTP call.
export async function runCredentialOperation(
  intent: ProviderOperationIntent, invoke: (client: SupabaseClient) => Promise<{ error: unknown }>,
) {
  let mutation: Awaited<ReturnType<typeof createMutationClient>> | undefined;
  let processingComplete = false;
  let settled = false;
  let rejection: "THROTTLED" | "DUPLICATE_EMAIL" | null = null;
  let processing: Promise<{ error: unknown }> | undefined;
  const classifyRejection = (response: { error: unknown }) => {
    const observation = providerResponseObservation(response);
    if (observation.kind !== "PROVIDER_REJECTED") return;
    if (observation.reasonCode === "THROTTLED") rejection = "THROTTLED";
    else if (response.error && typeof response.error === "object" && "code" in response.error &&
        ["email_exists", "user_already_exists"].includes(String(response.error.code))) rejection = "DUPLICATE_EMAIL";
  };
  const result = await runProviderOperation(prisma, intent, async (signal) => {
    let observed: { error: unknown } | undefined;
    let received: (response: { error: unknown }) => void;
    const responseReceived = new Promise<{ error: unknown }>((resolve) => { received = resolve; });
    const provider = new URL(getSupabasePublicConfig().url);
    const path = `${provider.pathname.replace(/\/$/, "")}/auth/v1/${intent.action === "RECOVERY_REQUEST" ? "recover" : "user"}`;
    const method = intent.action === "RECOVERY_REQUEST" ? "POST" : "PUT";
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const selected = url.origin === provider.origin && url.pathname === path &&
        (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase() === method;
      if (selected) signal.throwIfAborted();
      const response = await fetch(input, { ...init, ...(selected ? { signal } : {}) });
      if (selected) {
        if (response.ok) observed = { error: null };
        else {
          const body: unknown = await response.clone().json().catch(() => null);
          const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : undefined;
          observed = { error: { status: response.status, code } };
        }
        classifyRejection(observed);
        received(observed);
      }
      return response;
    };
    processing = (async () => {
      try {
        mutation = await createMutationClient(undefined, transport);
        signal.throwIfAborted();
        const response = await invoke(mutation.client);
        observed ??= response;
        classifyRejection(observed);
        if (response.error === null) {
          mutation.assertCookieWrites();
          processingComplete = true;
        }
        return observed;
      } catch {
        if (observed) return observed;
        throw new Error("Provider request unavailable.");
      } finally { settled = true; }
    })();
    // A received HTTP acknowledgment remains acknowledged even if SDK
    // processing never finishes. The journal's deadline covers the HTTP result.
    return Promise.race([processing, responseReceived]);
  });
  if (processing && !settled && result.providerOutcome !== "OUTCOME_UNKNOWN") {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([processing.catch(() => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, 10_000); })]);
    } finally { if (timer) clearTimeout(timer); }
  }
  return { ...result, processingComplete, settled, mutation, rejection };
}

export type CredentialResult = Awaited<ReturnType<typeof runCredentialOperation>>;

// Attempt every cleanup independently; an unavailable provider/audit store must
// not prevent clearing the browser's app login. Avoid an SDK lock held by a
// timed-out call. Its provider result stays uncertain and is never retried.
export async function clearCredentialSession(result?: CredentialResult) {
  let complete = true;
  if (result?.settled && result.mutation) {
    try { if ((await result.mutation.client.auth.signOut()).error) complete = false; }
    catch { complete = false; }
  }
  try { result?.mutation?.clearCookies(); } catch { complete = false; }
  try { await clearLoginCookie(); } catch { complete = false; }
  if (!complete) console.error("[auth] Credential session cleanup incomplete.");
  return complete;
}

export function credentialFailure(result: CredentialResult, label: "password update" | "email confirmation request", cleanupComplete = true) {
  if (result.providerOutcome === "PROVIDER_ACKNOWLEDGED") {
    if (result.journalRecorded && result.processingComplete && cleanupComplete) return null;
    return authJson({ error: `Supabase accepted the ${label}, but the application could not finish processing the result. ${label === "password update" ? "Try signing in with your new password." : "Check your new email inbox and open the latest confirmation link in this browser before making another request."}`,
      code: "PROVIDER_ACCEPTED_PROCESSING_INCOMPLETE", providerOutcome: result.providerOutcome }, { status: 502 });
  }
  if (result.providerOutcome === "OUTCOME_UNKNOWN") return authJson({
    error: `The ${label} result could not be confirmed. It may already have been accepted. ${label === "password update" ? "Try signing in with your new password, or request a new recovery email." : "Check your new email inbox and spam folder before making another request."}`,
    code: "PROVIDER_OUTCOME_UNKNOWN", providerOutcome: result.providerOutcome,
  }, { status: 503 });
  const error = result.rejection === "THROTTLED" ? "Too many requests. Wait before trying another credential request." :
    result.rejection === "DUPLICATE_EMAIL" && label === "email confirmation request" ? "An account with this email already exists." :
    `Supabase rejected the ${label}. ${label === "password update" ? "Sign in again or request a new recovery email before trying another change." : "Reload your account and check the address before trying again."}`;
  return authJson({ error, code: "PROVIDER_REJECTED", providerOutcome: result.providerOutcome },
    { status: result.rejection === "THROTTLED" ? 429 : result.rejection === "DUPLICATE_EMAIL" && label === "email confirmation request" ? 409 : 400 });
}
