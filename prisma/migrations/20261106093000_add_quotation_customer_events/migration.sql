-- AlterTable
ALTER TABLE "QuotationDraft" ADD COLUMN     "revisionNote" TEXT,
ADD COLUMN     "revisionOfId" TEXT;

-- AlterTable
ALTER TABLE "Quotation" ADD COLUMN     "customerPresentedAt" TIMESTAMP(3),
ADD COLUMN     "effectiveAcceptanceId" TEXT,
ADD COLUMN     "revisionOfId" TEXT,
ADD COLUMN     "supersededById" TEXT;

-- AlterTable
ALTER TABLE "QuotationItem" ADD COLUMN     "fulfillmentModeSnapshot" "FulfillmentMode";

-- CreateTable
CREATE TABLE "QuotationCustomerEvent" (
    "id" TEXT NOT NULL,
    "sequence" SERIAL NOT NULL,
    "quotationId" TEXT NOT NULL,
    "quotationVersion" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL,
    "happenedAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedByUserId" UUID NOT NULL,
    "staffName" TEXT,
    "staffRole" TEXT NOT NULL,
    "customerName" TEXT,
    "method" TEXT,
    "reference" TEXT,
    "reason" TEXT,
    "relatedQuotationId" TEXT,
    "relatedDraftId" TEXT,
    "requestId" TEXT NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,

    CONSTRAINT "QuotationCustomerEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QuotationCustomerEvent_sequence_key" ON "QuotationCustomerEvent"("sequence");

-- CreateIndex
CREATE INDEX "QuotationCustomerEvent_quotationId_sequence_idx" ON "QuotationCustomerEvent"("quotationId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "QuotationCustomerEvent_quotationId_requestId_key" ON "QuotationCustomerEvent"("quotationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_effectiveAcceptanceId_key" ON "Quotation"("effectiveAcceptanceId");

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_supersededById_key" ON "Quotation"("supersededById");

-- AddForeignKey
ALTER TABLE "QuotationDraft" ADD CONSTRAINT "QuotationDraft_revisionOfId_fkey" FOREIGN KEY ("revisionOfId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_effectiveAcceptanceId_fkey" FOREIGN KEY ("effectiveAcceptanceId") REFERENCES "QuotationCustomerEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_revisionOfId_fkey" FOREIGN KEY ("revisionOfId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationCustomerEvent" ADD CONSTRAINT "QuotationCustomerEvent_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationCustomerEvent" ADD CONSTRAINT "QuotationCustomerEvent_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "UserProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No historical Approved record is backfilled into customer acceptance.
-- Existing quotations and sales retain their original data and audit history.
ALTER TABLE public."QuotationCustomerEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."QuotationCustomerEvent" FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.roofing_customer_event_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
  RAISE EXCEPTION 'Quotation customer history is append-only.';
END $$;
REVOKE ALL ON FUNCTION public.roofing_customer_event_append_only() FROM PUBLIC;
CREATE TRIGGER "QuotationCustomerEvent_append_only" BEFORE UPDATE OR DELETE ON public."QuotationCustomerEvent"
  FOR EACH ROW EXECUTE FUNCTION public.roofing_customer_event_append_only();
CREATE TRIGGER "QuotationCustomerEvent_no_truncate" BEFORE TRUNCATE ON public."QuotationCustomerEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION public.roofing_customer_event_append_only();
ALTER TABLE public."QuotationCustomerEvent" ADD CONSTRAINT "QuotationCustomerEvent_type_check"
  CHECK (type IN ('PRESENTED','ACCEPTED','DECLINED','WITHDRAWN','REOPENED','REVISION_STARTED','REVISION_CREATED','SUPERSEDED'));
ALTER TABLE public."QuotationCustomerEvent" ADD CONSTRAINT "QuotationCustomerEvent_time_check" CHECK ("happenedAt" <= "recordedAt");
CREATE FUNCTION public.roofing_validate_effective_acceptance() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
  IF NEW."effectiveAcceptanceId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."QuotationCustomerEvent" e WHERE e.id = NEW."effectiveAcceptanceId"
      AND e."quotationId" = NEW.id AND e.type = 'ACCEPTED'
  ) THEN RAISE EXCEPTION 'Effective acceptance must reference this quotation customer acceptance.'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.roofing_validate_effective_acceptance() FROM PUBLIC;
CREATE TRIGGER "Quotation_validate_acceptance" BEFORE INSERT OR UPDATE OF "effectiveAcceptanceId" ON public."Quotation"
  FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_effective_acceptance();
DO $$ DECLARE role_name TEXT; BEGIN
  FOREACH role_name IN ARRAY ARRAY['roofing_app','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public."QuotationCustomerEvent" FROM %I', role_name);
      EXECUTE format('GRANT SELECT, INSERT ON public."QuotationCustomerEvent" TO %I', role_name);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public."QuotationCustomerEvent_sequence_seq" TO %I', role_name);
      EXECUTE format('CREATE POLICY "customer_history_%s_read" ON public."QuotationCustomerEvent" FOR SELECT TO %I USING (true)', role_name, role_name);
      EXECUTE format('CREATE POLICY "customer_history_%s_append" ON public."QuotationCustomerEvent" FOR INSERT TO %I WITH CHECK (true)', role_name, role_name);
    END IF;
  END LOOP;
END $$;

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
              "MATERIAL",
              "CATALOG",
              "QUOTATION",
              "QUOTATION_DRAFT",
              "SALE",
              "EXPORT",
              "BUSINESS_SETTINGS"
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
    "BUSINESS_SETTINGS_UPDATED": {
      "label": "Business settings updated",
      "category": "BUSINESS",
      "group": "SETTINGS",
      "targetType": "BUSINESS_SETTINGS",
      "detailsMaxBytes": 131072,
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "legalName": {
                "type": "string",
                "maxLength": 200
              },
              "tradeName": {
                "type": "string",
                "maxLength": 200
              },
              "tagline": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 200
                }
              },
              "addressLines": {
                "type": "array",
                "maxItems": 6,
                "items": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "phone": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 50
                }
              },
              "email": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 254
                }
              },
              "taxId": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 50
                }
              },
              "logoDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "quotationTerms": {
                "type": "array",
                "maxItems": 8,
                "items": {
                  "type": "string",
                  "maxLength": 600
                }
              },
              "paymentInstructions": {
                "type": "array",
                "maxItems": 2000,
                "items": {
                  "type": "string",
                  "maxLength": 2000
                }
              },
              "receiptFooter": {
                "type": "array",
                "maxItems": 500,
                "items": {
                  "type": "string",
                  "maxLength": 500
                }
              },
              "operatingDefaults": {
                "type": "optional",
                "inner": {
                  "type": "object",
                  "properties": {
                    "initialPaymentPercent": {
                      "type": "number",
                      "minimum": 0.01
                    },
                    "balanceDueDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 1
                    },
                    "acceptedPaymentMethods": {
                      "type": "array",
                      "maxItems": 3,
                      "items": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "CASH",
                          "GCASH",
                          "BANK_TRANSFER"
                        ]
                      }
                    },
                    "defaultDeliveryFee": {
                      "type": "number",
                      "minimum": 0
                    },
                    "quotationValidityDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 0
                    },
                    "defaultLowStockLevel": {
                      "type": "number",
                      "minimum": 0
                    },
                    "estimatorPitchDegrees": {
                      "type": "number",
                      "minimum": 0
                    },
                    "estimatorLengthMode": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "HORIZONTAL_RUN",
                        "SLOPE_LENGTH"
                      ]
                    },
                    "estimatorRedirectToDrafts": {
                      "type": "optional",
                      "inner": {
                        "type": "boolean"
                      }
                    },
                    "quotationsDefaultTab": {
                      "type": "optional",
                      "inner": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "drafts",
                          "active",
                          "sold",
                          "rejected",
                          "archived"
                        ]
                      }
                    },
                    "posQuotationsDefaultTab": {
                      "type": "optional",
                      "inner": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "approved",
                          "outstanding"
                        ]
                      }
                    }
                  }
                }
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "legalName": {
                "type": "string",
                "maxLength": 200
              },
              "tradeName": {
                "type": "string",
                "maxLength": 200
              },
              "tagline": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 200
                }
              },
              "addressLines": {
                "type": "array",
                "maxItems": 6,
                "items": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "phone": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 50
                }
              },
              "email": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 254
                }
              },
              "taxId": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 50
                }
              },
              "logoDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "quotationTerms": {
                "type": "array",
                "maxItems": 8,
                "items": {
                  "type": "string",
                  "maxLength": 600
                }
              },
              "paymentInstructions": {
                "type": "array",
                "maxItems": 2000,
                "items": {
                  "type": "string",
                  "maxLength": 2000
                }
              },
              "receiptFooter": {
                "type": "array",
                "maxItems": 500,
                "items": {
                  "type": "string",
                  "maxLength": 500
                }
              },
              "operatingDefaults": {
                "type": "optional",
                "inner": {
                  "type": "object",
                  "properties": {
                    "initialPaymentPercent": {
                      "type": "number",
                      "minimum": 0.01
                    },
                    "balanceDueDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 1
                    },
                    "acceptedPaymentMethods": {
                      "type": "array",
                      "maxItems": 3,
                      "items": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "CASH",
                          "GCASH",
                          "BANK_TRANSFER"
                        ]
                      }
                    },
                    "defaultDeliveryFee": {
                      "type": "number",
                      "minimum": 0
                    },
                    "quotationValidityDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 0
                    },
                    "defaultLowStockLevel": {
                      "type": "number",
                      "minimum": 0
                    },
                    "estimatorPitchDegrees": {
                      "type": "number",
                      "minimum": 0
                    },
                    "estimatorLengthMode": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "HORIZONTAL_RUN",
                        "SLOPE_LENGTH"
                      ]
                    },
                    "estimatorRedirectToDrafts": {
                      "type": "optional",
                      "inner": {
                        "type": "boolean"
                      }
                    },
                    "quotationsDefaultTab": {
                      "type": "optional",
                      "inner": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "drafts",
                          "active",
                          "sold",
                          "rejected",
                          "archived"
                        ]
                      }
                    },
                    "posQuotationsDefaultTab": {
                      "type": "optional",
                      "inner": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "approved",
                          "outstanding"
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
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
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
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
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGIN_CODE_SENT": {
      "label": "Verification code requested",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "resend": {
            "type": "boolean"
          },
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "SENT",
              "RESEND_COOLDOWN",
              "THROTTLED",
              "PROVIDER_REJECTED",
              "PROVIDER_UNAVAILABLE",
              "ATTEMPT_LIMIT",
              "CHALLENGE_EXPIRED",
              "LOGIN_REQUIRED",
              "ACCOUNT_DISABLED"
            ]
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGIN_CODE_VERIFIED": {
      "label": "Verification code checked",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "ACCEPTED",
              "INVALID_CODE",
              "THROTTLED",
              "PROVIDER_UNAVAILABLE",
              "ATTEMPT_LIMIT",
              "CHALLENGE_EXPIRED",
              "LOGIN_REQUIRED",
              "ACCOUNT_DISABLED"
            ]
          },
          "remainingAttempts": {
            "type": "optional",
            "inner": {
              "type": "number",
              "integer": true,
              "minimum": 0
            }
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGIN_VERIFICATION_LOCKED": {
      "label": "Sign-in verification locked",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "failures": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "windowStartedAt": {
            "type": "string",
            "maxLength": 35
          },
          "retryAt": {
            "type": "string",
            "maxLength": 35
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGIN_SESSION_FAILED": {
      "label": "Sign-in session failed",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "COOKIE_WRITE_FAILED",
              "SESSION_INSTALL_FAILED",
              "SESSION_INVALIDATED"
            ]
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGIN_CANCELLED": {
      "label": "Pending sign-in cancelled",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "request": {
            "type": "optional",
            "inner": {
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
            }
          }
        }
      }
    },
    "LOGOUT_COMPLETED": {
      "label": "Logged out",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "scope": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "ACCOUNT",
              "CURRENT"
            ]
          },
          "reasonCode": {
            "type": "optional",
            "inner": {
              "type": "string",
              "maxLength": 64,
              "values": [
                "PROVIDER_UNAVAILABLE",
                "COOKIE_WRITE_FAILED"
              ]
            }
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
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
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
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
    "RECOVERY_REQUESTED": {
      "label": "Password recovery requested",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "requested": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "EMAIL_CHANGED": {
      "label": "Email changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "changed": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "CREDENTIAL_STORAGE_CHANGED": {
      "label": "Credential storage changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "changed": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "AUTH_ACCOUNT_CREATED": {
      "label": "Authentication account created",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "exists": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "AUTH_ACCOUNT_DELETED": {
      "label": "Authentication account deleted",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "exists": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "AUTH_ACCOUNT_BAN_CHANGED": {
      "label": "Provider account ban changed",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "ACCOUNT",
      "details": {
        "type": "object",
        "properties": {
          "banned": {
            "type": "boolean"
          },
          "provider": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "sourceId": {
                  "type": "string",
                  "maxLength": 36,
                  "format": "uuid"
                },
                "recordedAt": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 35
                  }
                }
              }
            }
          }
        }
      }
    },
    "ACCOUNT_SESSIONS_INVALIDATED": {
      "label": "Account sessions invalidated",
      "category": "SECURITY",
      "group": "SIGN_IN_VERIFICATION",
      "targetType": "AUTHENTICATION",
      "details": {
        "type": "object",
        "properties": {
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "ROLE_CHANGED",
              "DEACTIVATED",
              "REACTIVATED",
              "AUTH_VERSION_CHANGED",
              "ACCOUNT_REMOVED"
            ]
          }
        }
      }
    },
    "SESSION_REVOKED": {
      "label": "Application session revoked",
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
              "RECOVERY"
            ]
          },
          "verified": {
            "type": "boolean"
          },
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "REVOKED",
              "REMOVED"
            ]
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
              "EXPORT",
              "MANAGE_BUSINESS_SETTINGS"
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
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              }
            }
          },
          "stockChange": {
            "type": "optional",
            "inner": {
              "type": "object",
              "properties": {
                "oldQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "newQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "quantityDelta": {
                  "type": "number"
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
                "reasonCode": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "STOCK_RECEIVED",
                    "CUSTOMER_RETURN",
                    "DAMAGED",
                    "THEFT",
                    "MISSING",
                    "WASTE",
                    "INTERNAL_USE",
                    "SUPPLIER_RETURN",
                    "SAMPLES",
                    "RECOUNT",
                    "OTHER",
                    "FULFILLMENT_CHANGED"
                  ]
                },
                "reasonLabel": {
                  "type": "string",
                  "maxLength": 100
                },
                "otherReason": {
                  "type": "optional",
                  "inner": {
                    "type": "string",
                    "maxLength": 500
                  }
                }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              }
            }
          }
        }
      }
    },
    "MATERIAL_ARCHIVED": {
      "label": "Material archived",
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              }
            }
          }
        }
      }
    },
    "MATERIAL_RESTORED": {
      "label": "Material restored",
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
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
              },
              "category": {
                "type": "optional",
                "inner": {
                  "type": "string",
                  "maxLength": 100
                }
              },
              "effectiveCoverage": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number"
                  }
                }
              },
              "mouldingUsableLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 1,
                    "maximum": 100000
                  }
                }
              },
              "wasteFactor": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "reorderLevel": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "minimum": 0
                }
              },
              "allowedColors": {
                "type": "optional",
                "inner": {
                  "type": "array",
                  "items": {
                    "type": "string",
                    "maxLength": 100
                  },
                  "maxItems": 50
                }
              },
              "profile": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "widthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "thicknessMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "minimum": 0
                  }
                }
              },
              "materialType": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "finish": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 200
                  }
                }
              },
              "stockLengthMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "overlapMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "minimumReusableOffcutMm": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                }
              },
              "ffdEligible": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              },
              "canSellDirectly": {
                "type": "optional",
                "inner": {
                  "type": "boolean"
                }
              }
            }
          }
        }
      }
    },
    "STOCK_ADJUSTED": {
      "label": "Stock adjusted",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "MATERIAL",
      "details": {
        "type": "object",
        "properties": {
          "oldQuantity": {
            "type": "number",
            "minimum": 0
          },
          "newQuantity": {
            "type": "number",
            "minimum": 0
          },
          "quantityDelta": {
            "type": "number"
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
          "reasonCode": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "STOCK_RECEIVED",
              "CUSTOMER_RETURN",
              "DAMAGED",
              "THEFT",
              "MISSING",
              "WASTE",
              "INTERNAL_USE",
              "SUPPLIER_RETURN",
              "SAMPLES",
              "RECOUNT",
              "OTHER",
              "FULFILLMENT_CHANGED"
            ]
          },
          "reasonLabel": {
            "type": "string",
            "maxLength": 100
          },
          "otherReason": {
            "type": "optional",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          }
        }
      }
    },
    "CATALOG_IMPORTED": {
      "label": "Catalog import completed",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "CATALOG",
      "details": {
        "type": "object",
        "properties": {
          "selected": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "inserted": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "updated": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "unchanged": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "coverageBackfilled": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "unavailableOnly": {
            "type": "boolean"
          }
        }
      }
    },
    "QUOTATION_DRAFT_CREATED": {
      "label": "Shared quotation draft saved",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION_DRAFT",
      "details": {
        "type": "object",
        "properties": {
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "roofTakeoffCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "spandrelTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "deckingTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "mouldingSelectionCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "runCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "addOnCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "contingencyCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "configurationDigest": {
                "type": "string",
                "maxLength": 64
              },
              "preview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "ROOF",
                        "RUN",
                        "ADD_ON",
                        "SPANDREL",
                        "DECKING"
                      ]
                    },
                    "label": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "widthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "lengthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "pitchDegrees": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "quantity": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "moulding": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "materialId": {
                            "type": "string",
                            "maxLength": 128
                          },
                          "selectedColor": {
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
                }
              }
            }
          }
        }
      }
    },
    "QUOTATION_DRAFT_UPDATED": {
      "label": "Shared quotation draft edited",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION_DRAFT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "roofTakeoffCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "spandrelTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "deckingTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "mouldingSelectionCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "runCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "addOnCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "contingencyCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "configurationDigest": {
                "type": "string",
                "maxLength": 64
              },
              "preview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "ROOF",
                        "RUN",
                        "ADD_ON",
                        "SPANDREL",
                        "DECKING"
                      ]
                    },
                    "label": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "widthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "lengthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "pitchDegrees": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "quantity": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "moulding": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "materialId": {
                            "type": "string",
                            "maxLength": 128
                          },
                          "selectedColor": {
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
                }
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "roofTakeoffCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "spandrelTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "deckingTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "mouldingSelectionCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "runCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "addOnCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "contingencyCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "configurationDigest": {
                "type": "string",
                "maxLength": 64
              },
              "preview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "ROOF",
                        "RUN",
                        "ADD_ON",
                        "SPANDREL",
                        "DECKING"
                      ]
                    },
                    "label": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "widthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "lengthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "pitchDegrees": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "quantity": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "moulding": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "materialId": {
                            "type": "string",
                            "maxLength": 128
                          },
                          "selectedColor": {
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
                }
              }
            }
          }
        }
      }
    },
    "QUOTATION_DRAFT_DELETED": {
      "label": "Shared quotation draft deleted",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION_DRAFT",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "roofTakeoffCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "spandrelTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "deckingTakeoffCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "mouldingSelectionCount": {
                "type": "optional",
                "inner": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                }
              },
              "runCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "addOnCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "contingencyCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "configurationDigest": {
                "type": "string",
                "maxLength": 64
              },
              "preview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "maxLength": 64,
                      "values": [
                        "ROOF",
                        "RUN",
                        "ADD_ON",
                        "SPANDREL",
                        "DECKING"
                      ]
                    },
                    "label": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "widthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "lengthM": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "pitchDegrees": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "quantity": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "moulding": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "materialId": {
                            "type": "string",
                            "maxLength": 128
                          },
                          "selectedColor": {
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
                }
              }
            }
          }
        }
      }
    },
    "QUOTATION_ISSUED": {
      "label": "Quotation issued",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "sourceDraft": {
            "type": "nullable",
            "inner": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "maxLength": 128
                },
                "reference": {
                  "type": "string",
                  "maxLength": 128
                },
                "clientName": {
                  "type": "string",
                  "maxLength": 200
                },
                "clientPhone": {
                  "type": "optional",
                  "inner": {
                    "type": "nullable",
                    "inner": {
                      "type": "string",
                      "maxLength": 11
                    }
                  }
                },
                "roofTakeoffCount": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                },
                "spandrelTakeoffCount": {
                  "type": "optional",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                },
                "deckingTakeoffCount": {
                  "type": "optional",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                },
                "mouldingSelectionCount": {
                  "type": "optional",
                  "inner": {
                    "type": "number",
                    "integer": true,
                    "minimum": 0
                  }
                },
                "runCount": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                },
                "addOnCount": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                },
                "contingencyCount": {
                  "type": "number",
                  "integer": true,
                  "minimum": 0
                },
                "configurationDigest": {
                  "type": "string",
                  "maxLength": 64
                },
                "preview": {
                  "type": "array",
                  "maxItems": 3,
                  "items": {
                    "type": "object",
                    "properties": {
                      "kind": {
                        "type": "string",
                        "maxLength": 64,
                        "values": [
                          "ROOF",
                          "RUN",
                          "ADD_ON",
                          "SPANDREL",
                          "DECKING"
                        ]
                      },
                      "label": {
                        "type": "nullable",
                        "inner": {
                          "type": "string",
                          "maxLength": 100
                        }
                      },
                      "materialId": {
                        "type": "string",
                        "maxLength": 128
                      },
                      "selectedColor": {
                        "type": "nullable",
                        "inner": {
                          "type": "string",
                          "maxLength": 100
                        }
                      },
                      "widthM": {
                        "type": "nullable",
                        "inner": {
                          "type": "number"
                        }
                      },
                      "lengthM": {
                        "type": "nullable",
                        "inner": {
                          "type": "number"
                        }
                      },
                      "pitchDegrees": {
                        "type": "nullable",
                        "inner": {
                          "type": "number"
                        }
                      },
                      "quantity": {
                        "type": "nullable",
                        "inner": {
                          "type": "number"
                        }
                      },
                      "moulding": {
                        "type": "optional",
                        "inner": {
                          "type": "object",
                          "properties": {
                            "materialId": {
                              "type": "string",
                              "maxLength": 128
                            },
                            "selectedColor": {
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
                  }
                }
              }
            }
          }
        }
      }
    },
    "QUOTATION_UPDATED": {
      "label": "Issued quotation edited",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          }
        }
      }
    },
    "QUOTATION_CUSTOMER_EVENT": {
      "label": "Quotation customer event recorded",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "eventId": {
            "type": "string",
            "maxLength": 128
          },
          "type": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "PRESENTED",
              "ACCEPTED",
              "DECLINED",
              "WITHDRAWN",
              "REOPENED",
              "REVISION_STARTED",
              "REVISION_CREATED",
              "SUPERSEDED"
            ]
          },
          "quotationVersion": {
            "type": "string",
            "maxLength": 35
          },
          "happenedAt": {
            "type": "string",
            "maxLength": 35
          },
          "recordedAt": {
            "type": "string",
            "maxLength": 35
          },
          "method": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 32
            }
          },
          "customerName": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 200
            }
          },
          "reference": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          },
          "reason": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          },
          "relatedQuotationId": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 128
            }
          }
        }
      }
    },
    "QUOTATION_APPROVED": {
      "label": "Quotation approved",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          }
        }
      }
    },
    "QUOTATION_REJECTED": {
      "label": "Quotation rejected",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "reason": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          }
        }
      }
    },
    "QUOTATION_APPROVAL_REVOKED": {
      "label": "Quotation approval revoked",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "reason": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          }
        }
      }
    },
    "QUOTATION_REOPENED": {
      "label": "Quotation reopened",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "reason": {
            "type": "nullable",
            "inner": {
              "type": "string",
              "maxLength": 500
            }
          }
        }
      }
    },
    "QUOTATION_ARCHIVED": {
      "label": "Quotation archived",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          }
        }
      }
    },
    "QUOTATION_RESTORED": {
      "label": "Quotation restored",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "QUOTATION",
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "clientName": {
                "type": "string",
                "maxLength": 200
              },
              "status": {
                "type": "string",
                "maxLength": 64
              },
              "clientPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 11
                  }
                }
              },
              "totalAmount": {
                "type": "number"
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "calculationDigest": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "roofLength": {
                "type": "number"
              },
              "roofWidth": {
                "type": "number"
              },
              "pitchDegrees": {
                "type": "number"
              },
              "gutterRun": {
                "type": "number"
              },
              "roofLengthMode": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "archive": {
                "type": "nullable",
                "inner": {
                  "type": "object",
                  "properties": {
                    "archivedAt": {
                      "type": "string",
                      "maxLength": 35
                    },
                    "archivedByUserId": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 36,
                        "format": "uuid"
                      }
                    },
                    "archivedByName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "reason": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 500
                      }
                    }
                  }
                }
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "materialName": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "quantity": {
                      "type": "number"
                    },
                    "subtotal": {
                      "type": "number"
                    },
                    "unitPrice": {
                      "type": "nullable",
                      "inner": {
                        "type": "number"
                      }
                    },
                    "unitType": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    },
                    "selectedColor": {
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
          }
        }
      }
    },
    "SALE_CHECKED_OUT": {
      "label": "Sale completed",
      "category": "BUSINESS",
      "group": "SALES",
      "targetType": "SALE",
      "detailsMaxBytes": 262144,
      "details": {
        "type": "object",
        "properties": {
          "sale": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "customerName": {
                "type": "string",
                "maxLength": 200
              },
              "totalAmount": {
                "type": "number",
                "minimum": 0
              },
              "amountPaid": {
                "type": "number",
                "minimum": 0
              },
              "remainingBalance": {
                "type": "number",
                "minimum": 0
              },
              "status": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "COMPLETED",
                  "VOIDED"
                ]
              },
              "fulfillment": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "PICKUP",
                  "DELIVERY"
                ]
              },
              "deliveryFee": {
                "type": "number",
                "minimum": 0
              },
              "paymentDueAt": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 35
                }
              },
              "customerPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 30
                  }
                }
              },
              "paymentTerms": {
                "type": "optional",
                "inner": {
                  "type": "object",
                  "properties": {
                    "initialPaymentPercent": {
                      "type": "number",
                      "minimum": 0
                    },
                    "balanceDueDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 1
                    }
                  }
                }
              },
              "paymentCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "name": {
                      "type": "string",
                      "maxLength": 100
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "unitType": {
                      "type": "string",
                      "maxLength": 64
                    },
                    "quantity": {
                      "type": "number",
                      "minimum": 0
                    },
                    "priceSold": {
                      "type": "number",
                      "minimum": 0
                    },
                    "subtotal": {
                      "type": "number",
                      "minimum": 0
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "fulfillmentMode": {
                      "type": "optional",
                      "inner": {
                        "type": "nullable",
                        "inner": {
                          "type": "string",
                          "maxLength": 64,
                          "values": [
                            "STOCKED",
                            "MADE_TO_ORDER"
                          ]
                        }
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "initialPayment": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "sequence": {
                "type": "number",
                "integer": true,
                "minimum": 1
              },
              "method": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "CASH",
                  "GCASH",
                  "BANK_TRANSFER"
                ]
              },
              "amountApplied": {
                "type": "number",
                "minimum": 0
              },
              "amountTendered": {
                "type": "number",
                "minimum": 0
              },
              "changeDue": {
                "type": "number",
                "minimum": 0
              },
              "paidAt": {
                "type": "string",
                "maxLength": 35
              }
            }
          },
          "stockEffects": {
            "type": "array",
            "maxItems": 1000,
            "items": {
              "type": "object",
              "properties": {
                "materialId": {
                  "type": "string",
                  "maxLength": 128
                },
                "materialName": {
                  "type": "string",
                  "maxLength": 100
                },
                "sku": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 64
                  }
                },
                "unitType": {
                  "type": "string",
                  "maxLength": 64
                },
                "oldQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "newQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "quantityDelta": {
                  "type": "number"
                },
                "quantity": {
                  "type": "number",
                  "minimum": 0
                }
              }
            }
          },
          "quotation": {
            "type": "nullable",
            "inner": {
              "type": "object",
              "properties": {
                "id": {
                  "type": "string",
                  "maxLength": 128
                },
                "reference": {
                  "type": "string",
                  "maxLength": 128
                },
                "clientName": {
                  "type": "string",
                  "maxLength": 200
                },
                "statusBefore": {
                  "type": "string",
                  "maxLength": 64
                },
                "statusAfter": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "Converted to Sale"
                  ]
                }
              }
            }
          }
        }
      }
    },
    "SALE_PAYMENT_RECORDED": {
      "label": "Installment payment recorded",
      "category": "BUSINESS",
      "group": "SALES",
      "targetType": "SALE",
      "detailsMaxBytes": 262144,
      "details": {
        "type": "object",
        "properties": {
          "invoice": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "customerName": {
                "type": "string",
                "maxLength": 200
              },
              "totalAmount": {
                "type": "number",
                "minimum": 0
              }
            }
          },
          "payment": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "sequence": {
                "type": "number",
                "integer": true,
                "minimum": 1
              },
              "method": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "CASH",
                  "GCASH",
                  "BANK_TRANSFER"
                ]
              },
              "amountApplied": {
                "type": "number",
                "minimum": 0
              },
              "amountTendered": {
                "type": "number",
                "minimum": 0
              },
              "changeDue": {
                "type": "number",
                "minimum": 0
              },
              "paidAt": {
                "type": "string",
                "maxLength": 35
              }
            }
          },
          "before": {
            "type": "object",
            "properties": {
              "amountPaid": {
                "type": "number",
                "minimum": 0
              },
              "remainingBalance": {
                "type": "number",
                "minimum": 0
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "amountPaid": {
                "type": "number",
                "minimum": 0
              },
              "remainingBalance": {
                "type": "number",
                "minimum": 0
              }
            }
          }
        }
      }
    },
    "SALE_VOIDED": {
      "label": "Sale voided",
      "category": "BUSINESS",
      "group": "SALES",
      "targetType": "SALE",
      "detailsMaxBytes": 262144,
      "details": {
        "type": "object",
        "properties": {
          "before": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "customerName": {
                "type": "string",
                "maxLength": 200
              },
              "totalAmount": {
                "type": "number",
                "minimum": 0
              },
              "amountPaid": {
                "type": "number",
                "minimum": 0
              },
              "remainingBalance": {
                "type": "number",
                "minimum": 0
              },
              "status": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "COMPLETED",
                  "VOIDED"
                ]
              },
              "fulfillment": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "PICKUP",
                  "DELIVERY"
                ]
              },
              "deliveryFee": {
                "type": "number",
                "minimum": 0
              },
              "paymentDueAt": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 35
                }
              },
              "customerPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 30
                  }
                }
              },
              "paymentTerms": {
                "type": "optional",
                "inner": {
                  "type": "object",
                  "properties": {
                    "initialPaymentPercent": {
                      "type": "number",
                      "minimum": 0
                    },
                    "balanceDueDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 1
                    }
                  }
                }
              },
              "paymentCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "name": {
                      "type": "string",
                      "maxLength": 100
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "unitType": {
                      "type": "string",
                      "maxLength": 64
                    },
                    "quantity": {
                      "type": "number",
                      "minimum": 0
                    },
                    "priceSold": {
                      "type": "number",
                      "minimum": 0
                    },
                    "subtotal": {
                      "type": "number",
                      "minimum": 0
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "fulfillmentMode": {
                      "type": "optional",
                      "inner": {
                        "type": "nullable",
                        "inner": {
                          "type": "string",
                          "maxLength": 64,
                          "values": [
                            "STOCKED",
                            "MADE_TO_ORDER"
                          ]
                        }
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "after": {
            "type": "object",
            "properties": {
              "id": {
                "type": "string",
                "maxLength": 128
              },
              "reference": {
                "type": "string",
                "maxLength": 128
              },
              "customerName": {
                "type": "string",
                "maxLength": 200
              },
              "totalAmount": {
                "type": "number",
                "minimum": 0
              },
              "amountPaid": {
                "type": "number",
                "minimum": 0
              },
              "remainingBalance": {
                "type": "number",
                "minimum": 0
              },
              "status": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "COMPLETED",
                  "VOIDED"
                ]
              },
              "fulfillment": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "PICKUP",
                  "DELIVERY"
                ]
              },
              "deliveryFee": {
                "type": "number",
                "minimum": 0
              },
              "paymentDueAt": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 35
                }
              },
              "customerPhone": {
                "type": "optional",
                "inner": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 30
                  }
                }
              },
              "paymentTerms": {
                "type": "optional",
                "inner": {
                  "type": "object",
                  "properties": {
                    "initialPaymentPercent": {
                      "type": "number",
                      "minimum": 0
                    },
                    "balanceDueDays": {
                      "type": "number",
                      "integer": true,
                      "minimum": 1
                    }
                  }
                }
              },
              "paymentCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemCount": {
                "type": "number",
                "integer": true,
                "minimum": 0
              },
              "itemsDigest": {
                "type": "string",
                "maxLength": 64
              },
              "itemsPreview": {
                "type": "array",
                "maxItems": 3,
                "items": {
                  "type": "object",
                  "properties": {
                    "materialId": {
                      "type": "string",
                      "maxLength": 128
                    },
                    "name": {
                      "type": "string",
                      "maxLength": 100
                    },
                    "sku": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 64
                      }
                    },
                    "unitType": {
                      "type": "string",
                      "maxLength": 64
                    },
                    "quantity": {
                      "type": "number",
                      "minimum": 0
                    },
                    "priceSold": {
                      "type": "number",
                      "minimum": 0
                    },
                    "subtotal": {
                      "type": "number",
                      "minimum": 0
                    },
                    "selectedColor": {
                      "type": "nullable",
                      "inner": {
                        "type": "string",
                        "maxLength": 100
                      }
                    },
                    "fulfillmentMode": {
                      "type": "optional",
                      "inner": {
                        "type": "nullable",
                        "inner": {
                          "type": "string",
                          "maxLength": 64,
                          "values": [
                            "STOCKED",
                            "MADE_TO_ORDER"
                          ]
                        }
                      }
                    },
                    "roofSheets": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "totalSheetCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceRoofId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceRoofLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "sheetCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "sheetLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "requestedLength": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "number",
                                    "minimum": 0
                                  }
                                },
                                "requestedLengthUnit": {
                                  "type": "optional",
                                  "inner": {
                                    "type": "string",
                                    "maxLength": 64,
                                    "values": [
                                      "METER",
                                      "FOOT"
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "panels": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "SPANDREL",
                              "DECKING"
                            ]
                          },
                          "totalPanelCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "totalLinearMeters": {
                            "type": "number",
                            "minimum": 0
                          },
                          "batchCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 1
                          },
                          "batchesPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "object",
                              "properties": {
                                "sourceTakeoffId": {
                                  "type": "string",
                                  "maxLength": 64
                                },
                                "sourceTakeoffLabel": {
                                  "type": "string",
                                  "maxLength": 40
                                },
                                "panelCount": {
                                  "type": "number",
                                  "integer": true,
                                  "minimum": 1
                                },
                                "panelLengthM": {
                                  "type": "number",
                                  "minimum": 0
                                },
                                "totalLinearMeters": {
                                  "type": "number",
                                  "minimum": 0
                                }
                              }
                            }
                          }
                        }
                      }
                    },
                    "commercialSource": {
                      "type": "optional",
                      "inner": {
                        "type": "object",
                        "properties": {
                          "source": {
                            "type": "string",
                            "maxLength": 64,
                            "values": [
                              "ROOF_TAKEOFF",
                              "FFD",
                              "MANUAL_ADD_ON",
                              "SPANDREL_TAKEOFF",
                              "SPANDREL_MOULDING",
                              "DECKING_TAKEOFF"
                            ]
                          },
                          "takeoffCount": {
                            "type": "number",
                            "integer": true,
                            "minimum": 0
                          },
                          "takeoffIdsPreview": {
                            "type": "array",
                            "maxItems": 3,
                            "items": {
                              "type": "string",
                              "maxLength": 64
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          "reason": {
            "type": "string",
            "maxLength": 500
          },
          "stockEffects": {
            "type": "array",
            "maxItems": 1000,
            "items": {
              "type": "object",
              "properties": {
                "materialId": {
                  "type": "string",
                  "maxLength": 128
                },
                "materialName": {
                  "type": "string",
                  "maxLength": 100
                },
                "sku": {
                  "type": "nullable",
                  "inner": {
                    "type": "string",
                    "maxLength": 64
                  }
                },
                "unitType": {
                  "type": "string",
                  "maxLength": 64
                },
                "oldQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "newQuantity": {
                  "type": "number",
                  "minimum": 0
                },
                "quantityDelta": {
                  "type": "number"
                },
                "quantity": {
                  "type": "number",
                  "minimum": 0
                }
              }
            }
          }
        }
      }
    },
    "QUOTATIONS_CSV_GENERATED": {
      "label": "Quotations CSV generated for serving",
      "category": "BUSINESS",
      "group": "QUOTATIONS",
      "targetType": "EXPORT",
      "details": {
        "type": "object",
        "properties": {
          "dataset": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "QUOTATIONS"
            ]
          },
          "filename": {
            "type": "string",
            "maxLength": 128
          },
          "rowCount": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          },
          "filters": {
            "type": "object",
            "properties": {
              "view": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "active",
                  "sold",
                  "rejected",
                  "archived"
                ]
              },
              "q": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 200
                }
              }
            }
          }
        }
      }
    },
    "SALES_CSV_GENERATED": {
      "label": "Sales CSV generated for serving",
      "category": "BUSINESS",
      "group": "SALES",
      "targetType": "EXPORT",
      "details": {
        "type": "object",
        "properties": {
          "dataset": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "SALES"
            ]
          },
          "filename": {
            "type": "string",
            "maxLength": 128
          },
          "rowCount": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          },
          "filters": {
            "type": "object",
            "properties": {
              "from": {
                "type": "string",
                "maxLength": 10
              },
              "to": {
                "type": "string",
                "maxLength": 10
              },
              "q": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 80
                }
              },
              "paymentMethod": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "CASH",
                    "GCASH",
                    "BANK_TRANSFER"
                  ]
                }
              },
              "fulfillment": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "PICKUP",
                    "DELIVERY"
                  ]
                }
              },
              "source": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "DIRECT",
                    "QUOTATION"
                  ]
                }
              },
              "status": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "COMPLETED",
                    "VOIDED"
                  ]
                }
              }
            }
          }
        }
      }
    },
    "INVENTORY_CSV_GENERATED": {
      "label": "Inventory CSV generated for serving",
      "category": "BUSINESS",
      "group": "INVENTORY",
      "targetType": "EXPORT",
      "details": {
        "type": "object",
        "properties": {
          "dataset": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "INVENTORY"
            ]
          },
          "filename": {
            "type": "string",
            "maxLength": 128
          },
          "rowCount": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          },
          "filters": {
            "type": "object",
            "properties": {
              "availability": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "AVAILABLE",
                  "UNAVAILABLE"
                ]
              },
              "category": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "ROOFING",
                    "ACCESSORIES",
                    "HARDWARE",
                    "INSULATION",
                    "STRUCTURAL",
                    "SPANDREL",
                    "STEEL_DECKING"
                  ]
                }
              },
              "fulfillment": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "STOCKED",
                    "MADE_TO_ORDER"
                  ]
                }
              },
              "q": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 80
                }
              }
            }
          }
        }
      }
    },
    "AUDIT_CSV_GENERATED": {
      "label": "Audit CSV generated for serving",
      "category": "SECURITY",
      "group": "ACCOUNTS_PERMISSIONS",
      "targetType": "EXPORT",
      "details": {
        "type": "object",
        "properties": {
          "dataset": {
            "type": "string",
            "maxLength": 64,
            "values": [
              "AUDIT"
            ]
          },
          "filename": {
            "type": "string",
            "maxLength": 128
          },
          "rowCount": {
            "type": "number",
            "integer": true,
            "minimum": 0
          },
          "request": {
            "type": "optional",
            "inner": {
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
            }
          },
          "filters": {
            "type": "object",
            "properties": {
              "category": {
                "type": "string",
                "maxLength": 64,
                "values": [
                  "BUSINESS",
                  "SECURITY",
                  "ALL"
                ]
              },
              "group": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "SIGN_IN_VERIFICATION",
                    "ACCOUNTS_PERMISSIONS"
                  ]
                }
              },
              "from": {
                "type": "string",
                "maxLength": 10
              },
              "to": {
                "type": "string",
                "maxLength": 10
              },
              "actor": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 128
                }
              },
              "action": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64
                }
              },
              "affectedAccount": {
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
              "outcome": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 64,
                  "values": [
                    "SUCCESS",
                    "FAILED",
                    "BLOCKED",
                    "UNKNOWN",
                    "NOT_RECORDED"
                  ]
                }
              },
              "q": {
                "type": "nullable",
                "inner": {
                  "type": "string",
                  "maxLength": 80
                }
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
