-- Hosted default privileges may grant the custom runtime role access when the
-- privileged migration role creates tables. Earlier capture migrations revoke
-- the standard Supabase roles only. Explicitly isolate provider evidence and
-- restrict the application journal to its SELECT/INSERT contract.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'roofing_app') THEN
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_class
      WHERE oid IN ('public."ProviderCapturedEvent"'::regclass,
        'public."ProviderTransactionReference"'::regclass,
        'public."ProviderOperation"'::regclass,
        'public."ProviderOperationObservation"'::regclass)
        AND relowner = 'roofing_app'::regrole::oid
    ) THEN
      RAISE EXCEPTION 'Audit provider objects must be owned by a privileged migration role distinct from roofing_app.';
    END IF;

    REVOKE ALL ON public."ProviderCapturedEvent", public."ProviderTransactionReference",
      public."ProviderOperation", public."ProviderOperationObservation" FROM roofing_app;
    GRANT SELECT, INSERT ON public."ProviderOperation", public."ProviderOperationObservation" TO roofing_app;
  END IF;
END;
$$;
