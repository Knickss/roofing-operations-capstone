-- AlterTable
ALTER TABLE "LoginSession" ADD COLUMN     "codeSendAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "LoginVerificationLimit" ADD COLUMN     "cooldownUntil" TIMESTAMP(3),
ADD COLUMN     "sendAttemptTimes" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[];

-- CreateTable
CREATE TABLE "LoginPasswordLimit" (
    "emailHash" CHAR(64) NOT NULL,
    "failureTimes" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "cooldownUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginPasswordLimit_pkey" PRIMARY KEY ("emailHash")
);

-- Server-only counters; public Auth clients cannot read or clear restrictions.
ALTER TABLE public."LoginPasswordLimit" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."LoginPasswordLimit" FROM PUBLIC;
DO $$
DECLARE role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."LoginPasswordLimit" FROM %I', role_name);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'roofing_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public."LoginPasswordLimit" TO roofing_app;
  END IF;
END;
$$;
