-- Phase 4: extend the closed login/security payload contract only.
-- No table rewrite, historical change, trigger, policy, or grant change.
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
