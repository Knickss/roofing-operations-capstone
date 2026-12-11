-- CreateEnum
CREATE TYPE "AuditCategory" AS ENUM ('BUSINESS', 'SECURITY');

-- CreateEnum
CREATE TYPE "AuditGroup" AS ENUM ('ACCOUNTS_PERMISSIONS', 'SIGN_IN_VERIFICATION', 'INVENTORY', 'QUOTATIONS', 'SALES', 'EXPORTS');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'FAILED', 'BLOCKED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'UNAUTHENTICATED', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditSource" AS ENUM ('APP', 'CLI', 'DATABASE', 'SUPABASE', 'REPLAY');

-- AlterTable
ALTER TABLE "AccountChangeLog" ADD COLUMN     "actorName" VARCHAR(100),
ADD COLUMN     "actorRole" "UserRole",
ADD COLUMN     "actorType" "AuditActorType",
ADD COLUMN     "category" "AuditCategory",
ADD COLUMN     "correlationId" UUID,
ADD COLUMN     "details" JSONB,
ADD COLUMN     "eventKey" VARCHAR(200),
ADD COLUMN     "eventVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "group" "AuditGroup",
ADD COLUMN     "outcome" "AuditOutcome",
ADD COLUMN     "source" "AuditSource",
ADD COLUMN     "subjectId" UUID,
ADD COLUMN     "subjectName" VARCHAR(100),
ADD COLUMN     "subjectRole" "UserRole",
ADD COLUMN     "targetId" VARCHAR(128),
ADD COLUMN     "targetName" VARCHAR(200),
ADD COLUMN     "targetReference" VARCHAR(128),
ADD COLUMN     "targetType" VARCHAR(32),
ALTER COLUMN "targetUserId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "AccountChangeLog_eventKey_key" ON "AccountChangeLog"("eventKey");

-- CreateIndex
CREATE INDEX "AccountChangeLog_createdAt_id_idx" ON "AccountChangeLog"("createdAt", "id");

-- CreateIndex
CREATE INDEX "AccountChangeLog_category_group_createdAt_id_idx" ON "AccountChangeLog"("category", "group", "createdAt", "id");

-- CreateIndex
CREATE INDEX "AccountChangeLog_action_createdAt_idx" ON "AccountChangeLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AccountChangeLog_subjectId_createdAt_idx" ON "AccountChangeLog"("subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "AccountChangeLog_correlationId_idx" ON "AccountChangeLog"("correlationId");
-- Generated from lib/audit via scripts/render-audit-contract.ts.
CREATE OR REPLACE FUNCTION public.roofing_audit_contract()
RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $audit_contract$
  SELECT $audit_json${
  "envelope": {
    "type": "object",
    "properties": {
      "action": {
        "type": "string",
        "maxLength": 64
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
        "type": "optional",
        "inner": {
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
        }
      },
      "target": {
        "type": "object",
        "properties": {
          "type": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "ACCOUNT",
              "AUTHENTICATION",
              "MATERIAL"
            ]
          },
          "id": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 128
            }
          },
          "reference": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 128
            }
          },
          "name": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 200
            }
          },
          "accountUserId": {
            "type": "optional",
            "inner": {
              "type": "nullable",
              "inner": {
                "type": "string",
                "maxLength": 36,
                "format": "uuid"
              }
            }
          }
        }
      },
      "outcome": {
        "type": "string",
        "maxLength": 64,
        "values": [
          "SUCCESS",
          "FAILED",
          "BLOCKED",
          "UNKNOWN"
        ]
      },
      "source": {
        "type": "string",
        "maxLength": 64,
        "values": [
          "APP",
          "CLI",
          "DATABASE",
          "SUPABASE",
          "REPLAY"
        ]
      },
      "correlationId": {
        "type": "optional",
        "inner": {
          "type": "nullable",
          "inner": {
            "type": "string",
            "maxLength": 36,
            "format": "uuid"
          }
        }
      },
      "eventKey": {
        "type": "optional",
        "inner": {
          "type": "nullable",
          "inner": {
            "type": "string",
            "maxLength": 200
          }
        }
      }
    }
  },
  "actions": {
    "ACCOUNT_CREATED": {
      "label": "Account created",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "profile": {
            "type": "object",
            "properties": {
              "displayName": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "role": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "OWNER",
                  "ADMIN",
                  "EMPLOYEE"
                ]
              },
              "isActive": {
                "type": "boolean"
              }
            }
          }
        }
      }
    },
    "ROLE_CHANGED": {
      "label": "Account role changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "role": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "OWNER",
                  "ADMIN",
                  "EMPLOYEE"
                ]
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "role": {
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
      }
    },
    "DISPLAY_NAME_CHANGED": {
      "label": "Account name changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "displayName": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "displayName": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              }
            }
          }
        }
      }
    },
    "ACCOUNT_DEACTIVATED": {
      "label": "Account deactivated",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "isActive": {
                "type": "boolean"
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "isActive": {
                "type": "boolean"
              }
            }
          }
        }
      }
    },
    "ACCOUNT_REACTIVATED": {
      "label": "Account reactivated",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "isActive": {
                "type": "boolean"
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "isActive": {
                "type": "boolean"
              }
            }
          }
        }
      }
    },
    "OWNERSHIP_TRANSFERRED": {
      "label": "Ownership transferred",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "previousOwner": {
            "type": "object",
            "properties": {
              "userId": {
                "type": "string",
                "maxLength": 36,
                "format": "uuid"
              },
              "displayName": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "role": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "OWNER",
                  "ADMIN",
                  "EMPLOYEE"
                ]
              }
            }
          },
          "newOwner": {
            "type": "object",
            "properties": {
              "userId": {
                "type": "string",
                "maxLength": 36,
                "format": "uuid"
              },
              "displayName": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "role": {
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
      }
    },
    "OWNER_PROMOTED": {
      "label": "Owner promoted",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "role": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "OWNER",
                  "ADMIN",
                  "EMPLOYEE"
                ]
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "role": {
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
      }
    },
    "AUTH_BAN_SYNCHRONIZED": {
      "label": "Account ban synchronized",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "banned": {
            "type": "boolean"
          },
          "reasonCode": {
            "type": "optional",
            "inner": {
              "type": "string",
              "maxLength": 64,
              "values": [
                "PROVIDER_REJECTED",
                "PROVIDER_UNAVAILABLE"
              ]
            }
          }
        }
      }
    },
    "PASSWORD_AUTHENTICATION": {
      "label": "Password checked",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "purpose": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "LOGIN",
              "CURRENT_PASSWORD"
            ]
          },
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "ACCEPTED",
              "VERIFICATION_REQUIRED",
              "INVALID_CREDENTIALS",
              "ACCOUNT_DISABLED",
              "THROTTLED",
              "PROVIDER_UNAVAILABLE"
            ]
          }
        }
      }
    },
    "LOGIN_COMPLETED": {
      "label": "Logged in",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "verificationRequired": {
            "type": "boolean"
          }
        }
      }
    },
    "PASSWORD_CHANGED": {
      "label": "Password changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "changed": {
            "type": "boolean"
          }
        }
      }
    },
    "PASSWORD_RESET": {
      "label": "Password reset",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "changed": {
            "type": "boolean"
          }
        }
      }
    },
    "EMAIL_CHANGE_REQUESTED": {
      "label": "Email change requested",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "requestedEmail": {
            "type": "string",
            "maxLength": 254
          },
          "confirmationRequired": {
            "type": "boolean"
          }
        }
      }
    },
    "SECURITY_ACTION_DENIED": {
      "label": "Security action denied",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "requestedAction": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "MANAGE_ACCOUNT",
              "TRANSFER_OWNERSHIP",
              "CHANGE_PASSWORD",
              "CHANGE_EMAIL",
              "MANAGE_CATALOG",
              "ADJUST_STOCK",
              "MANAGE_QUOTATION",
              "CHECKOUT",
              "RECORD_PAYMENT",
              "VOID_SALE",
              "EXPORT"
            ]
          },
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "UNAUTHENTICATED",
              "INSUFFICIENT_PERMISSION",
              "ACCOUNT_DISABLED",
              "VERIFICATION_REQUIRED",
              "CURRENT_PASSWORD_REJECTED"
            ]
          }
        }
      }
    },
    "MATERIAL_CREATED": {
      "label": "Material created",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "MATERIAL",
      "details": {
        "type": "object",
        "properties": {
          "after": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 200
              },
              "sku": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 128
                }
              },
              "stockQuantity": {
                "type": "number",
                "minimum": 0
              },
              "pricePerMeter": {
                "type": "number",
                "minimum": 0
              },
              "unitType": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "METER",
                  "PIECE",
                  "BOX"
                ]
              },
              "fulfillmentMode": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "STOCKED",
                  "MADE_TO_ORDER"
                ]
              },
              "availability": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "AVAILABLE",
                  "UNAVAILABLE"
                ]
              }
            }
          }
        }
      }
    },
    "MATERIAL_UPDATED": {
      "label": "Material edited",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "MATERIAL",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 200
              },
              "sku": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 128
                }
              },
              "stockQuantity": {
                "type": "number",
                "minimum": 0
              },
              "pricePerMeter": {
                "type": "number",
                "minimum": 0
              },
              "unitType": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "METER",
                  "PIECE",
                  "BOX"
                ]
              },
              "fulfillmentMode": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "STOCKED",
                  "MADE_TO_ORDER"
                ]
              },
              "availability": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "AVAILABLE",
                  "UNAVAILABLE"
                ]
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 200
              },
              "sku": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 128
                }
              },
              "stockQuantity": {
                "type": "number",
                "minimum": 0
              },
              "pricePerMeter": {
                "type": "number",
                "minimum": 0
              },
              "unitType": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "METER",
                  "PIECE",
                  "BOX"
                ]
              },
              "fulfillmentMode": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "STOCKED",
                  "MADE_TO_ORDER"
                ]
              },
              "availability": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "AVAILABLE",
                  "UNAVAILABLE"
                ]
              }
            }
          }
        }
      }
    },
    "MATERIAL_DELETED": {
      "label": "Material permanently deleted",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "MATERIAL",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "name": {
                "type": "string",
                "maxLength": 200
              },
              "sku": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 128
                }
              },
              "stockQuantity": {
                "type": "number",
                "minimum": 0
              },
              "pricePerMeter": {
                "type": "number",
                "minimum": 0
              },
              "unitType": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "METER",
                  "PIECE",
                  "BOX"
                ]
              },
              "fulfillmentMode": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "STOCKED",
                  "MADE_TO_ORDER"
                ]
              },
              "availability": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "AVAILABLE",
                  "UNAVAILABLE"
                ]
              }
            }
          }
        }
      }
    }
  },
  "legacyActions": {
    "ACCOUNT_CREATED": {
      "label": "Account created",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "email",
        "displayName",
        "role",
        "isActive"
      ]
    },
    "ROLE_CHANGED": {
      "label": "Account role changed",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "email",
        "displayName",
        "role",
        "isActive"
      ]
    },
    "ACCOUNT_DEACTIVATED": {
      "label": "Account deactivated",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "isActive"
      ]
    },
    "ACCOUNT_REACTIVATED": {
      "label": "Account reactivated",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "isActive"
      ]
    },
    "OWNER_PROMOTED": {
      "label": "Owner promoted",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "role",
        "isActive"
      ]
    },
    "OWNER_TRANSFERRED_IN": {
      "label": "Ownership received (legacy)",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "role",
        "isActive"
      ]
    },
    "OWNER_TRANSFERRED_OUT": {
      "label": "Ownership relinquished (legacy)",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "role",
        "isActive"
      ]
    },
    "PASSWORD_CHANGED": {
      "label": "Password changed",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "changed"
      ]
    },
    "PASSWORD_RESET": {
      "label": "Password reset",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "changed",
        "resetByBootstrapCommand"
      ]
    },
    "EMAIL_CHANGE_REQUESTED": {
      "label": "Email change requested",
      "group": "ACCOUNTS_PERMISSIONS",
      "fields": [
        "email",
        "requestedEmail",
        "confirmationRequired"
      ]
    }
  }
}$audit_json$::jsonb;
$audit_contract$;

-- Validate only the bounded JSON vocabulary generated above. Errors never
-- include field values, request bodies, or provider exceptions.
CREATE FUNCTION public.roofing_validate_audit_value(p_value JSONB, p_schema JSONB)
RETURNS VOID LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  value_type TEXT := p_schema->>'type';
  item RECORD;
  text_value TEXT;
  number_value NUMERIC;
BEGIN
  IF value_type = 'optional' THEN
    IF p_value IS NULL THEN RETURN; END IF;
    PERFORM public.roofing_validate_audit_value(p_value, p_schema->'inner');
    RETURN;
  ELSIF value_type = 'nullable' THEN
    IF p_value = 'null'::jsonb THEN RETURN; END IF;
    PERFORM public.roofing_validate_audit_value(p_value, p_schema->'inner');
    RETURN;
  END IF;

  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM value_type THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;

  IF value_type = 'string' THEN
    text_value := p_value #>> '{}';
    -- Match JavaScript trim's non-ASCII whitespace as well as ordinary spaces.
    -- ASCII controls (including tabs/newlines) are rejected separately.
    IF btrim(text_value, ' ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') = '' OR text_value ~ '[[:cntrl:]]'
      OR char_length(text_value) > (p_schema->>'maxLength')::integer
      OR (p_schema ? 'values' AND NOT ((p_schema->'values') ? text_value))
      OR (p_schema->>'format' = 'uuid' AND text_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF value_type = 'number' THEN
    number_value := (p_value #>> '{}')::numeric;
    IF abs(number_value) > 1.7976931348623157e308::numeric
      OR (p_schema ? 'minimum' AND number_value < (p_schema->>'minimum')::numeric)
      OR (p_schema->>'integer' = 'true' AND (trunc(number_value) <> number_value OR abs(number_value) > 9007199254740991)) THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF value_type = 'object' THEN
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS k(key)
      WHERE NOT ((p_schema->'properties') ? k.key)) THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    FOR item IN SELECT key, value FROM jsonb_each(p_schema->'properties') LOOP
      PERFORM public.roofing_validate_audit_value(p_value->item.key, item.value);
    END LOOP;
  ELSIF value_type = 'array' THEN
    IF jsonb_array_length(p_value) > (p_schema->>'maxItems')::integer THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_value) LOOP
      PERFORM public.roofing_validate_audit_value(item.value, p_schema->'items');
    END LOOP;
  ELSIF value_type <> 'boolean' THEN
    RAISE EXCEPTION 'Invalid audit event schema.' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- This definer function only validates JSON. It does not read application data
-- or write tables. Callers need no privileges on the internal contract helpers.
CREATE FUNCTION public.roofing_validate_audit_event(p_event JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  definition JSONB := public.roofing_audit_contract()->'actions'->(p_event->>'action');
  actor JSONB := p_event->'actor';
  target JSONB := p_event->'target';
BEGIN
  IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR definition IS NULL THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.roofing_validate_audit_value(p_event - 'details', public.roofing_audit_contract()->'envelope');
  PERFORM public.roofing_validate_audit_value(p_event->'details', definition->'details');
  IF octet_length((p_event->'details')::text) > 16384
    OR target->>'type' IS DISTINCT FROM definition->>'targetType'
    OR (target->>'type' = 'MATERIAL' AND (target->>'id' IS NULL OR target->>'name' IS NULL)) THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;

  IF actor->>'type' = 'USER' THEN
    IF actor->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR actor->>'role' IS NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF actor->>'type' = 'UNAUTHENTICATED' THEN
    IF actor->>'id' <> 'unauthenticated' OR actor->>'name' IS NOT NULL OR actor->>'role' IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF actor->>'id' !~ '^system:[a-z0-9][a-z0-9:_-]*$' OR actor->>'name' IS NULL OR actor->>'role' IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF target->>'accountUserId' IS NOT NULL AND (
    target->>'type' <> 'ACCOUNT' OR lower(target->>'id') IS DISTINCT FROM lower(target->>'accountUserId')
    OR lower(p_event->'subject'->>'id') IS DISTINCT FROM lower(target->>'accountUserId')) THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- Legacy writers retain their original columns and payload types. Permit only
-- their known scalar fields on NEW inserts; do not inspect or rewrite old rows.
CREATE FUNCTION public.roofing_validate_legacy_audit_snapshot(p_action TEXT, p_snapshot JSONB)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE allowed_fields JSONB := COALESCE(public.roofing_audit_contract()->'legacyActions'->p_action->'fields', '[]'::jsonb);
BEGIN
  IF p_snapshot IS NULL OR p_snapshot = 'null'::jsonb THEN RETURN; END IF;
  IF jsonb_typeof(p_snapshot) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid legacy audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_snapshot) AS item
    WHERE NOT (allowed_fields ? item.key) OR jsonb_typeof(item.value) NOT IN ('string', 'boolean', 'null')) THEN
    RAISE EXCEPTION 'Invalid legacy audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

CREATE FUNCTION public.roofing_validate_account_audit_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE definition JSONB;
BEGIN
  IF NEW."eventVersion" = 0 THEN
    -- Keep old Prisma/CLI writers compatible, but do not let a malformed new
    -- event silently opt into the legacy contract by omitting its version.
    IF NEW."targetUserId" IS NULL OR EXISTS (
      SELECT 1 FROM jsonb_each(to_jsonb(NEW) - ARRAY['id', 'actorId', 'targetUserId', 'action', 'before', 'after', 'createdAt', 'eventVersion'])
      WHERE value <> 'null'::jsonb
    ) THEN
      RAISE EXCEPTION 'Invalid legacy audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    PERFORM public.roofing_validate_legacy_audit_snapshot(NEW."action", NEW."before");
    PERFORM public.roofing_validate_legacy_audit_snapshot(NEW."action", NEW."after");
    RETURN NEW;
  END IF;
  IF NEW."eventVersion" <> 1 OR NEW."before" IS NOT NULL OR NEW."after" IS NOT NULL
    OR (NEW."subjectId" IS NULL AND (NEW."subjectName" IS NOT NULL OR NEW."subjectRole" IS NOT NULL)) THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  definition := public.roofing_audit_contract()->'actions'->NEW."action";
  IF NEW."category"::text IS DISTINCT FROM definition->>'category'
    OR NEW."group"::text IS DISTINCT FROM definition->>'group' THEN
    RAISE EXCEPTION 'Invalid audit event classification.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.roofing_validate_audit_event(jsonb_build_object(
    'action', NEW."action", 'outcome', NEW."outcome", 'source', NEW."source",
    'actor', jsonb_build_object('type', NEW."actorType", 'id', NEW."actorId", 'name', NEW."actorName", 'role', NEW."actorRole"),
    'subject', CASE WHEN NEW."subjectId" IS NULL THEN 'null'::jsonb ELSE jsonb_build_object('id', NEW."subjectId", 'name', NEW."subjectName", 'role', NEW."subjectRole") END,
    'target', jsonb_build_object('type', NEW."targetType", 'id', NEW."targetId", 'reference', NEW."targetReference", 'name', NEW."targetName", 'accountUserId', NEW."targetUserId"),
    'details', NEW."details", 'correlationId', NEW."correlationId", 'eventKey', NEW."eventKey"
  ));
  -- Prisma's existing timestamp column has no timezone. Always put UTC in it
  -- for new events, independently of the SQL caller's session timezone.
  NEW."createdAt" := statement_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE TRIGGER "AccountChangeLog_validate_event"
BEFORE INSERT ON public."AccountChangeLog"
FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_account_audit_insert();

-- SECURITY INVOKER is intentional: this SQL path cannot bypass table grants or
-- RLS. Use it inside the caller's mutation transaction, including CLI/trigger
-- transactions. There is no upsert UPDATE and no caught unique violation to
-- poison a Prisma transaction. A reused key with different content is an error.
CREATE FUNCTION public.roofing_append_audit_event(p_event JSONB)
RETURNS TABLE(id TEXT, inserted BOOLEAN)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  definition JSONB;
  proposed public."AccountChangeLog"%ROWTYPE;
  existing public."AccountChangeLog"%ROWTYPE;
  written_id TEXT;
BEGIN
  PERFORM public.roofing_validate_audit_event(p_event);
  definition := public.roofing_audit_contract()->'actions'->(p_event->>'action');
  proposed := jsonb_populate_record(NULL::public."AccountChangeLog", jsonb_build_object(
    'id', gen_random_uuid()::text, 'actorId', p_event->'actor'->>'id',
    'targetUserId', p_event->'target'->>'accountUserId', 'action', p_event->>'action',
    'eventVersion', 1, 'category', definition->>'category', 'group', definition->>'group',
    'outcome', p_event->>'outcome', 'source', p_event->>'source',
    'actorType', p_event->'actor'->>'type', 'actorName', p_event->'actor'->>'name', 'actorRole', p_event->'actor'->>'role',
    'subjectId', p_event->'subject'->>'id', 'subjectName', p_event->'subject'->>'name', 'subjectRole', p_event->'subject'->>'role',
    'targetType', p_event->'target'->>'type', 'targetId', p_event->'target'->>'id',
    'targetReference', p_event->'target'->>'reference', 'targetName', p_event->'target'->>'name',
    'details', p_event->'details', 'correlationId', p_event->>'correlationId', 'eventKey', p_event->>'eventKey',
    'createdAt', statement_timestamp() AT TIME ZONE 'UTC'
  ));
  INSERT INTO public."AccountChangeLog" SELECT (proposed).*
  ON CONFLICT ("eventKey") DO NOTHING
  RETURNING "AccountChangeLog"."id" INTO written_id;
  IF written_id IS NOT NULL THEN
    RETURN QUERY SELECT written_id, true;
    RETURN;
  END IF;

  -- A separate statement sees a concurrently committed winner at READ COMMITTED.
  SELECT * INTO existing FROM public."AccountChangeLog" AS a WHERE a."eventKey" = proposed."eventKey";
  IF NOT FOUND OR (to_jsonb(existing) - ARRAY['id', 'createdAt']) IS DISTINCT FROM (to_jsonb(proposed) - ARRAY['id', 'createdAt']) THEN
    RAISE EXCEPTION 'Audit event key conflicts with an existing event.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN QUERY SELECT existing."id", false;
END;
$$;

-- Preserve the existing append-only UPDATE/DELETE/TRUNCATE triggers, account
-- FK, RLS, and browser-role restrictions. The SQL writer adds no browser grant.
REVOKE ALL ON FUNCTION public.roofing_audit_contract(), public.roofing_validate_audit_value(jsonb, jsonb), public.roofing_validate_audit_event(jsonb), public.roofing_validate_legacy_audit_snapshot(text, jsonb), public.roofing_validate_account_audit_insert(), public.roofing_append_audit_event(jsonb) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.roofing_audit_contract(), public.roofing_validate_audit_event(jsonb), public.roofing_append_audit_event(jsonb) TO service_role;
  END IF;
END;
$$;
