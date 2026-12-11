import { randomUUID } from "node:crypto";
import type { AccountChangeLog } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, type AuditEvent } from "./contract";

export const auditActorProfile = { userId: "40000000-0000-4000-8000-000000000001", displayName: "Original Admin", role: "ADMIN" as const };
export const auditSubjectProfile = { userId: "40000000-0000-4000-8000-000000000002", displayName: "Original Employee", role: "EMPLOYEE" as const };
export const materialSnapshot = {
  name: "Roof sheet", sku: "ROOF-001", stockQuantity: 12, pricePerMeter: 125,
  unitType: "METER", fulfillmentMode: "STOCKED", availability: "AVAILABLE",
} as const;

export function materialAuditEvent(id: string = randomUUID(), eventKey?: string): AuditEvent<"MATERIAL_CREATED"> {
  return {
    action: "MATERIAL_CREATED", actor: auditActorFromProfile(auditActorProfile),
    target: { type: "MATERIAL", id, reference: materialSnapshot.sku, name: materialSnapshot.name },
    outcome: "SUCCESS", source: "APP", details: { after: { ...materialSnapshot } },
    correlationId: randomUUID(), ...(eventKey === undefined ? {} : { eventKey }),
  };
}

export function legacyAuditRecord(overrides: Partial<AccountChangeLog> = {}): AccountChangeLog {
  return {
    id: "legacy-record", actorId: auditActorProfile.userId, targetUserId: auditSubjectProfile.userId,
    action: "ROLE_CHANGED", before: { role: "EMPLOYEE" }, after: { role: "ADMIN" },
    createdAt: new Date("2026-09-01T01:02:03.456Z"), eventVersion: 0,
    category: null, group: null, outcome: null, actorType: null, actorName: null, actorRole: null,
    subjectId: null, subjectName: null, subjectRole: null, targetType: null, targetId: null,
    targetReference: null, targetName: null, details: null, correlationId: null, source: null, eventKey: null,
    ...overrides,
  };
}
