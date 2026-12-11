-- Preserve all history in place. Only ownership, ACLs and the mutation guard's
-- search path change. The provider reference owner is the existing privileged
-- migration/maintenance role; do not introduce a second schema owner.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  protected_owner NAME;
  runtime_oid OID;
  role_name TEXT;
  column_name TEXT;
  function_signature TEXT;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO STRICT protected_owner
  FROM pg_catalog.pg_class
  WHERE oid = 'public."ProviderTransactionReference"'::regclass;
  SELECT oid INTO runtime_oid FROM pg_catalog.pg_roles WHERE rolname = 'roofing_app';

  IF protected_owner = 'roofing_app' OR current_user = 'roofing_app' THEN
    RAISE EXCEPTION 'Audit ownership requires a distinct privileged migration role.';
  END IF;
  IF runtime_oid IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE oid = runtime_oid
      AND (rolsuper OR rolcreaterole OR rolreplication))
      OR pg_has_role(runtime_oid, protected_owner::regrole::oid, 'MEMBER')
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'public'
        AND pg_has_role(runtime_oid, nspowner, 'USAGE'))
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_database WHERE datname = current_database()
        AND pg_has_role(runtime_oid, datdba, 'USAGE'))
      OR has_parameter_privilege(runtime_oid, 'session_replication_role', 'SET') THEN
      RAISE EXCEPTION 'Runtime privileges can bypass audit protection; separate the runtime from maintenance privileges first.';
    END IF;
  END IF;

  EXECUTE format('ALTER TABLE public."AccountChangeLog" OWNER TO %I', protected_owner);
  FOREACH function_signature IN ARRAY ARRAY[
    'public.prevent_account_change_log_mutation()',
    'public.roofing_audit_contract()',
    'public.roofing_validate_audit_value(jsonb,jsonb)',
    'public.roofing_validate_legacy_audit_snapshot(text,jsonb)',
    'public.roofing_validate_audit_event(jsonb)',
    'public.roofing_validate_account_audit_insert()',
    'public.roofing_append_audit_event(jsonb)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I', function_signature, protected_owner);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', function_signature);
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'roofing_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', function_signature, role_name);
      END IF;
    END LOOP;
  END LOOP;
  ALTER FUNCTION public.prevent_account_change_log_mutation() SET search_path = '';

  REVOKE ALL ON TABLE public."AccountChangeLog" FROM PUBLIC;
  -- Table-level revocation does not remove existing column-level grants.
  FOR column_name IN SELECT attname FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public."AccountChangeLog"'::regclass AND attnum > 0 AND NOT attisdropped LOOP
    EXECUTE format('REVOKE ALL (%I) ON TABLE public."AccountChangeLog" FROM PUBLIC', column_name);
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'roofing_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('REVOKE ALL (%I) ON TABLE public."AccountChangeLog" FROM %I', column_name, role_name);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'roofing_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."AccountChangeLog" FROM %I', role_name);
      IF role_name IN ('service_role', 'roofing_app') THEN
        EXECUTE format('GRANT SELECT, INSERT ON TABLE public."AccountChangeLog" TO %I', role_name);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.roofing_audit_contract(), public.roofing_validate_audit_event(jsonb), public.roofing_append_audit_event(jsonb) TO %I', role_name);
      END IF;
    END IF;
  END LOOP;

  IF runtime_oid IS NOT NULL AND (
    has_table_privilege(runtime_oid, 'public."AccountChangeLog"', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    OR has_any_column_privilege(runtime_oid, 'public."AccountChangeLog"', 'UPDATE,REFERENCES')
  ) THEN
    RAISE EXCEPTION 'Inherited runtime grants can mutate audit history; revoke those grants before deployment.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class
      WHERE oid = 'public."AccountChangeLog"'::regclass AND relrowsecurity)
    OR (SELECT count(*) FROM pg_catalog.pg_trigger
      WHERE tgrelid = 'public."AccountChangeLog"'::regclass AND tgenabled IN ('O','A')
        AND tgname IN ('AccountChangeLog_append_only','AccountChangeLog_no_truncate','AccountChangeLog_validate_event')) <> 3 THEN
    RAISE EXCEPTION 'Audit RLS and all protection triggers must remain enabled.';
  END IF;
END;
$$;

COMMIT;
