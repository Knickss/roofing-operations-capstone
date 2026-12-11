// Shared by the server-only journal and the existing Node 24 CLI boundary.
// Read only status/allowlisted codes. Never return provider bodies or exceptions.
export type ProviderObservation = {
  kind: "PROVIDER_ACKNOWLEDGED" | "PROVIDER_REJECTED" | "OUTCOME_UNKNOWN";
  reasonCode: "PROVIDER_REJECTED" | "THROTTLED" | "TIMEOUT" | "PROVIDER_UNAVAILABLE" | "UNRECOGNIZED_RESPONSE" | null;
};

export const PROVIDER_OPERATION_DIAGNOSTICS = {
  uncertain: "[audit] Provider operation outcome is unknown; inspect the operation journal.",
  resultNotRecorded: "[audit] Provider operation result could not be recorded.",
} as const;

const rejectionCodes = new Set([
  "weak_password", "same_password", "email_exists", "user_already_exists", "validation_failed",
  "user_banned", "bad_jwt", "no_authorization", "not_admin",
]);
const throttleCodes = new Set(["over_request_rate_limit", "over_email_send_rate_limit"]);

export function providerResponseObservation(response: unknown): ProviderObservation {
  if (!response || typeof response !== "object" || !Object.hasOwn(response, "error")) {
    return { kind: "OUTCOME_UNKNOWN", reasonCode: "UNRECOGNIZED_RESPONSE" };
  }
  const { error } = response as { error: unknown };
  if (error === null) return { kind: "PROVIDER_ACKNOWLEDGED", reasonCode: null };
  if (error && typeof error === "object") {
    const { status, code } = error as { status?: unknown; code?: unknown };
    if (status !== undefined && (typeof status !== "number" || !Number.isInteger(status) || status < 400 || status > 599)) {
      return { kind: "OUTCOME_UNKNOWN", reasonCode: "UNRECOGNIZED_RESPONSE" };
    }
    if (typeof status === "number" && (status >= 500 || status === 408)) {
      return { kind: "OUTCOME_UNKNOWN", reasonCode: status === 408 ? "TIMEOUT" : "PROVIDER_UNAVAILABLE" };
    }
    if (status === 429 || (typeof code === "string" && throttleCodes.has(code))) {
      return { kind: "PROVIDER_REJECTED", reasonCode: "THROTTLED" };
    }
    if (typeof code === "string" && rejectionCodes.has(code)) {
      return { kind: "PROVIDER_REJECTED", reasonCode: "PROVIDER_REJECTED" };
    }
  }
  return { kind: "OUTCOME_UNKNOWN", reasonCode: "UNRECOGNIZED_RESPONSE" };
}

export async function observeProviderRequest(invoke: (signal: AbortSignal) => Promise<unknown>, timeoutMs = 10_000) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new Error("Invalid provider request deadline.");
  const controller = new AbortController();
  const timedOut = Symbol("provider-timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      Promise.resolve().then(() => invoke(controller.signal)),
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => { resolve(timedOut); controller.abort(); }, timeoutMs);
      }),
    ]);
    return response === timedOut ? { kind: "OUTCOME_UNKNOWN", reasonCode: "TIMEOUT" } as const : providerResponseObservation(response);
  } catch {
    return { kind: "OUTCOME_UNKNOWN", reasonCode: "PROVIDER_UNAVAILABLE" } as const;
  } finally { if (timer) clearTimeout(timer); }
}
