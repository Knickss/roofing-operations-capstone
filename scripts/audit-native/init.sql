-- Executed only inside the dedicated local container database.
COMMENT ON DATABASE audit_native IS 'Roofing isolated native audit verification fixture';
CREATE ROLE supabase_auth_admin LOGIN PASSWORD 'local-audit-auth-only' NOINHERIT;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
ALTER ROLE supabase_auth_admin SET search_path = auth;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE roofing_app NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO roofing_app;
