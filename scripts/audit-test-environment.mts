// Release verification must never silently skip an optional PostgreSQL suite.
export const AUDIT_DATABASE_TEST_VARIABLES = [
  "AUTH_TEST_DATABASE_URL", "OWNER_REVIEW_DATABASE_URL", "AUDIT_TEST_DATABASE_URL",
  "AUDIT_READ_TEST_DATABASE_URL", "PROVIDER_OPERATION_TEST_DATABASE_URL",
  "PROVIDER_CAPTURE_TEST_DATABASE_URL", "CREDENTIAL_FLOW_TEST_DATABASE_URL",
  "INVENTORY_AUDIT_TEST_DATABASE_URL", "QUOTATION_AUDIT_TEST_DATABASE_URL",
  "SALES_AUDIT_TEST_DATABASE_URL", "EXPORT_AUDIT_TEST_DATABASE_URL", "AUDIT_CLI_TEST_DATABASE_URL",
  "BUSINESS_SETTINGS_TEST_DATABASE_URL",
  "PANEL_CATALOG_TEST_DATABASE_URL",
] as const;

export function requireAuditTestDatabases(environment: Readonly<Record<string, string | undefined>>) {
  if (environment.CI !== "true" && environment.AUDIT_REQUIRE_DATABASE_TESTS !== "true") return;
  for (const name of AUDIT_DATABASE_TEST_VARIABLES) {
    if (!environment[name]) throw new Error(`Release verification requires ${name}.`);
    let target: URL;
    try { target = new URL(environment[name]); }
    catch { throw new Error(`Release verification requires a valid local ${name}.`); }
    // Individual suites additionally enforce their own disposable database names.
    if (!["postgres:", "postgresql:"].includes(target.protocol) ||
        !["localhost", "127.0.0.1"].includes(target.hostname)) {
      throw new Error(`Release verification requires a loopback PostgreSQL ${name}.`);
    }
  }
}
