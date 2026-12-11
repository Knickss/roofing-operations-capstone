import { describe, expect, it, vi } from "vitest";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor } from "@/lib/audit/contract";
import { PROVIDER_OPERATION_ACTIONS, providerSourceKey, validateProviderOperationIntent, type ProviderOperationIntent } from "./provider-operation-contract";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/user-management", () => ({ lockUserManagement: vi.fn() }));
import { parseProviderOperationQuery } from "./provider-operations";

const profile = { userId: "82000000-0000-4000-8000-000000000001", displayName: "Employee", role: "EMPLOYEE" as const };
const intent = (): ProviderOperationIntent => ({ action: "PASSWORD_CHANGE", actor: auditActorFromProfile(profile),
  subject: auditSubjectFromProfile(profile), source: "APP", context: { browser: "CHROME", platform: "WINDOWS", ip: "127.0.0.1" } });

describe("closed provider-operation contract", () => {
  it.each(PROVIDER_OPERATION_ACTIONS)("allows a secret-free %s intent", (action) => {
    expect(() => validateProviderOperationIntent({ ...intent(), action })).not.toThrow();
  });
  it("allows unauthenticated recovery and explicit CLI system actors", () => {
    expect(() => validateProviderOperationIntent({ ...intent(), action: "RECOVERY_REQUEST", actor: unauthenticatedAuditActor(), subject: null })).not.toThrow();
    expect(() => validateProviderOperationIntent({ ...intent(), action: "PASSWORD_RESET", actor: systemAuditActor("system:bootstrap-admin", "System / Account bootstrap"), source: "CLI" })).not.toThrow();
  });
  it.each(["password", "otp", "token", "cookie", "encrypted_password", "requestBody", "providerException", "requestedEmail"])("rejects %s at every extensible boundary", (field) => {
    for (const value of [
      { ...intent(), [field]: "private-value" },
      { ...intent(), context: { ...intent().context, [field]: "private-value" } },
      { ...intent(), actor: { ...intent().actor, [field]: "private-value" } },
      { ...intent(), subject: { ...intent().subject, [field]: "private-value" } },
    ]) expect(() => validateProviderOperationIntent(value)).toThrow("Provider operation could not be processed.");
  });
  it.each([
    { action: "LOGIN_COMPLETED" }, { source: "SUPABASE" }, { subject: null },
    { actor: unauthenticatedAuditActor() },
    { actor: { ...intent().actor, id: "caller-controlled" } },
    { subject: { ...intent().subject, id: "82000000-0000-4000-8000-000000000002" } },
    { context: { browser: "Chrome private-value" } }, { context: { platform: "WINDOWS\nprivate-value" } },
    { context: { ip: "127.0.0.1/24" } }, { context: { ip: "127.1" } },
  ])("rejects untrusted or incomplete intent %#", (overrides) => {
    expect(() => validateProviderOperationIntent({ ...intent(), ...overrides })).toThrow();
  });
  it("namespaces and normalizes stable native source IDs without human attribution", () => {
    const uuid = "ABCDEF00-0000-4000-8000-000000000001";
    expect(providerSourceKey("AUTH_AUDIT_ENTRY", uuid)).toBe("supabase:auth_audit_entry:abcdef00-0000-4000-8000-000000000001");
    expect(providerSourceKey("AUTH_USER_CHANGE", uuid)).not.toBe(providerSourceKey("AUTH_AUDIT_ENTRY", uuid));
    expect(() => providerSourceKey("AUTH_AUDIT_ENTRY", "account-and-timestamp")).toThrow();
  });
});

describe("administrative query validation", () => {
  it("defaults to bounded unfinished operations", () => {
    expect(parseProviderOperationQuery(new URLSearchParams())).toEqual({ scope: "UNFINISHED", page: 1, pageSize: 20 });
    expect(parseProviderOperationQuery(new URLSearchParams("scope=ALL&action=PASSWORD_RESET&page=2&pageSize=50")))
      .toEqual({ scope: "ALL", action: "PASSWORD_RESET", page: 2, pageSize: 50 });
  });
  it.each(["scope=all", "page=0", "page=-1", "page=1.2", "page=1000000", "pageSize=51", "pageSize=0",
    "page=1&page=2", "action=PASSWORD_CHANGED", "password=private-value", "subjectId=anything", "scope=ALL&scope=ALL"])("rejects %s", (query) => {
    expect(() => parseProviderOperationQuery(new URLSearchParams(query))).toThrow();
  });
});
