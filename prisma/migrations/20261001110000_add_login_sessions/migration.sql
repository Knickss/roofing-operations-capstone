-- CreateEnum
CREATE TYPE "LoginSessionPurpose" AS ENUM ('LOGIN', 'RECOVERY');

-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "authVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "LoginSession" (
    "id" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "supabaseSessionId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "purpose" "LoginSessionPurpose" NOT NULL DEFAULT 'LOGIN',
    "authVersion" INTEGER NOT NULL,
    "role" "UserRole" NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "rememberMe" BOOLEAN NOT NULL DEFAULT false,
    "destination" VARCHAR(2048) NOT NULL DEFAULT '/',
    "passwordVerifiedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "challengeExpiresAt" TIMESTAMP(3),
    "codeSentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoginVerificationLimit" (
    "userId" UUID NOT NULL,
    "failureWindowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lastSendAttemptAt" TIMESTAMP(3),

    CONSTRAINT "LoginVerificationLimit_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoginSession_tokenHash_key" ON "LoginSession"("tokenHash");

-- CreateIndex
CREATE INDEX "LoginSession_userId_revokedAt_idx" ON "LoginSession"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "LoginSession_expiresAt_idx" ON "LoginSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "LoginSession" ADD CONSTRAINT "LoginSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoginVerificationLimit" ADD CONSTRAINT "LoginVerificationLimit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserProfile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- No existing records are removed or rewritten. New tables are server-only.
ALTER TABLE public."LoginSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."LoginVerificationLimit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."LoginSession", public."LoginVerificationLimit" FROM PUBLIC;

DO $$
DECLARE role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."LoginSession", public."LoginVerificationLimit" FROM %I', role_name);
    END IF;
  END LOOP;
END;
$$;

-- Database enforcement also covers CLI role changes and reactivation. A role
-- changed away and back must never resurrect an earlier application session.
CREATE FUNCTION public.roofing_bump_auth_version()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW."role" IS DISTINCT FROM OLD."role" OR NEW."isActive" IS DISTINCT FROM OLD."isActive" THEN
    NEW."authVersion" := OLD."authVersion" + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "UserProfile_bump_auth_version"
BEFORE UPDATE OF "role", "isActive" ON public."UserProfile"
FOR EACH ROW EXECUTE FUNCTION public.roofing_bump_auth_version();

CREATE FUNCTION public.roofing_revoke_changed_account_sessions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW."authVersion" IS DISTINCT FROM OLD."authVersion" THEN
    UPDATE public."LoginSession" SET "revokedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = NEW."userId" AND "revokedAt" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "UserProfile_revoke_changed_sessions"
AFTER UPDATE ON public."UserProfile"
FOR EACH ROW EXECUTE FUNCTION public.roofing_revoke_changed_account_sessions();

-- Auth updates can also happen through the Supabase SDK or dashboard. Do not
-- rely exclusively on application endpoints to notice password/email changes.
-- Only completed email changes trigger this; a pending email request does not.
CREATE FUNCTION public.roofing_invalidate_auth_user_sessions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password OR NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public."UserProfile"
    SET "authVersion" = "authVersion" + 1, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "userId" = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

-- A plain PostgreSQL CI database has no Supabase-managed auth schema. On a
-- Supabase target, permission/setup errors intentionally fail migration deploy.
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    EXECUTE 'CREATE TRIGGER roofing_auth_user_invalidation AFTER UPDATE OF encrypted_password, email ON auth.users FOR EACH ROW EXECUTE FUNCTION public.roofing_invalidate_auth_user_sessions()';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.roofing_bump_auth_version(), public.roofing_revoke_changed_account_sessions(), public.roofing_invalidate_auth_user_sessions() FROM PUBLIC;
