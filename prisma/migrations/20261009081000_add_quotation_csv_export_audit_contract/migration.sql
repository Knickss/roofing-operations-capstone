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
                        "ADD_ON"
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
                        "ADD_ON"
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
                        "ADD_ON"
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
                        "ADD_ON"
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
                          "ADD_ON"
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
                    "SPANDREL"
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

-- Validate quotation CSV identity and outcome; all active staff roles may export.
-- Retain every existing validator, function ownership, ACL, and historical record.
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
  snapshot JSONB;
  expected_before TEXT;
  expected_after TEXT;
  actual_before TEXT;
  actual_after TEXT;
  sale_invoice JSONB;
  sale_payment JSONB;
  sale_balance JSONB;
  effect JSONB;
  direction DOUBLE PRECISION;
  expected_key TEXT;
BEGIN
  IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR definition IS NULL THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.roofing_validate_audit_value(p_event - 'details', public.roofing_audit_contract()->'envelope');
  PERFORM public.roofing_validate_audit_value(p_event->'details', definition->'details');
  IF octet_length((p_event->'details')::text) > COALESCE((definition->>'detailsMaxBytes')::integer, 16384)
    OR target->>'type' IS DISTINCT FROM definition->>'targetType'
    OR (target->>'type' IN ('MATERIAL', 'CATALOG', 'QUOTATION', 'QUOTATION_DRAFT', 'SALE', 'EXPORT') AND (target->>'id' IS NULL OR target->>'name' IS NULL)) THEN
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
        OR stock->>'reasonLabel' NOT IN ('Fulfillment changed to order from supplier', 'Stock cleared for supplier-order fulfillment') THEN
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
          OR stock->>'otherReason' IS DISTINCT FROM btrim(stock->>'otherReason', ' ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))) THEN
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

  IF p_event->>'action' LIKE 'QUOTATION\_%' ESCAPE '\' THEN
    FOREACH snapshot IN ARRAY ARRAY[p_event->'details'->'before', p_event->'details'->'after'] LOOP
      IF snapshot IS NOT NULL AND (snapshot->>'id' IS DISTINCT FROM target->>'id'
        OR snapshot->>'reference' IS DISTINCT FROM target->>'reference') THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    IF p_event->'details'->>'reason' IS NOT NULL AND p_event->'details'->>'reason' IS DISTINCT FROM
      btrim(p_event->'details'->>'reason', ' ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    expected_before := CASE p_event->>'action'
      WHEN 'QUOTATION_APPROVED' THEN 'pending' WHEN 'QUOTATION_REJECTED' THEN 'pending'
      WHEN 'QUOTATION_APPROVAL_REVOKED' THEN 'approved' WHEN 'QUOTATION_REOPENED' THEN 'rejected' END;
    expected_after := CASE p_event->>'action'
      WHEN 'QUOTATION_APPROVED' THEN 'approved' WHEN 'QUOTATION_REJECTED' THEN 'rejected'
      WHEN 'QUOTATION_APPROVAL_REVOKED' THEN 'pending' WHEN 'QUOTATION_REOPENED' THEN 'pending' END;
    actual_before := lower(btrim(p_event->'details'->'before'->>'status'));
    actual_after := lower(btrim(p_event->'details'->'after'->>'status'));
    IF actual_before = 'draft' THEN actual_before := 'pending'; END IF;
    IF actual_after = 'draft' THEN actual_after := 'pending'; END IF;
    IF expected_before IS NOT NULL AND (actual_before IS DISTINCT FROM expected_before OR actual_after IS DISTINCT FROM expected_after) THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF p_event->>'action' IN ('SALE_CHECKED_OUT', 'SALE_PAYMENT_RECORDED', 'SALE_VOIDED') THEN
    sale_invoice := CASE p_event->>'action' WHEN 'SALE_CHECKED_OUT' THEN p_event->'details'->'sale'
      WHEN 'SALE_PAYMENT_RECORDED' THEN p_event->'details'->'invoice' ELSE p_event->'details'->'after' END;
    IF p_event->>'outcome' <> 'SUCCESS' OR actor->>'type' <> 'USER' OR p_event->>'source' <> 'APP'
      OR sale_invoice->>'id' IS DISTINCT FROM target->>'id'
      OR sale_invoice->>'reference' IS DISTINCT FROM target->>'reference'
      OR sale_invoice->>'customerName' IS DISTINCT FROM target->>'name' THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    FOREACH sale_balance IN ARRAY CASE WHEN p_event->>'action' = 'SALE_CHECKED_OUT'
      THEN ARRAY[p_event->'details'->'sale'] ELSE ARRAY[p_event->'details'->'before', p_event->'details'->'after'] END LOOP
      IF (sale_balance->>'amountPaid')::double precision > (sale_invoice->>'totalAmount')::double precision
        OR (sale_balance->>'remainingBalance')::double precision <>
          round(greatest(0, round((sale_invoice->>'totalAmount')::numeric, 2) - round((sale_balance->>'amountPaid')::numeric, 2)), 2)::double precision THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    sale_payment := CASE p_event->>'action' WHEN 'SALE_CHECKED_OUT' THEN p_event->'details'->'initialPayment'
      WHEN 'SALE_PAYMENT_RECORDED' THEN p_event->'details'->'payment' END;
    IF sale_payment IS NOT NULL AND (
      (sale_payment->>'amountApplied')::double precision <= 0
      OR (sale_payment->>'amountTendered')::double precision < (sale_payment->>'amountApplied')::double precision
      OR (sale_payment->>'changeDue')::double precision <>
        round((sale_payment->>'amountTendered')::numeric - (sale_payment->>'amountApplied')::numeric, 2)::double precision
      OR (sale_payment->>'method' <> 'CASH' AND (sale_payment->>'changeDue')::double precision <> 0)) THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    IF p_event->>'action' = 'SALE_PAYMENT_RECORDED' THEN
      IF (sale_payment->>'sequence')::integer <= 1
        OR (p_event->'details'->'after'->>'amountPaid')::double precision <>
          round((p_event->'details'->'before'->>'amountPaid')::numeric + (sale_payment->>'amountApplied')::numeric, 2)::double precision THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
      expected_key := 'sale:payment:' || (sale_payment->>'id');
    ELSE
      IF p_event->>'action' = 'SALE_CHECKED_OUT' THEN
        IF sale_invoice->>'status' <> 'COMPLETED' OR (sale_payment->>'sequence')::integer <> 1
          OR (sale_invoice->>'amountPaid')::double precision <> (sale_payment->>'amountApplied')::double precision
          OR (p_event->'details'->>'quotation' IS NOT NULL AND lower(btrim(p_event->'details'->'quotation'->>'statusBefore')) <> 'approved') THEN
          RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
        END IF;
        expected_key := CASE WHEN p_event->'details'->>'quotation' IS NOT NULL
          THEN 'quotation:checkout:' || (p_event->'details'->'quotation'->>'id') ELSE 'sale:checkout:' || (sale_invoice->>'id') END;
        direction := -1;
      ELSE
        IF p_event->'details'->'before'->>'id' IS DISTINCT FROM target->>'id'
          OR p_event->'details'->'before'->>'reference' IS DISTINCT FROM target->>'reference'
          OR p_event->'details'->'before'->>'status' <> 'COMPLETED' OR sale_invoice->>'status' <> 'VOIDED'
          OR p_event->'details'->'before'->>'totalAmount' IS DISTINCT FROM sale_invoice->>'totalAmount'
          OR p_event->'details'->'before'->>'amountPaid' IS DISTINCT FROM sale_invoice->>'amountPaid'
          OR p_event->'details'->'before'->>'paymentCount' IS DISTINCT FROM sale_invoice->>'paymentCount'
          OR p_event->'details'->'before'->>'itemsDigest' IS DISTINCT FROM sale_invoice->>'itemsDigest'
          OR p_event->'details'->>'reason' IS DISTINCT FROM btrim(p_event->'details'->>'reason', ' ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') THEN
          RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
        END IF;
        expected_key := 'sale:void:' || (sale_invoice->>'id');
        direction := 1;
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_event->'details'->'stockEffects') AS e
        GROUP BY e->>'materialId' HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
      FOR effect IN SELECT * FROM jsonb_array_elements(p_event->'details'->'stockEffects') LOOP
        IF (effect->>'quantity')::double precision <= 0 OR (effect->>'quantityDelta')::double precision * direction <= 0
          OR (effect->>'quantityDelta')::double precision <> (effect->>'newQuantity')::double precision - (effect->>'oldQuantity')::double precision
          OR (effect->>'newQuantity')::double precision <> (effect->>'oldQuantity')::double precision + direction * (effect->>'quantity')::double precision THEN
          RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
        END IF;
      END LOOP;
    END IF;
    IF p_event->>'eventKey' IS DISTINCT FROM expected_key THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF p_event->>'action' IN ('SALES_CSV_GENERATED', 'INVENTORY_CSV_GENERATED', 'QUOTATIONS_CSV_GENERATED', 'AUDIT_CSV_GENERATED') THEN
    IF p_event->>'outcome' <> 'SUCCESS' OR actor->>'type' <> 'USER' OR p_event->>'source' <> 'APP'
      OR target->>'id' IS DISTINCT FROM actor->>'id'
      OR target->>'reference' IS DISTINCT FROM p_event->'details'->>'filename'
      OR (p_event->'details'->>'filename') !~ '^[a-z0-9-]+\.csv$'
      OR (p_event->>'action' IN ('SALES_CSV_GENERATED', 'AUDIT_CSV_GENERATED') AND actor->>'role' = 'EMPLOYEE')
      OR (p_event->>'action' = 'AUDIT_CSV_GENERATED' AND (
        p_event->'subject'->>'id' IS DISTINCT FROM actor->>'id'
        OR p_event->'subject'->>'role' IS DISTINCT FROM actor->>'role')) THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END;
$$;
