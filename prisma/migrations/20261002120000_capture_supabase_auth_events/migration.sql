-- CreateTable
CREATE TABLE "ProviderCapturedEvent" (
    "referenceId" UUID NOT NULL,
    "event" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderCapturedEvent_pkey" PRIMARY KEY ("referenceId")
);

-- AddForeignKey
ALTER TABLE "ProviderCapturedEvent" ADD CONSTRAINT "ProviderCapturedEvent_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "ProviderTransactionReference"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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

-- All helpers are application-owned. No historical rows or provider settings change.

CREATE FUNCTION public.roofing_require_provider_projector()
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user::regrole::oid <> (SELECT relowner FROM pg_catalog.pg_class
    WHERE oid = 'public."ProviderTransactionReference"'::regclass) THEN
    RAISE EXCEPTION 'Privileged provider projection required.';
  END IF;
END;
$$;

CREATE FUNCTION public.roofing_validate_captured_provider_event()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE reference public."ProviderTransactionReference";
BEGIN
  PERFORM public.roofing_require_provider_projector();
  SELECT * INTO STRICT reference FROM public."ProviderTransactionReference" WHERE id = NEW."referenceId";
  PERFORM public.roofing_validate_audit_event(NEW.event);
  IF NEW.event->'actor' IS DISTINCT FROM jsonb_build_object('type', 'SYSTEM', 'id', 'system:supabase', 'name', 'System / Supabase', 'role', NULL)
    OR NEW.event->>'outcome' IS DISTINCT FROM 'SUCCESS'
    OR NEW.event->>'source' IS DISTINCT FROM (CASE WHEN reference.capture = 'ADMIN_REPLAY' THEN 'REPLAY' ELSE 'SUPABASE' END)
    OR NEW.event->'subject'->>'id' IS NULL
    OR NEW.event->'target'->>'id' IS DISTINCT FROM NEW.event->'subject'->>'id'
    OR NEW.event->'target' ? 'accountUserId' OR NEW.event ? 'correlationId'
    OR NEW.event->>'eventKey' IS DISTINCT FROM 'supabase:' || lower(reference.source::text) || ':' || reference."sourceId"::text
    OR NEW.event->'details'->'provider'->>'sourceId' IS DISTINCT FROM reference."sourceId"::text
    OR (reference.source = 'AUTH_AUDIT_ENTRY' AND NEW.event->>'action' NOT IN ('PASSWORD_CHANGED', 'RECOVERY_REQUESTED'))
    OR (reference.source = 'AUTH_USER_CHANGE' AND NEW.event->>'action' NOT IN ('EMAIL_CHANGED', 'CREDENTIAL_STORAGE_CHANGED', 'AUTH_ACCOUNT_CREATED', 'AUTH_ACCOUNT_DELETED', 'AUTH_ACCOUNT_BAN_CHANGED')) THEN
    RAISE EXCEPTION 'Invalid captured provider event.';
  END IF;
  NEW."createdAt" := statement_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.roofing_project_provider_event(p_reference_id UUID)
RETURNS TEXT LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE captured public."ProviderCapturedEvent"; reference public."ProviderTransactionReference";
BEGIN
  PERFORM public.roofing_require_provider_projector();
  PERFORM pg_advisory_xact_lock(hashtextextended(p_reference_id::text, 20731006));
  SELECT * INTO captured FROM public."ProviderCapturedEvent" WHERE "referenceId" = p_reference_id;
  IF NOT FOUND THEN RETURN 'MISSING'; END IF;
  SELECT * INTO STRICT reference FROM public."ProviderTransactionReference" WHERE id = p_reference_id;
  IF EXISTS (SELECT 1 FROM public."AccountChangeLog" WHERE "eventKey" = captured.event->>'eventKey') THEN
    -- The shared writer verifies the complete immutable envelope on reuse. An
    -- existing conflicting key must fail projection, never hide a native event.
    PERFORM public.roofing_append_audit_event(captured.event);
    RETURN 'ALREADY_PROJECTED';
  END IF;
  -- Only protected LIVE provenance proves that two observations belonged to the
  -- same provider transaction. Account/time proximity and replay transaction IDs
  -- cannot suppress a credential fallback or attribute an initiating human.
  IF captured.event->>'action' = 'CREDENTIAL_STORAGE_CHANGED'
    AND reference."providerTransactionId" IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public."ProviderTransactionReference" r
      JOIN public."ProviderCapturedEvent" e ON e."referenceId" = r.id
      WHERE r.source = 'AUTH_AUDIT_ENTRY' AND r.capture = 'PROVIDER_TRANSACTION'
        AND r."providerTransactionId" = reference."providerTransactionId"
        AND e.event->>'action' = 'PASSWORD_CHANGED'
        AND e.event->'subject'->>'id' = captured.event->'subject'->>'id'
    ) THEN RETURN 'SUPPRESSED'; END IF;
  PERFORM public.roofing_append_audit_event(captured.event);
  RETURN 'PROJECTED';
END;
$$;

CREATE FUNCTION public.roofing_capture_provider_event(
  p_source public."ProviderReferenceSource", p_source_id UUID, p_user_id UUID,
  p_action TEXT, p_details JSONB, p_recorded_at TIMESTAMPTZ,
  p_capture public."ProviderReferenceCapture" DEFAULT 'PROVIDER_TRANSACTION')
RETURNS UUID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE reference_id UUID; profile public."UserProfile"; event JSONB;
BEGIN
  PERFORM public.roofing_require_provider_projector();
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'Invalid provider account reference.'; END IF;
  INSERT INTO public."ProviderTransactionReference" (source, "sourceId", capture)
    VALUES (p_source, p_source_id, p_capture) ON CONFLICT (source, "sourceId") DO NOTHING;
  SELECT id INTO STRICT reference_id FROM public."ProviderTransactionReference"
    WHERE source = p_source AND "sourceId" = p_source_id;
  IF EXISTS (SELECT 1 FROM public."ProviderCapturedEvent" WHERE "referenceId" = reference_id) THEN
    RETURN reference_id;
  END IF;
  -- Replaying a missed native row cannot reconstruct its historical profile.
  -- Live names/roles come only from the application table, never provider roles,
  -- actor_name, raw_user_meta_data, traits, addresses, or SDK responses.
  IF p_capture = 'PROVIDER_TRANSACTION' THEN
    SELECT * INTO profile FROM public."UserProfile" WHERE "userId" = p_user_id;
  END IF;
  event := jsonb_build_object(
    'action', p_action, 'actor', jsonb_build_object('type', 'SYSTEM', 'id', 'system:supabase', 'name', 'System / Supabase', 'role', NULL),
    'subject', jsonb_build_object('id', p_user_id, 'name', profile."displayName", 'role', profile.role),
    'target', jsonb_build_object('type', 'ACCOUNT', 'id', p_user_id, 'reference', p_user_id, 'name', profile."displayName"),
    'outcome', 'SUCCESS', 'source', CASE WHEN p_capture = 'ADMIN_REPLAY' THEN 'REPLAY' ELSE 'SUPABASE' END,
    'eventKey', 'supabase:' || lower(p_source::text) || ':' || p_source_id::text,
    'details', p_details || jsonb_build_object('provider', jsonb_build_object('sourceId', p_source_id,
      'recordedAt', CASE WHEN p_recorded_at IS NULL THEN NULL ELSE
        to_char(p_recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END)));
  INSERT INTO public."ProviderCapturedEvent" ("referenceId", event) VALUES (reference_id, event);
  IF p_action <> 'CREDENTIAL_STORAGE_CHANGED' THEN
    PERFORM public.roofing_project_provider_event(reference_id);
  END IF;
  RETURN reference_id;
END;
$$;

CREATE FUNCTION public.roofing_finish_credential_projection()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.event->>'action' = 'CREDENTIAL_STORAGE_CHANGED' THEN
    PERFORM public.roofing_project_provider_event(NEW."referenceId");
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.roofing_capture_auth_audit_entry()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE payload JSONB; subject_id UUID; action TEXT;
BEGIN
  payload := NEW.payload::jsonb;
  action := payload->>'action';
  IF action IS NULL OR action NOT IN ('user_updated_password', 'user_recovery_requested') THEN RETURN NEW; END IF;
  IF jsonb_typeof(payload->'actor_id') IS DISTINCT FROM 'string'
    OR (payload->>'actor_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR payload->>'log_type' IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'Invalid selected provider audit entry.';
  END IF;
  subject_id := (payload->>'actor_id')::uuid;
  PERFORM public.roofing_capture_provider_event('AUTH_AUDIT_ENTRY', NEW.id, subject_id,
    CASE WHEN action = 'user_updated_password' THEN 'PASSWORD_CHANGED' ELSE 'RECOVERY_REQUESTED' END,
    CASE WHEN action = 'user_updated_password' THEN '{"changed":true}'::jsonb ELSE '{"requested":true}'::jsonb END,
    NEW.created_at);
  RETURN NEW;
END;
$$;

-- Replace the existing provider invalidation implementation in place; the
-- installed trigger is expanded below. This preserves password/email revocation
-- and adds actual bans and hard/soft deletion without changing app activation.
CREATE OR REPLACE FUNCTION public.roofing_invalidate_auth_user_sessions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE account_id UUID; invalidate BOOLEAN := false; recorded_at TIMESTAMPTZ := statement_timestamp();
BEGIN
  account_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
      'AUTH_ACCOUNT_CREATED', '{"exists":true}', recorded_at);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
      'AUTH_ACCOUNT_DELETED', '{"exists":false}', recorded_at);
    invalidate := true;
  ELSE
    IF NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password THEN
      -- Compare storage only; neither value leaves auth.users or enters a log.
      PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
        'CREDENTIAL_STORAGE_CHANGED', '{"changed":true}', recorded_at);
      invalidate := true;
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
        'EMAIL_CHANGED', '{"changed":true}', recorded_at);
      invalidate := true;
    END IF;
    IF NEW.banned_until IS DISTINCT FROM OLD.banned_until THEN
      IF coalesce(NEW.banned_until > recorded_at, false) OR coalesce(OLD.banned_until > recorded_at, false) THEN
        PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
          'AUTH_ACCOUNT_BAN_CHANGED', jsonb_build_object('banned', coalesce(NEW.banned_until > recorded_at, false)), recorded_at);
        invalidate := true;
      END IF;
    END IF;
    IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at AND NEW.deleted_at IS NOT NULL THEN
      PERFORM public.roofing_capture_provider_event('AUTH_USER_CHANGE', gen_random_uuid(), account_id,
        'AUTH_ACCOUNT_DELETED', '{"exists":false}', recorded_at);
      invalidate := true;
    END IF;
  END IF;
  IF invalidate THEN
    UPDATE public."UserProfile" SET "authVersion" = "authVersion" + 1,
      "updatedAt" = statement_timestamp() AT TIME ZONE 'UTC' WHERE "userId" = account_id;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- These are actual application authorization transitions. They do not claim a
-- provider login/logout or fabricate an HTTP operation's initiating actor.
CREATE FUNCTION public.roofing_record_session_invalidation(p_user_id UUID, p_name TEXT,
  p_role public."UserRole", p_action TEXT, p_details JSONB)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.roofing_append_audit_event(jsonb_build_object(
    'action', p_action, 'actor', jsonb_build_object('type', 'SYSTEM', 'id', 'system:application-security', 'name', 'System / Application security', 'role', NULL),
    'subject', jsonb_build_object('id', p_user_id, 'name', p_name, 'role', p_role),
    'target', jsonb_build_object('type', 'AUTHENTICATION', 'id', p_user_id, 'reference', p_user_id, 'name', p_name),
    'outcome', 'SUCCESS', 'source', 'DATABASE', 'details', p_details));
EXCEPTION WHEN OTHERS THEN
  -- Provider transactions fail closed. Application logout/revocation preserves
  -- Phase 4's independent security cleanup, even when the audit store fails.
  IF EXISTS (SELECT 1 FROM public."ProviderTransactionReference" r
    JOIN public."ProviderCapturedEvent" e ON e."referenceId" = r.id
    WHERE r.capture = 'PROVIDER_TRANSACTION' AND r."providerTransactionId" = pg_current_xact_id()::text
      AND e.event->'subject'->>'id' = p_user_id::text) THEN RAISE; END IF;
  RAISE WARNING '[audit] Application session invalidation could not be recorded.';
END;
$$;

CREATE FUNCTION public.roofing_capture_account_invalidation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE reason TEXT; snapshot_role public."UserRole";
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."authVersion" IS NOT DISTINCT FROM OLD."authVersion" THEN RETURN NEW; END IF;
  snapshot_role := OLD.role;
  IF TG_OP = 'UPDATE' THEN
    -- Preserve the more restrictive classification across a role transition.
    IF NEW.role = 'OWNER' OR (NEW.role = 'ADMIN' AND OLD.role = 'EMPLOYEE') THEN snapshot_role := NEW.role; END IF;
    reason := CASE WHEN NEW.role IS DISTINCT FROM OLD.role THEN 'ROLE_CHANGED'
      WHEN NEW."isActive" IS DISTINCT FROM OLD."isActive" THEN CASE WHEN NEW."isActive" THEN 'REACTIVATED' ELSE 'DEACTIVATED' END
      ELSE 'AUTH_VERSION_CHANGED' END;
  ELSE reason := 'ACCOUNT_REMOVED'; END IF;
  PERFORM public.roofing_record_session_invalidation(OLD."userId", OLD."displayName", snapshot_role,
    'ACCOUNT_SESSIONS_INVALIDATED', jsonb_build_object('reasonCode', reason));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.roofing_capture_session_revocation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE profile public."UserProfile"; snapshot_role public."UserRole";
BEGIN
  IF OLD."revokedAt" IS NOT NULL OR (TG_OP = 'UPDATE' AND NEW."revokedAt" IS NULL) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO profile FROM public."UserProfile" WHERE "userId" = OLD."userId";
  snapshot_role := OLD.role;
  IF profile.role = 'OWNER' OR (profile.role = 'ADMIN' AND OLD.role = 'EMPLOYEE') THEN snapshot_role := profile.role; END IF;
  PERFORM public.roofing_record_session_invalidation(OLD."userId", profile."displayName", snapshot_role,
    'SESSION_REVOKED', jsonb_build_object('purpose', OLD.purpose, 'verified', OLD."verifiedAt" IS NOT NULL,
      'reasonCode', CASE WHEN TG_OP = 'DELETE' THEN 'REMOVED' ELSE 'REVOKED' END));
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Explicit administrative replay only. Invoker ownership checks remain effective
-- even after an accidental EXECUTE grant. No application HTTP replay endpoint or
-- automatic worker is added, and raw payloads never leave this function.
CREATE FUNCTION public.roofing_replay_auth_audit_entries(p_ids UUID[])
RETURNS TABLE("sourceId" UUID, status TEXT) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE selected_id UUID; entry RECORD; reference_id UUID;
BEGIN
  PERFORM public.roofing_require_provider_projector();
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_position(p_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Select between 1 and 100 provider source UUIDs.';
  END IF;
  FOR selected_id IN SELECT DISTINCT unnest(p_ids) ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('supabase:auth_audit_entry:' || selected_id::text, 20731006));
    SELECT r.id INTO reference_id FROM public."ProviderTransactionReference" r WHERE r.source = 'AUTH_AUDIT_ENTRY' AND r."sourceId" = selected_id;
    IF FOUND THEN
      status := public.roofing_project_provider_event(reference_id);
    ELSE
      SELECT id, payload::jsonb->>'action' AS action, payload::jsonb->>'actor_id' AS account_id,
        jsonb_typeof(payload::jsonb->'actor_id') AS account_type, payload::jsonb->>'log_type' AS log_type, created_at
        INTO entry FROM auth.audit_log_entries WHERE id = selected_id;
      IF NOT FOUND THEN status := 'MISSING';
      ELSIF entry.action IS NULL OR entry.action NOT IN ('user_updated_password', 'user_recovery_requested') THEN status := 'IGNORED';
      ELSE
        IF entry.account_type IS DISTINCT FROM 'string' OR entry.account_id IS NULL
          OR entry.account_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR entry.log_type IS DISTINCT FROM 'user' THEN
          RAISE EXCEPTION 'Invalid selected provider audit entry.';
        END IF;
        reference_id := public.roofing_capture_provider_event('AUTH_AUDIT_ENTRY', selected_id, entry.account_id::uuid,
          CASE WHEN entry.action = 'user_updated_password' THEN 'PASSWORD_CHANGED' ELSE 'RECOVERY_REQUESTED' END,
          CASE WHEN entry.action = 'user_updated_password' THEN '{"changed":true}'::jsonb ELSE '{"requested":true}'::jsonb END,
          entry.created_at, 'ADMIN_REPLAY');
        status := 'PROJECTED';
      END IF;
    END IF;
    "sourceId" := selected_id; RETURN NEXT;
  END LOOP;
END;
$$;

CREATE FUNCTION public.roofing_replay_auth_user_changes(p_ids UUID[])
RETURNS TABLE("sourceId" UUID, status TEXT) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE selected_id UUID; reference_id UUID;
BEGIN
  PERFORM public.roofing_require_provider_projector();
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_position(p_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Select between 1 and 100 provider source UUIDs.';
  END IF;
  FOR selected_id IN SELECT DISTINCT unnest(p_ids) ORDER BY 1 LOOP
    SELECT r.id INTO reference_id FROM public."ProviderTransactionReference" r WHERE r.source = 'AUTH_USER_CHANGE' AND r."sourceId" = selected_id;
    status := CASE WHEN reference_id IS NULL THEN 'MISSING' ELSE public.roofing_project_provider_event(reference_id) END;
    "sourceId" := selected_id; RETURN NEXT;
  END LOOP;
END;
$$;

CREATE TRIGGER "ProviderCapturedEvent_validate" BEFORE INSERT ON public."ProviderCapturedEvent"
FOR EACH ROW EXECUTE FUNCTION public.roofing_validate_captured_provider_event();
CREATE TRIGGER "ProviderCapturedEvent_immutable" BEFORE UPDATE OR DELETE ON public."ProviderCapturedEvent"
FOR EACH ROW EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE TRIGGER "ProviderCapturedEvent_no_truncate" BEFORE TRUNCATE ON public."ProviderCapturedEvent"
FOR EACH STATEMENT EXECUTE FUNCTION public.roofing_protect_provider_journal();
CREATE CONSTRAINT TRIGGER "ProviderCapturedEvent_credential_fallback"
AFTER INSERT ON public."ProviderCapturedEvent" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.roofing_finish_credential_projection();
CREATE TRIGGER "UserProfile_audit_invalidation" AFTER UPDATE ON public."UserProfile"
FOR EACH ROW EXECUTE FUNCTION public.roofing_capture_account_invalidation();
CREATE TRIGGER "UserProfile_audit_removal" BEFORE DELETE ON public."UserProfile"
FOR EACH ROW EXECUTE FUNCTION public.roofing_capture_account_invalidation();
CREATE TRIGGER "LoginSession_audit_revocation" AFTER UPDATE OF "revokedAt" OR DELETE ON public."LoginSession"
FOR EACH ROW EXECUTE FUNCTION public.roofing_capture_session_revocation();

ALTER TABLE public."ProviderCapturedEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."ProviderCapturedEvent" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.roofing_require_provider_projector(), public.roofing_validate_captured_provider_event(),
  public.roofing_project_provider_event(UUID), public.roofing_capture_provider_event(public."ProviderReferenceSource", UUID, UUID, TEXT, JSONB, TIMESTAMPTZ, public."ProviderReferenceCapture"),
  public.roofing_finish_credential_projection(), public.roofing_capture_auth_audit_entry(),
  public.roofing_record_session_invalidation(UUID, TEXT, public."UserRole", TEXT, JSONB),
  public.roofing_capture_account_invalidation(), public.roofing_capture_session_revocation(),
  public.roofing_replay_auth_audit_entries(UUID[]), public.roofing_replay_auth_user_changes(UUID[]) FROM PUBLIC;

DO $$
DECLARE role_name TEXT; routine REGPROCEDURE;
BEGIN
  PERFORM public.roofing_require_provider_projector();
  -- Generic PostgreSQL without Auth is supported. An incomplete/unauthorized
  -- Supabase boundary intentionally FAILS installation, never silently skips it.
  IF to_regclass('auth.users') IS NOT NULL OR to_regclass('auth.audit_log_entries') IS NOT NULL THEN
    IF to_regclass('auth.users') IS NULL OR to_regclass('auth.audit_log_entries') IS NULL THEN
      RAISE EXCEPTION 'Both Supabase Auth source tables are required.';
    END IF;
    PERFORM id, email, encrypted_password, banned_until, deleted_at FROM auth.users LIMIT 0;
    PERFORM id, payload, created_at FROM auth.audit_log_entries LIMIT 0;
    DROP TRIGGER roofing_auth_user_invalidation ON auth.users;
    CREATE TRIGGER roofing_auth_user_invalidation AFTER INSERT OR UPDATE OR DELETE ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.roofing_invalidate_auth_user_sessions();
    CREATE TRIGGER roofing_auth_audit_projection AFTER INSERT ON auth.audit_log_entries
      FOR EACH ROW EXECUTE FUNCTION public.roofing_capture_auth_audit_entry();
    REVOKE ALL ON auth.audit_log_entries FROM PUBLIC;
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON public."ProviderCapturedEvent" FROM %I', role_name);
      -- Hosted default privileges can grant functions directly to these roles.
      -- Revoking PUBLIC alone does not remove those explicit defaults.
      FOR routine IN SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN (
          'roofing_require_provider_projector', 'roofing_validate_captured_provider_event',
          'roofing_project_provider_event', 'roofing_capture_provider_event', 'roofing_finish_credential_projection',
          'roofing_capture_auth_audit_entry', 'roofing_invalidate_auth_user_sessions', 'roofing_record_session_invalidation',
          'roofing_capture_account_invalidation', 'roofing_capture_session_revocation',
          'roofing_replay_auth_audit_entries', 'roofing_replay_auth_user_changes') LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', routine, role_name);
      END LOOP;
      IF to_regclass('auth.audit_log_entries') IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON auth.audit_log_entries FROM %I', role_name);
      END IF;
    END IF;
  END LOOP;
END;
$$;
