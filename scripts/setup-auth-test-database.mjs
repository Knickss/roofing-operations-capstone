import pg from "pg";

const connectionString = process.env.AUTH_TEST_DATABASE_URL;
if (!connectionString) throw new Error("AUTH_TEST_DATABASE_URL is required.");
const target = new URL(connectionString);
if (!["localhost", "127.0.0.1"].includes(target.hostname) ||
    !(["/roofing_login_review", "/roofing_owner_review", "/roofing_audit_review", "/roofing_audit_upgrade_review", "/roofing_provider_review"].includes(target.pathname) ||
      /^\/roofing_audit_(?:upgrade_)?review_[a-f0-9]{8}$/.test(target.pathname) || /^\/roofing_provider_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_capture_review_[a-f0-9]{8}$/.test(target.pathname) || /^\/roofing_credential_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_inventory_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_panel_catalog_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_panel_item_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_moulding_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_quotation_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_sales_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_roof_sheet_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_direct_pos_upgrade_review_[a-f0-9]{8}$/.test(target.pathname) ||
      /^\/roofing_export_review_[a-f0-9]{8}$/.test(target.pathname) ||
      (process.env.CI === "true" && ["/ci", "/ci_audit_upgrade", "/ci_audit_cli", "/ci_roof_sheet_upgrade", "/ci_panel_item_upgrade", "/ci_direct_pos_upgrade", "/ci_moulding_length_upgrade"].includes(target.pathname)))) {
  throw new Error("This script only prepares an isolated local auth test database.");
}
const client = new pg.Client({ connectionString });
await client.connect();
try {
  // Minimal Supabase boundary fixture, created before the Prisma migrations so
  // the password/email invalidation trigger is exercised on a clean database.
  await client.query(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id UUID PRIMARY KEY, email TEXT, encrypted_password TEXT,
      banned_until TIMESTAMPTZ, deleted_at TIMESTAMPTZ,
      email_change TEXT, email_change_confirm_status SMALLINT DEFAULT 0,
      role TEXT DEFAULT 'authenticated', raw_user_meta_data JSONB,
      raw_app_meta_data JSONB, updated_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS auth.audit_log_entries (
      id UUID PRIMARY KEY, payload JSON, created_at TIMESTAMPTZ, ip_address TEXT
    );
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_app') THEN CREATE ROLE roofing_app NOLOGIN BYPASSRLS; END IF;
    END $$;
    GRANT USAGE ON SCHEMA public TO roofing_app;
  `);
} finally { await client.end(); }
