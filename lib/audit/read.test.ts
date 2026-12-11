import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { readAuditEvent } from "./read";
import { legacyAuditRecord, materialAuditEvent } from "./test-fixtures";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor, type AuditEvent } from "./contract";
import { auditActorProfile, auditSubjectProfile } from "./test-fixtures";
import { AUDIT_ACTIONS } from "./registry";

function recorded(event: AuditEvent) {
  return legacyAuditRecord({ eventVersion: 1, action: event.action, before: null, after: null, targetUserId: null,
    category: AUDIT_ACTIONS[event.action].category, group: AUDIT_ACTIONS[event.action].group, outcome: event.outcome,
    actorId: event.actor.id, actorType: event.actor.type, actorName: event.actor.name, actorRole: event.actor.role,
    subjectId: event.subject?.id ?? null, subjectName: event.subject?.name ?? null, subjectRole: event.subject?.role ?? null,
    targetType: event.target.type, targetId: event.target.id, targetName: event.target.name, targetReference: event.target.reference,
    source: event.source, details: event.details });
}

describe("recorded affected accounts", () => {
  const accountEvent = (): AuditEvent<"PASSWORD_CHANGED"> => ({ action: "PASSWORD_CHANGED", actor: systemAuditActor("system:supabase", "System / Supabase"),
    subject: auditSubjectFromProfile(auditSubjectProfile), target: { type: "ACCOUNT", id: auditActorProfile.userId, name: "Different target", reference: null },
    outcome: "SUCCESS", source: "APP", details: { changed: true } });
  it("prefers the recorded subject and uses its own name and role", () => {
    expect(readAuditEvent(recorded(accountEvent())).affectedAccount).toEqual({ id: auditSubjectProfile.userId, name: "Original Employee", role: "EMPLOYEE", roleLabel: "Employee" });
  });
  it("falls back to a recorded account target without borrowing the actor's role", () => {
    const event = accountEvent(); delete event.subject;
    expect(readAuditEvent(recorded(event)).affectedAccount).toEqual({ id: auditActorProfile.userId, name: "Different target", role: null, roleLabel: "Not recorded" });
  });
  it("uses a target name for an unnamed subject only when the account IDs match", () => {
    const event = accountEvent(); event.subject!.name = null;
    expect(readAuditEvent(recorded(event)).affectedAccount?.name).toBe("Not recorded");
    event.target.id = event.subject!.id;
    expect(readAuditEvent(recorded(event)).affectedAccount).toMatchObject({ name: "Different target", role: "EMPLOYEE" });
  });
  it("keeps unidentified authentication attempts unattributed", () => {
    const event: AuditEvent = { action: "PASSWORD_AUTHENTICATION", actor: unauthenticatedAuditActor(), target: { type: "AUTHENTICATION", id: null, name: null, reference: null }, outcome: "FAILED", source: "APP", details: { purpose: "LOGIN", reasonCode: "INVALID_CREDENTIALS" } };
    expect(readAuditEvent(recorded(event)).affectedAccount).toBeNull();
  });
  it("excludes business resources even when they have UUID IDs and subjects", () => {
    expect(readAuditEvent(recorded({ ...materialAuditEvent(auditSubjectProfile.userId), subject: auditSubjectFromProfile(auditSubjectProfile) })).affectedAccount).toBeNull();
  });
  it("excludes an export's exporter subject and target ID", () => {
    const event: AuditEvent = { action: "AUDIT_CSV_GENERATED", actor: auditActorFromProfile(auditActorProfile), subject: auditSubjectFromProfile(auditActorProfile),
      target: { type: "EXPORT", id: auditActorProfile.userId, reference: "audit.csv", name: "Audit CSV" }, outcome: "SUCCESS", source: "APP",
      details: { dataset: "AUDIT", filename: "audit.csv", rowCount: 0, request: {}, filters: { category: "ALL", from: "2026-10-01", to: "2026-10-04", actor: null, action: null, group: null, outcome: null, q: null } } };
    expect(readAuditEvent(recorded(event)).affectedAccount).toBeNull();
  });
  it("uses the legacy target and its recorded snapshots without requiring a current profile", () => {
    expect(readAuditEvent(legacyAuditRecord({ after: { displayName: "Historical employee", role: "ADMIN" } })).affectedAccount).toEqual({ id: auditSubjectProfile.userId, name: "Historical employee", role: "ADMIN", roleLabel: "Admin" });
    expect(readAuditEvent(legacyAuditRecord({ targetUserId: null })).affectedAccount).toBeNull();
  });
});

describe("audit legacy read adapter", () => {
  it("shows Not recorded for absent historical identity and outcome without changing the row", () => {
    const record = legacyAuditRecord();
    const before = structuredClone(record);
    const read = readAuditEvent(record);
    expect(read).toMatchObject({
      isLegacy: true, eventVersion: 0, category: "SECURITY", outcome: null, outcomeLabel: "Not recorded",
      actor: { name: "Not recorded", role: null, roleLabel: "Not recorded" },
      subject: { name: "Not recorded", role: null, roleLabel: "Not recorded" },
      details: { before: { role: "EMPLOYEE" }, after: { role: "ADMIN" } },
    });
    expect(record).toEqual(before);
  });

  it.each(["IN", "OUT"] as const)("retains ownership-transfer %s as its own identifiable legacy entry", (direction) => {
    const read = readAuditEvent(legacyAuditRecord({ action: `OWNER_TRANSFERRED_${direction}` }));
    expect(read.legacyOwnershipDirection).toBe(direction);
    expect(read.actionLabel).toContain("(legacy)");
    expect(read.id).toBe("legacy-record");
  });

  it("uses only actually recorded target names and allowlisted historical details", () => {
    const read = readAuditEvent(legacyAuditRecord({
      before: { displayName: "Old name", role: "EMPLOYEE", password: "sensitive" },
      after: { displayName: "Recorded name", role: "ADMIN", token: "sensitive", requestBody: { email: "sensitive" } },
    }));
    expect(read.target.name).toBe("Recorded name");
    expect(read.actor.name).toBe("Not recorded");
    expect(JSON.stringify(read)).not.toContain("sensitive");
  });

  it("treats unknown legacy classifications conservatively and discards unknown details", () => {
    const read = readAuditEvent(legacyAuditRecord({ action: "UNKNOWN_LEGACY", before: { rawProviderException: "sensitive" } }));
    expect(read.category).toBeNull();
    expect(read.group).toBeNull();
    expect(read.details).toEqual({});
  });

  it("reads new immutable snapshots and the unknown outcome label", () => {
    const event = materialAuditEvent();
    const record = legacyAuditRecord({
      eventVersion: 1, action: event.action, targetUserId: null, before: null, after: null,
      category: "BUSINESS", group: "INVENTORY", outcome: "UNKNOWN", actorType: "USER",
      actorName: event.actor.name, actorRole: "ADMIN", targetType: "MATERIAL", targetId: event.target.id,
      targetReference: event.target.reference, targetName: event.target.name, details: event.details,
      correlationId: event.correlationId, source: "APP",
    });
    const read = readAuditEvent(record);
    expect(read).toMatchObject({ isLegacy: false, outcomeLabel: "Outcome unknown", actor: { name: "Original Admin", roleLabel: "Admin" }, target: { name: "Roof sheet" } });
    expect(read.details).toEqual(event.details);
    expect(read.details).not.toBe(record.details);
  });

  it("fails closed for unknown versions or malformed new records", () => {
    expect(() => readAuditEvent(legacyAuditRecord({ eventVersion: 2 }))).toThrow("Unsupported audit event");
    expect(() => readAuditEvent(legacyAuditRecord({ eventVersion: 1 }))).toThrow("Invalid audit event");
  });
});
