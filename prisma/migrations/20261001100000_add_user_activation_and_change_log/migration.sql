-- Generated from the Prisma datamodel diff. Existing profiles remain enabled.
ALTER TABLE "UserProfile"
ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "UserProfile"
ADD COLUMN "authSyncPending" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "AccountChangeLog" (
    "id" TEXT NOT NULL,
    "actorId" VARCHAR(128) NOT NULL,
    "targetUserId" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountChangeLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccountChangeLog_actorId_createdAt_idx"
ON "AccountChangeLog"("actorId", "createdAt");

CREATE INDEX "AccountChangeLog_targetUserId_createdAt_idx"
ON "AccountChangeLog"("targetUserId", "createdAt");

CREATE INDEX "UserProfile_isActive_role_idx"
ON "UserProfile"("isActive", "role");

ALTER TABLE "AccountChangeLog"
ADD CONSTRAINT "AccountChangeLog_targetUserId_fkey"
FOREIGN KEY ("targetUserId") REFERENCES "UserProfile"("userId")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Permit zero Owners before the one-time promotion, but never more than one.
CREATE UNIQUE INDEX "UserProfile_single_owner_idx"
ON "UserProfile"("role")
WHERE "role" = 'OWNER';

CREATE OR REPLACE FUNCTION prevent_deactivated_owner()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."role" = 'OWNER' AND NOT NEW."isActive" THEN
    RAISE EXCEPTION 'An Owner account must remain enabled.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "UserProfile_owner_must_be_enabled"
BEFORE INSERT OR UPDATE OF "role", "isActive" ON "UserProfile"
FOR EACH ROW EXECUTE FUNCTION prevent_deactivated_owner();

CREATE OR REPLACE FUNCTION prevent_account_change_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Account change records are append-only.'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER "AccountChangeLog_append_only"
BEFORE UPDATE OR DELETE ON "AccountChangeLog"
FOR EACH ROW EXECUTE FUNCTION prevent_account_change_log_mutation();

CREATE TRIGGER "AccountChangeLog_no_truncate"
BEFORE TRUNCATE ON "AccountChangeLog"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_account_change_log_mutation();

ALTER TABLE "AccountChangeLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "AccountChangeLog" FROM PUBLIC;

DO $$
DECLARE
  role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE public."AccountChangeLog" FROM %I',
        role_name
      );
    END IF;
  END LOOP;

  -- The server's Supabase service role may append or inspect records, but
  -- update and delete remain blocked by privileges and the append-only trigger.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."AccountChangeLog" TO service_role';
  END IF;
END;
$$;
