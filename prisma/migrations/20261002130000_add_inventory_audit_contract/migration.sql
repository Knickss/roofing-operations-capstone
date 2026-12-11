-- Phase 8: additive inventory action/payload contract. No table/data rewrite or new browser grants.
-- Optional material fields keep existing version-1 records and writers readable.
-- Function replacement preserves ownership, ACLs, append-only triggers and RLS.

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
              "CATALOG"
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

-- Match TypeScript stock reason/delta validation for SQL/CLI callers.
CREATE OR REPLACE FUNCTION public.roofing_validate_audit_event(p_event JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  definition JSONB := public.roofing_audit_contract()->'actions'->(p_event->>'action');
  actor JSONB := p_event->'actor';
  target JSONB := p_event->'target';
  stock JSONB;
  reason TEXT;
  expected_label TEXT;
  delta DOUBLE PRECISION;
BEGIN
  IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR definition IS NULL THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.roofing_validate_audit_value(p_event - 'details', public.roofing_audit_contract()->'envelope');
  PERFORM public.roofing_validate_audit_value(p_event->'details', definition->'details');
  IF octet_length((p_event->'details')::text) > 16384
    OR target->>'type' IS DISTINCT FROM definition->>'targetType'
    OR (target->>'type' IN ('MATERIAL', 'CATALOG') AND (target->>'id' IS NULL OR target->>'name' IS NULL)) THEN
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

  stock := CASE WHEN p_event->>'action' = 'STOCK_ADJUSTED' THEN p_event->'details'
    WHEN p_event->>'action' = 'MATERIAL_UPDATED' THEN p_event->'details'->'stockChange' END;
  IF stock IS NOT NULL THEN
    reason := stock->>'reasonCode';
    delta := (stock->>'quantityDelta')::double precision;
    IF delta = 0 OR delta <> (stock->>'newQuantity')::double precision - (stock->>'oldQuantity')::double precision THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    IF reason = 'FULFILLMENT_CHANGED' THEN
      IF p_event->>'action' <> 'MATERIAL_UPDATED' OR p_event->'details'->'after'->>'fulfillmentMode' <> 'MADE_TO_ORDER'
        OR (stock->>'newQuantity')::double precision <> 0 OR stock ? 'otherReason'
        OR stock->>'reasonLabel' <> 'Fulfillment changed to order from supplier' THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      expected_label := CASE reason
        WHEN 'STOCK_RECEIVED' THEN 'Stock received' WHEN 'CUSTOMER_RETURN' THEN 'Customer return/restock'
        WHEN 'DAMAGED' THEN 'Damaged stock' WHEN 'THEFT' THEN 'Theft' WHEN 'MISSING' THEN 'Missing/lost stock'
        WHEN 'WASTE' THEN 'Waste/offcuts' WHEN 'INTERNAL_USE' THEN 'Internal use' WHEN 'SUPPLIER_RETURN' THEN 'Returned to supplier'
        WHEN 'SAMPLES' THEN 'Samples/testing' WHEN 'RECOUNT' THEN 'Recount correction' WHEN 'OTHER' THEN 'Other' END;
      IF expected_label IS NULL OR stock->>'reasonLabel' IS DISTINCT FROM expected_label
        OR (reason IN ('STOCK_RECEIVED', 'CUSTOMER_RETURN') AND delta < 0)
        OR (reason IN ('DAMAGED', 'THEFT', 'MISSING', 'WASTE', 'INTERNAL_USE', 'SUPPLIER_RETURN', 'SAMPLES') AND delta > 0)
        OR (reason <> 'OTHER' AND stock ? 'otherReason')
        OR (reason = 'OTHER' AND (stock->>'otherReason' IS NULL
          OR stock->>'otherReason' IS DISTINCT FROM regexp_replace(stock->>'otherReason', '^\s+|\s+$', '', 'g'))) THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF p_event->>'action' = 'MATERIAL_UPDATED' AND (
      (stock->>'oldQuantity')::double precision <> (p_event->'details'->'before'->>'stockQuantity')::double precision
      OR (stock->>'newQuantity')::double precision <> (p_event->'details'->'after'->>'stockQuantity')::double precision
      OR stock->>'unitType' IS DISTINCT FROM p_event->'details'->'before'->>'unitType') THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END;
$$;

