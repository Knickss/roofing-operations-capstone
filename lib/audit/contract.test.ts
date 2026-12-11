import { describe, expect, expectTypeOf, it } from "vitest";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor, validateAuditEvent, type AuditEvent } from "./contract";
import { AUDIT_OUTCOMES } from "./registry";
import { AuditValidationError } from "./schema";
import { auditActorProfile, auditSubjectProfile, materialAuditEvent } from "./test-fixtures";

describe("audit event contract", () => {
  it("captures server profile snapshots without retaining the mutable profile", () => {
    const profile = { ...auditActorProfile, displayName: "Before" };
    const actor = auditActorFromProfile(profile);
    const subject = auditSubjectFromProfile(profile);
    profile.displayName = "After";
    expect(actor.name).toBe("Before");
    expect(subject.name).toBe("Before");
    expect(actor.role).toBe("ADMIN");
  });

  it("accepts business, system/CLI, and unauthenticated events", () => {
    validateAuditEvent(materialAuditEvent());
    validateAuditEvent({
      action: "ACCOUNT_CREATED", actor: systemAuditActor("system:bootstrap-admin", "System / Bootstrap admin"),
      subject: auditSubjectFromProfile(auditSubjectProfile),
      target: { type: "ACCOUNT", id: auditSubjectProfile.userId, reference: null, name: auditSubjectProfile.displayName, accountUserId: auditSubjectProfile.userId },
      outcome: "SUCCESS", source: "CLI", details: { profile: { displayName: auditSubjectProfile.displayName, role: "EMPLOYEE", isActive: true } },
    } satisfies AuditEvent);
    validateAuditEvent({
      action: "PASSWORD_AUTHENTICATION", actor: unauthenticatedAuditActor(),
      target: { type: "AUTHENTICATION", id: null, reference: null, name: null },
      outcome: "FAILED", source: "APP", details: { purpose: "LOGIN", reasonCode: "INVALID_CREDENTIALS" },
    } satisfies AuditEvent);
  });

  it("accepts historical export filters and optional nullable affected-account UUIDs", () => {
    const event: AuditEvent<"AUDIT_CSV_GENERATED"> = { action: "AUDIT_CSV_GENERATED", actor: auditActorFromProfile(auditActorProfile), subject: auditSubjectFromProfile(auditActorProfile),
      target: { type: "EXPORT", id: auditActorProfile.userId, reference: "audit.csv", name: "Audit CSV" }, outcome: "SUCCESS", source: "APP",
      details: { dataset: "AUDIT", filename: "audit.csv", rowCount: 0, request: {}, filters: { category: "SECURITY", group: null, from: "2026-10-01", to: "2026-10-04", actor: null, action: null, outcome: null, q: null } } };
    for (const filters of [event.details.filters, { ...event.details.filters, affectedAccount: null }, { ...event.details.filters, affectedAccount: auditSubjectProfile.userId }]) {
      expect(() => validateAuditEvent({ ...event, details: { ...event.details, filters } })).not.toThrow();
    }
    expect(() => validateAuditEvent({ ...event, details: { ...event.details, filters: { ...event.details.filters, affectedAccount: "system:supabase" } } })).toThrow(AuditValidationError);
  });

  it.each(Object.keys(AUDIT_OUTCOMES))("supports the explicit %s outcome", (outcome) => {
    validateAuditEvent({ ...materialAuditEvent(), outcome });
  });

  const secretFields = ["password", "currentPassword", "otp", "token", "access_token", "cookies", "passwordHash", "encrypted_password", "requestBody", "providerException"];
  it.each(secretFields)("rejects %s at envelope, detail, and nested payload boundaries", (key) => {
    const event = materialAuditEvent();
    const secret = "must-never-be-recorded";
    for (const value of [
      { ...event, [key]: secret },
      { ...event, details: { ...event.details, [key]: secret } },
      { ...event, details: { after: { ...event.details.after, [key]: secret } } },
      { ...event, actor: { ...event.actor, [key]: secret } },
      { ...event, target: { ...event.target, [key]: secret } },
    ]) {
      expect(() => validateAuditEvent(value)).toThrow(AuditValidationError);
      try { validateAuditEvent(value); } catch (error) {
        expect(String(error)).not.toContain(secret);
        expect(String(error)).not.toContain(key);
      }
    }
  });

  it("rejects raw provider errors, unregistered actions, invalid actors, and incomplete snapshots", () => {
    const event = materialAuditEvent();
    const invalid = [
      { ...event, details: new Error("private-provider-diagnostic") },
      { ...event, action: "UNREGISTERED" },
      { ...event, actor: { ...event.actor, id: "not-a-user-id" } },
      { ...event, actor: { ...event.actor, role: null } },
      { ...event, actor: { type: "UNAUTHENTICATED", id: "unauthenticated", name: "Claimed name", role: "OWNER" } },
      { ...event, actor: { type: "SYSTEM", id: "system:task", name: "System", role: "OWNER" } },
      { ...event, target: { ...event.target, type: "ACCOUNT" } },
      { ...event, target: { ...event.target, name: null } },
      { ...event, target: { ...event.target, accountUserId: auditSubjectProfile.userId } },
      { ...event, details: { after: { ...event.details.after, stockQuantity: -1 } } },
      { ...event, details: { after: { ...event.details.after, pricePerMeter: Infinity } } },
      { ...event, actor: { ...event.actor, name: "n".repeat(101) } },
      { ...event, target: { ...event.target, name: "bad\nname" } },
      { ...event, eventKey: " " },
      { ...event, correlationId: "not-a-uuid" },
    ];
    for (const value of invalid) expect(() => validateAuditEvent(value)).toThrow(AuditValidationError);
  });

  it("types each action's details separately", () => {
    expectTypeOf<AuditEvent<"ROLE_CHANGED">["details"]>().toExtend<{ before: { role: "OWNER" | "ADMIN" | "EMPLOYEE" }; after: { role: "OWNER" | "ADMIN" | "EMPLOYEE" } }>();
    const event = materialAuditEvent();
    // @ts-expect-error An action cannot be combined with another action's details.
    const mismatched: AuditEvent = { ...event, action: "ROLE_CHANGED" };
    expect(() => validateAuditEvent(mismatched)).toThrow(AuditValidationError);
  });

  it.each([" ", "\u00a0", "\ufeff", "\u2003"])("rejects a whitespace-only snapshot %j", (name) => {
    const event = materialAuditEvent();
    expect(() => validateAuditEvent({ ...event, actor: { ...event.actor, name } })).toThrow(AuditValidationError);
  });
});
