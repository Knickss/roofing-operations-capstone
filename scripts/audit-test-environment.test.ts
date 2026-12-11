import { describe, expect, it } from "vitest";
import { AUDIT_DATABASE_TEST_VARIABLES, requireAuditTestDatabases } from "./audit-test-environment.mjs";

const complete = (): Record<string, string | undefined> => ({ AUDIT_REQUIRE_DATABASE_TESTS: "true",
  ...Object.fromEntries(AUDIT_DATABASE_TEST_VARIABLES.map((name) => [name, "postgresql://test:test@127.0.0.1:5432/ci"])) });

describe("required audit PostgreSQL verification", () => {
  it("allows ordinary unit-only runs and complete local release runs", () => {
    expect(() => requireAuditTestDatabases({})).not.toThrow();
    expect(() => requireAuditTestDatabases(complete())).not.toThrow();
  });
  it.each(AUDIT_DATABASE_TEST_VARIABLES)("rejects missing %s before tests can skip", (name) => {
    const environment = complete();
    delete environment[name];
    expect(() => requireAuditTestDatabases(environment)).toThrow(`requires ${name}`);
  });
  it.each(AUDIT_DATABASE_TEST_VARIABLES)("requires %s in CI even without the release flag", (name) => {
    const environment: Record<string, string | undefined> = { ...complete(), CI: "true" };
    delete environment.AUDIT_REQUIRE_DATABASE_TESTS;
    delete environment[name];
    expect(() => requireAuditTestDatabases(environment)).toThrow(`requires ${name}`);
  });
  it.each(["invalid", "https://127.0.0.1/ci", "postgresql://secret:private@shared.example/ci"])("rejects unsafe targets without printing credentials: %s", (url) => {
    const environment = { ...complete(), AUTH_TEST_DATABASE_URL: url };
    expect(() => requireAuditTestDatabases(environment)).toThrow(/Release verification requires/);
    try { requireAuditTestDatabases(environment); }
    catch (error) { expect(String(error)).not.toMatch(/secret|private|shared\.example/); }
  });
});
