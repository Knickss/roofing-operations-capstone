-- CreateEnum
CREATE TYPE "ProviderOperationAction" AS ENUM ('RECOVERY_REQUEST', 'PASSWORD_CHANGE', 'PASSWORD_RESET', 'EMAIL_CHANGE_REQUEST');

-- CreateEnum
CREATE TYPE "ProviderOperationObservationKind" AS ENUM ('DISPATCH_STARTED', 'PROVIDER_ACKNOWLEDGED', 'PROVIDER_REJECTED', 'OUTCOME_UNKNOWN', 'INTERRUPTION_REVIEWED');

-- CreateEnum
CREATE TYPE "ProviderOperationReason" AS ENUM ('PROVIDER_REJECTED', 'THROTTLED', 'PROVIDER_UNAVAILABLE', 'TIMEOUT', 'UNRECOGNIZED_RESPONSE', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "ProviderReferenceSource" AS ENUM ('AUTH_AUDIT_ENTRY', 'AUTH_USER_CHANGE');

-- CreateEnum
CREATE TYPE "ProviderReferenceCapture" AS ENUM ('PROVIDER_TRANSACTION', 'ADMIN_REPLAY');

-- CreateTable
CREATE TABLE "ProviderOperation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "action" "ProviderOperationAction" NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorId" VARCHAR(128) NOT NULL,
    "actorName" VARCHAR(100),
    "actorRole" "UserRole",
    "subjectId" UUID,
    "subjectName" VARCHAR(100),
    "subjectRole" "UserRole",
    "context" JSONB NOT NULL,
    "source" "AuditSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderOperationObservation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "operationId" UUID NOT NULL,
    "kind" "ProviderOperationObservationKind" NOT NULL,
    "reasonCode" "ProviderOperationReason",
    "reviewerId" UUID,
    "reviewerName" VARCHAR(100),
    "reviewerRole" "UserRole",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderOperationObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderTransactionReference" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "source" "ProviderReferenceSource" NOT NULL,
    "sourceId" UUID NOT NULL,
    "capture" "ProviderReferenceCapture" NOT NULL DEFAULT 'PROVIDER_TRANSACTION',
    "captureTransactionId" VARCHAR(20) NOT NULL DEFAULT (pg_current_xact_id())::text,
    "providerTransactionId" VARCHAR(20),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderTransactionReference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProviderOperation_createdAt_id_idx" ON "ProviderOperation"("createdAt", "id");

-- CreateIndex
CREATE INDEX "ProviderOperation_subjectId_createdAt_idx" ON "ProviderOperation"("subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "ProviderOperationObservation_operationId_createdAt_id_idx" ON "ProviderOperationObservation"("operationId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderOperationObservation_operationId_kind_key" ON "ProviderOperationObservation"("operationId", "kind");

-- CreateIndex
CREATE INDEX "ProviderTransactionReference_providerTransactionId_idx" ON "ProviderTransactionReference"("providerTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderTransactionReference_source_sourceId_key" ON "ProviderTransactionReference"("source", "sourceId");

-- AddForeignKey
ALTER TABLE "ProviderOperationObservation" ADD CONSTRAINT "ProviderOperationObservation_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "ProviderOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION public.roofing_provider_operation_contract()
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $provider_contract$
SELECT $schema${
  "type": "object",
  "properties": {
    "action": {
      "type": "string",
      "maxLength": 64,
      "values": [
        "RECOVERY_REQUEST",
        "PASSWORD_CHANGE",
        "PASSWORD_RESET",
        "EMAIL_CHANGE_REQUEST"
      ]
    },
    "actor": {
      "type": "object",
      "properties": {
        "type": {
          "type": "string",
          "maxLength": 64,
          "values": [
            "USER",
            "UNAUTHENTICATED",
            "SYSTEM"
          ]
        },
        "id": {
          "type": "string",
          "maxLength": 128
        },
        "name": {
          "type": "nullable",
          "inner": {
            "type": "string",
            "maxLength": 100
          }
        },
        "role": {
          "type": "nullable",
          "inner": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "OWNER",
              "ADMIN",
              "EMPLOYEE"
            ]
          }
        }
      }
    },
    "subject": {
      "type": "nullable",
      "inner": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string",
            "maxLength": 36,
            "format": "uuid"
          },
          "name": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 100
            }
          },
          "role": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 64,
              "values": [
                "OWNER",
                "ADMIN",
                "EMPLOYEE"
              ]
            }
          }
        }
      }
    },
    "context": {
      "type": "object",
      "properties": {
        "ip": {
          "type": "optional",
          "inner": {
            "type": "string",
            "maxLength": 45
          }
        },
        "browser": {
          "type": "optional",
          "inner": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "EDGE",
              "CHROME",
              "FIREFOX",
              "SAFARI",
              "OTHER"
            ]
          }
        },
        "platform": {
          "type": "optional",
          "inner": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "WINDOWS",
              "ANDROID",
              "IOS",
              "MACOS",
              "LINUX",
              "OTHER"
            ]
          }
        }
      }
    },
    "source": {
      "type": "string",
      "maxLength": 64,
      "values": [
        "APP",
        "CLI"
      ]
    }
  }
}$schema$::jsonb;
$provider_contract$;

-- Additive journal only. No historical change, provider-table access, capture
-- trigger, credential retry, or canonical completed-change write is installed.
CREATE UNIQUE INDEX "ProviderOperationObservation_one_response"
ON public."ProviderOperationObservation" ("operationId")
WHERE kind IN ('PROVIDER_ACKNOWLEDGED', 'PROVIDER_REJECTED', 'OUTCOME_UNKNOWN');

CREATE FUNCTION public.roofing_validate_provider_operation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  subject JSONB;
  intent JSONB;
  ip TEXT;
BEGIN
  IF NEW."subjectId" IS NULL AND (NEW."subjectName" IS NOT NULL OR NEW."subjectRole" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid provider operation payload.';
  END IF;
  subject := CASE WHEN NEW."subjectId" IS NULL THEN 'null'::jsonb ELSE
    jsonb_build_object('id', NEW."subjectId", 'name', NEW."subjectName", 'role', NEW."subjectRole") END;
  intent := jsonb_build_object('action', NEW.action, 'actor', jsonb_build_object(
    'type', NEW."actorType", 'id', NEW."actorId", 'name', NEW."actorName", 'role', NEW."actorRole"),
    'subject', subject, 'context', NEW.context, 'source', NEW.source);
  PERFORM public.roofing_validate_audit_value(intent, public.roofing_provider_operation_contract());
  -- Reuse the shared actor identity validation; this performs no event insert.
  PERFORM public.roofing_validate_audit_event(jsonb_build_object(
    'action', 'PASSWORD_RESET', 'actor', intent->'actor', 'subject', subject,
    'target', jsonb_build_object('type', 'ACCOUNT', 'id', NEW."subjectId", 'reference', NULL, 'name', NULL),
    'outcome', 'UNKNOWN', 'source', NEW.source, 'details', jsonb_build_object('changed', false)));
  IF (NEW.action <> 'RECOVERY_REQUEST' AND NEW."subjectId" IS NULL)
     OR (NEW."actorType" = 'UNAUTHENTICATED' AND NEW.action <> 'RECOVERY_REQUEST')
     OR (NEW."actorType" = 'USER' AND (NEW."subjectId" IS NULL OR lower(NEW."actorId") <> NEW."subjectId"::text)) THEN
    RAISE EXCEPTION 'Invalid provider operation payload.';
  END IF;
  ip := NEW.context->>'ip';
  IF ip IS NOT NULL AND (ip LIKE '%/%' OR
    NOT (ip ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' OR ip LIKE '%:%') OR
    masklen(ip::inet) NOT IN (32, 128)) THEN
    RAISE EXCEPTION 'Invalid provider operation payload.';
  END IF;
  NEW."createdAt" := statement_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid provider operation payload.';
END;
$$;

CREATE FUNCTION public.roofing_validate_provider_observation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Same lock as administrative recovery. Intent is immutable; serialize all
  -- observations so concurrent dispatch/result/review cannot change its meaning.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW."operationId"::text, 5));
  IF NOT EXISTS (SELECT 1 FROM public."ProviderOperation" WHERE id = NEW."operationId") THEN
    RAISE EXCEPTION 'Provider operation not found.';
  END IF;
  IF NEW.kind <> 'INTERRUPTION_REVIEWED' AND
     (NEW."reviewerId" IS NOT NULL OR NEW."reviewerName" IS NOT NULL OR NEW."reviewerRole" IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid provider observation.';
  END IF;
  IF NEW.kind = 'DISPATCH_STARTED' THEN
    IF NEW."reasonCode" IS NOT NULL OR EXISTS (SELECT 1 FROM public."ProviderOperationObservation" WHERE "operationId" = NEW."operationId") THEN
      RAISE EXCEPTION 'Provider operation already dispatched or reviewed.';
    END IF;
  ELSIF NEW.kind = 'INTERRUPTION_REVIEWED' THEN
    IF NEW."reasonCode" IS DISTINCT FROM 'INTERRUPTED' OR NEW."reviewerRole" IS DISTINCT FROM 'OWNER' THEN
      RAISE EXCEPTION 'Invalid provider observation.';
    END IF;
    -- Match a locked, current application Owner; provider metadata grants nothing.
    PERFORM 1 FROM public."UserProfile" p WHERE p."userId" = NEW."reviewerId"
      AND p.role = 'OWNER' AND p."isActive" AND NOT p."authSyncPending"
      AND p."displayName" IS NOT DISTINCT FROM NEW."reviewerName" FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Owner access required.'; END IF;
    IF EXISTS (SELECT 1 FROM public."ProviderOperationObservation" WHERE "operationId" = NEW."operationId"
      AND kind IN ('PROVIDER_ACKNOWLEDGED', 'PROVIDER_REJECTED')) THEN
      RAISE EXCEPTION 'Provider operation already has a response.';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM public."ProviderOperationObservation" WHERE "operationId" = NEW."operationId" AND kind = 'DISPATCH_STARTED')
      OR EXISTS (SELECT 1 FROM public."ProviderOperationObservation" WHERE "operationId" = NEW."operationId"
        AND kind IN ('PROVIDER_ACKNOWLEDGED', 'PROVIDER_REJECTED', 'OUTCOME_UNKNOWN')) THEN
      RAISE EXCEPTION 'Provider observation conflicts with operation state.';
    END IF;
    IF (NEW.kind = 'PROVIDER_ACKNOWLEDGED' AND NEW."reasonCode" IS NOT NULL)
      OR (NEW.kind = 'PROVIDER_REJECTED' AND (NEW."reasonCode" IS NULL OR NEW."reasonCode" NOT IN ('PROVIDER_REJECTED', 'THROTTLED')))
      OR (NEW.kind = 'OUTCOME_UNKNOWN' AND (NEW."reasonCode" IS NULL OR NEW."reasonCode" NOT IN ('PROVIDER_UNAVAILABLE', 'TIMEOUT', 'UNRECOGNIZED_RESPONSE'))) THEN
      RAISE EXCEPTION 'Invalid provider observation.';
    END IF;
  END IF;
  NEW."createdAt" := statement_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.roofing_protect_provider_journal()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Provider journal history is append-only.';
END;
$$;

CREATE FUNCTION public.roofing_validate_provider_reference()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Only the table-owning privileged projector may append native references.
  -- RLS bypass/service_role is intentionally insufficient, even if accidentally
  -- granted INSERT. Phase 6 must keep its definer/projector inaccessible to HTTP.
  IF current_user::regrole::oid <> (SELECT relowner FROM pg_catalog.pg_class WHERE oid = TG_RELID) THEN
    RAISE EXCEPTION 'Privileged provider projection required.';
  END IF;
  IF NEW."captureTransactionId" <> pg_current_xact_id()::text THEN
    RAISE EXCEPTION 'Provider transaction reference must originate in this transaction.';
  END IF;
  IF NEW.capture = 'PROVIDER_TRANSACTION' THEN
    IF NEW."providerTransactionId" IS NOT NULL AND NEW."providerTransactionId" <> pg_current_xact_id()::text THEN
      RAISE EXCEPTION 'Provider transaction reference must originate in this transaction.';
    END IF;
    NEW."providerTransactionId" := pg_current_xact_id()::text;
  ELSIF NEW."providerTransactionId" IS NOT NULL THEN
    RAISE EXCEPTION 'Replay cannot invent an original provider transaction.';
  END IF;
  NEW."createdAt" := statement_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ProviderOperation_validate" BEFORE INSERT ON public."ProviderOperation"
FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_provider_operation();
CREATE TRIGGER "ProviderOperationObservation_validate" BEFORE INSERT ON public."ProviderOperationObservation"
FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_provider_observation();
CREATE TRIGGER "ProviderTransactionReference_validate" BEFORE INSERT ON public."ProviderTransactionReference"
FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_provider_reference();

CREATE TRIGGER "ProviderOperation_immutable" BEFORE UPDATE OR DELETE ON public."ProviderOperation"
FOR EACH ROW EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderOperation_no_truncate" BEFORE TRUNCATE ON public."ProviderOperation"
FOR EACH STATEMENT EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderOperationObservation_immutable" BEFORE UPDATE OR DELETE ON public."ProviderOperationObservation"
FOR EACH ROW EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderOperationObservation_no_truncate" BEFORE TRUNCATE ON public."ProviderOperationObservation"
FOR EACH STATEMENT EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderTransactionReference_immutable" BEFORE UPDATE OR DELETE ON public."ProviderTransactionReference"
FOR EACH ROW EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderTransactionReference_no_truncate" BEFORE TRUNCATE ON public."ProviderTransactionReference"
FOR EACH STATEMENT EXECUTE FUNCTION public.roofing_protect_provider_journal();

ALTER TABLE public."ProviderOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderOperationObservation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProviderTransactionReference" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."ProviderOperation", public."ProviderOperationObservation", public."ProviderTransactionReference" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.roofing_provider_operation_contract(), public.roofing_validate_provider_operation(),
  public.roofing_validate_provider_observation(), public.roofing_protect_provider_journal(), public.roofing_validate_provider_reference() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public."ProviderOperation", public."ProviderOperationObservation", public."ProviderTransactionReference" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public."ProviderOperation", public."ProviderOperationObservation", public."ProviderTransactionReference" FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public."ProviderOperation", public."ProviderOperationObservation", public."ProviderTransactionReference" FROM service_role;
    GRANT SELECT, INSERT ON public."ProviderOperation", public."ProviderOperationObservation" TO service_role;
    GRANT SELECT ON public."ProviderTransactionReference" TO service_role;
  END IF;
END;
$$;
