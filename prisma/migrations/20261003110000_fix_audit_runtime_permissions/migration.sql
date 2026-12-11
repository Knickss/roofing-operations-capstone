-- Older targets installed the login-session function as the application role.
-- CREATE OR REPLACE preserves that owner, but provider capture now requires the
-- privileged owner of ProviderTransactionReference. Preserve its ACL/search path
-- while aligning the definer with the protected evidence it writes.
DO $$
DECLARE projector_owner NAME;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO projector_owner
  FROM pg_catalog.pg_class
  WHERE oid = 'public."ProviderTransactionReference"'::regclass;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'roofing_app') THEN
    IF projector_owner = 'roofing_app' OR EXISTS (
      SELECT 1 FROM pg_catalog.pg_class
      WHERE oid = 'public."ProviderCapturedEvent"'::regclass
        AND relowner = 'roofing_app'::regrole::oid
    ) THEN
      RAISE EXCEPTION 'Audit capture must be installed by a privileged migration role distinct from roofing_app.';
    END IF;
  END IF;

  EXECUTE format('ALTER FUNCTION public.roofing_invalidate_auth_user_sessions() OWNER TO %I', projector_owner);

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'roofing_app') THEN
    -- This is the existing server connection, never a browser role. It already
    -- bypasses RLS on the configured target; do not add policies or BYPASSRLS.
    GRANT SELECT, INSERT ON public."AccountChangeLog",
      public."ProviderOperation", public."ProviderOperationObservation" TO roofing_app;
    GRANT EXECUTE ON FUNCTION public.roofing_audit_contract(),
      public.roofing_validate_audit_event(jsonb), public.roofing_append_audit_event(jsonb) TO roofing_app;

    -- The application must not invoke the provider definer directly. Do not
    -- grant raw Auth, capture evidence, source references, or replay access.
    REVOKE ALL ON FUNCTION public.roofing_invalidate_auth_user_sessions() FROM roofing_app;
  END IF;
END;
$$;
