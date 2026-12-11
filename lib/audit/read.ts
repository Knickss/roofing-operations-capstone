import "server-only";
import type { AccountChangeLog, Prisma, UserRole } from "@/lib/generated/prisma/client";
import { validateAuditEvent } from "./contract";
import { AUDIT_ACTIONS, AUDIT_OUTCOMES, LEGACY_AUDIT_ACTIONS, isAuditAction } from "./registry";
import { isAuditObject } from "./schema";

export const AUDIT_NOT_RECORDED = "Not recorded";
const roleLabel = (role: UserRole | null) => role === "OWNER" ? "Owner" : role === "ADMIN" ? "Admin" : role === "EMPLOYEE" ? "Employee" : AUDIT_NOT_RECORDED;

export type AuditReadEvent = {
  id: string;
  createdAt: string;
  eventVersion: number;
  isLegacy: boolean;
  legacyOwnershipDirection: "IN" | "OUT" | null;
  action: string;
  actionLabel: string;
  category: AccountChangeLog["category"];
  group: AccountChangeLog["group"];
  outcome: AccountChangeLog["outcome"];
  outcomeLabel: string;
  actor: { id: string; type: AccountChangeLog["actorType"]; name: string; role: UserRole | null; roleLabel: string };
  subject: { id: string; name: string; role: UserRole | null; roleLabel: string } | null;
  affectedAccount: { id: string; name: string; role: UserRole | null; roleLabel: string } | null;
  target: { type: string | null; id: string | null; reference: string | null; name: string };
  details: Prisma.JsonObject;
  correlationId: string | null;
  source: AccountChangeLog["source"];
};

function legacyValue(key: string, value: unknown): Prisma.JsonValue | undefined {
  if (key === "role") return value === "OWNER" || value === "ADMIN" || value === "EMPLOYEE" ? value : undefined;
  if (["isActive", "changed", "confirmationRequired", "resetByBootstrapCommand"].includes(key)) return typeof value === "boolean" ? value : undefined;
  if (value === null && key === "displayName") return null;
  const maximum = key === "displayName" ? 100 : 254;
  return typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= maximum &&
    !/[\u0000-\u001f\u007f]/u.test(value) ? value : undefined;
}

function legacySnapshot(value: Prisma.JsonValue | null, fields: readonly string[]): Prisma.JsonObject {
  const snapshot: Prisma.JsonObject = {};
  if (!isAuditObject(value)) return snapshot;
  for (const key of fields) {
    const safe = legacyValue(key, value[key]);
    if (safe !== undefined) snapshot[key] = safe;
  }
  return snapshot;
}

// This is a serializer, not an access policy. Phase 2 must authorize/filter rows
// BEFORE calling it. Never fill historical names or roles from current profiles.
export function readAuditEvent(record: AccountChangeLog): AuditReadEvent {
  if (record.eventVersion === 0) {
    const known = Object.hasOwn(LEGACY_AUDIT_ACTIONS, record.action)
      ? LEGACY_AUDIT_ACTIONS[record.action as keyof typeof LEGACY_AUDIT_ACTIONS] : null;
    const before = legacySnapshot(record.before, known?.fields ?? []);
    const after = legacySnapshot(record.after, known?.fields ?? []);
    const targetName = typeof after.displayName === "string" ? after.displayName :
      typeof before.displayName === "string" ? before.displayName : AUDIT_NOT_RECORDED;
    const recordedRole = after.role ?? before.role;
    const targetRole = recordedRole === "OWNER" || recordedRole === "ADMIN" || recordedRole === "EMPLOYEE" ? recordedRole : null;
    return {
      id: record.id, createdAt: record.createdAt.toISOString(), eventVersion: 0, isLegacy: true,
      legacyOwnershipDirection: record.action === "OWNER_TRANSFERRED_IN" ? "IN" : record.action === "OWNER_TRANSFERRED_OUT" ? "OUT" : null,
      action: record.action, actionLabel: known?.label ?? "Legacy account activity",
      category: known ? "SECURITY" : null, group: known?.group ?? null,
      outcome: null, outcomeLabel: AUDIT_NOT_RECORDED,
      actor: { id: record.actorId, type: null, name: AUDIT_NOT_RECORDED, role: null, roleLabel: AUDIT_NOT_RECORDED },
      subject: record.targetUserId ? { id: record.targetUserId, name: targetName, role: null, roleLabel: AUDIT_NOT_RECORDED } : null,
      affectedAccount: record.targetUserId ? { id: record.targetUserId.toLowerCase(), name: targetName, role: targetRole, roleLabel: roleLabel(targetRole) } : null,
      target: { type: "ACCOUNT", id: record.targetUserId, reference: record.targetUserId, name: targetName },
      details: known ? { before, after } : {}, correlationId: null, source: null,
    };
  }

  if (record.eventVersion !== 1 || !isAuditAction(record.action)) throw new Error("Unsupported audit event version or action.");
  const event: unknown = {
    action: record.action, actor: { type: record.actorType, id: record.actorId, name: record.actorName, role: record.actorRole },
    subject: record.subjectId ? { id: record.subjectId, name: record.subjectName, role: record.subjectRole } : null,
    target: { type: record.targetType, id: record.targetId, reference: record.targetReference, name: record.targetName, accountUserId: record.targetUserId },
    outcome: record.outcome, source: record.source, details: record.details,
    correlationId: record.correlationId, eventKey: record.eventKey,
  };
  validateAuditEvent(event);
  const definition = AUDIT_ACTIONS[event.action];
  if (record.category !== definition.category || record.group !== definition.group) throw new Error("Invalid audit event classification.");
  // Export subjects identify the exporter; business IDs identify resources.
  // Neither represents an affected account. Use only immutable account snapshots.
  const accountTarget = event.target.type === "ACCOUNT" || event.target.type === "AUTHENTICATION";
  const accountId = accountTarget ? event.subject?.id ?? event.target.accountUserId ?? event.target.id : null;
  const matchingTarget = accountId?.toLowerCase() === event.target.id?.toLowerCase();
  const affectedAccount = accountId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)
    ? { id: accountId.toLowerCase(), name: event.subject?.name ?? (matchingTarget ? event.target.name : null) ?? AUDIT_NOT_RECORDED,
        role: event.subject?.role ?? null, roleLabel: roleLabel(event.subject?.role ?? null) }
    : null;
  return {
    id: record.id, createdAt: record.createdAt.toISOString(), eventVersion: 1, isLegacy: false, legacyOwnershipDirection: null,
    action: event.action, actionLabel: definition.label, category: definition.category, group: definition.group,
    outcome: event.outcome, outcomeLabel: AUDIT_OUTCOMES[event.outcome],
    actor: { id: event.actor.id, type: event.actor.type, name: event.actor.name ?? (event.actor.type === "UNAUTHENTICATED" ? "Unauthenticated" : AUDIT_NOT_RECORDED), role: event.actor.role, roleLabel: event.actor.type === "USER" ? roleLabel(event.actor.role) : event.actor.type === "SYSTEM" ? "System" : "Unauthenticated" },
    subject: event.subject ? { id: event.subject.id, name: event.subject.name ?? AUDIT_NOT_RECORDED, role: event.subject.role, roleLabel: roleLabel(event.subject.role) } : null,
    affectedAccount,
    target: { type: event.target.type, id: event.target.id, reference: event.target.reference, name: event.target.name ?? AUDIT_NOT_RECORDED },
    details: JSON.parse(JSON.stringify(event.details)) as Prisma.JsonObject,
    correlationId: event.correlationId ?? null, source: event.source,
  };
}
