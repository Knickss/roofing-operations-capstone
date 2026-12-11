import { isIP } from "node:net";
import { AUDIT_ENVELOPE_SCHEMA, validateAuditEvent, type AuditActor, type AuditSubject } from "@/lib/audit/contract";
import { AUDIT_ACTIONS } from "@/lib/audit/registry";
import { auditEnum, auditNullable, auditObject, validateAuditValue, type InferAuditSchema } from "@/lib/audit/schema";

export const PROVIDER_OPERATION_ACTIONS = ["RECOVERY_REQUEST", "PASSWORD_CHANGE", "PASSWORD_RESET", "EMAIL_CHANGE_REQUEST"] as const;
export const PROVIDER_OPERATION_CONTRACT = auditObject({
  action: auditEnum(PROVIDER_OPERATION_ACTIONS),
  actor: AUDIT_ENVELOPE_SCHEMA.properties.actor,
  subject: auditNullable(AUDIT_ENVELOPE_SCHEMA.properties.subject.inner.inner),
  context: AUDIT_ACTIONS.LOGIN_COMPLETED.details.properties.request.inner,
  source: auditEnum(["APP", "CLI"]),
});
export type ProviderOperationIntent = {
  action: (typeof PROVIDER_OPERATION_ACTIONS)[number]; actor: AuditActor;
  subject: AuditSubject | null;
  context: InferAuditSchema<typeof PROVIDER_OPERATION_CONTRACT.properties.context>;
  source: "APP" | "CLI";
};

export class ProviderOperationError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "ALREADY_DISPATCHED" | "NOT_FOUND" | "SETTLED" | "ACCESS_DENIED") {
    super("Provider operation could not be processed.");
  }
}

export function validateProviderOperationIntent(value: unknown): asserts value is ProviderOperationIntent {
  try {
    validateAuditValue(value, PROVIDER_OPERATION_CONTRACT);
    const intent = value as ProviderOperationIntent;
    // Reuse the existing actor identity rules without writing an audit event.
    validateAuditEvent({ action: "PASSWORD_RESET", actor: intent.actor, subject: intent.subject,
      target: { type: "ACCOUNT", id: intent.subject?.id ?? null, reference: null, name: null },
      outcome: "UNKNOWN", source: intent.source, details: { changed: false } });
    if (intent.context.ip && !isIP(intent.context.ip)) throw new Error();
    if (intent.action !== "RECOVERY_REQUEST" && !intent.subject) throw new Error();
    if (intent.actor.type === "UNAUTHENTICATED" && intent.action !== "RECOVERY_REQUEST") throw new Error();
    if (intent.actor.type === "USER" && intent.subject?.id.toLowerCase() !== intent.actor.id.toLowerCase()) throw new Error();
  } catch { throw new ProviderOperationError("INVALID_INPUT"); }
}

// A native audit UUID, or a persisted UUID generated at an auth.users change,
// identifies a source record. Neither a transaction ID nor this key proves who
// initiated an HTTP operation. Never key projections by account and timestamp.
export function providerSourceKey(source: "AUTH_AUDIT_ENTRY" | "AUTH_USER_CHANGE", sourceId: string) {
  if (!["AUTH_AUDIT_ENTRY", "AUTH_USER_CHANGE"].includes(source) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sourceId)) {
    throw new ProviderOperationError("INVALID_INPUT");
  }
  return `supabase:${source.toLowerCase()}:${sourceId.toLowerCase()}`;
}
