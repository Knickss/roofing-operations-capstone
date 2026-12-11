import {
  auditBoolean, auditEnum, auditNullable, auditObject, auditOptional, auditString, auditUuid,
  type AuditSchema, type InferAuditSchema,
} from "./schema";
import { STOCK_REASON_CODES } from "../catalog/stock-adjustment";
import { CATALOG_CATEGORIES } from "../catalog/constants";
import { COMMERCIAL_LINE_SOURCES } from "../estimator/commercial-source";

export const AUDIT_OUTCOMES = {
  SUCCESS: "Success", FAILED: "Failed", BLOCKED: "Blocked", UNKNOWN: "Outcome unknown",
} as const;

export const AUDIT_SOURCES = ["APP", "CLI", "DATABASE", "SUPABASE", "REPLAY"] as const;
export const AUDIT_ROLES = ["OWNER", "ADMIN", "EMPLOYEE"] as const;

// These are the payload fields used by the existing account routes and CLI
// writers. Historical rows are not rewritten; new legacy inserts also exclude
// secret/body/exception fields while those writers await their assigned phases.
export const LEGACY_AUDIT_ACTIONS = {
  ACCOUNT_CREATED: { label: "Account created", group: "ACCOUNTS_PERMISSIONS", fields: ["email", "displayName", "role", "isActive"] },
  ROLE_CHANGED: { label: "Account role changed", group: "ACCOUNTS_PERMISSIONS", fields: ["email", "displayName", "role", "isActive"] },
  ACCOUNT_DEACTIVATED: { label: "Account deactivated", group: "ACCOUNTS_PERMISSIONS", fields: ["isActive"] },
  ACCOUNT_REACTIVATED: { label: "Account reactivated", group: "ACCOUNTS_PERMISSIONS", fields: ["isActive"] },
  OWNER_PROMOTED: { label: "Owner promoted", group: "ACCOUNTS_PERMISSIONS", fields: ["role", "isActive"] },
  OWNER_TRANSFERRED_IN: { label: "Ownership received (legacy)", group: "ACCOUNTS_PERMISSIONS", fields: ["role", "isActive"] },
  OWNER_TRANSFERRED_OUT: { label: "Ownership relinquished (legacy)", group: "ACCOUNTS_PERMISSIONS", fields: ["role", "isActive"] },
  PASSWORD_CHANGED: { label: "Password changed", group: "ACCOUNTS_PERMISSIONS", fields: ["changed"] },
  PASSWORD_RESET: { label: "Password reset", group: "ACCOUNTS_PERMISSIONS", fields: ["changed", "resetByBootstrapCommand"] },
  EMAIL_CHANGE_REQUESTED: { label: "Email change requested", group: "ACCOUNTS_PERMISSIONS", fields: ["email", "requestedEmail", "confirmationRequired"] },
} as const;
const role = auditEnum(AUDIT_ROLES);
const name = auditNullable(auditString(100));
const accountState = auditObject({ displayName: name, role, isActive: auditBoolean });
const accountIdentity = auditObject({ userId: auditUuid, displayName: name, role });
const statusChange = auditObject({
  before: auditObject({ isActive: auditBoolean }), after: auditObject({ isActive: auditBoolean }),
});
const requestContext = auditOptional(auditObject({
  ip: auditOptional(auditString(45)),
  browser: auditOptional(auditEnum(["EDGE", "CHROME", "FIREFOX", "SAFARI", "OTHER"])),
  platform: auditOptional(auditEnum(["WINDOWS", "ANDROID", "IOS", "MACOS", "LINUX", "OTHER"])),
}));
const providerEvidence = auditOptional(auditObject({
  sourceId: auditUuid,
  recordedAt: auditNullable(auditString(35)),
}));
const providerChange = auditObject({ changed: auditBoolean, provider: providerEvidence });
const materialState = auditObject({
  name: auditString(200), sku: auditNullable(auditString(128)),
  stockQuantity: { type: "number", minimum: 0 }, pricePerMeter: { type: "number", minimum: 0 },
  unitType: auditEnum(["METER", "PIECE", "BOX"]),
  fulfillmentMode: auditEnum(["STOCKED", "MADE_TO_ORDER"]),
  availability: auditEnum(["AVAILABLE", "UNAVAILABLE"]),
  // Optional additions retain compatibility with Phase 1's recorded v1 events.
  category: auditOptional(auditString(100)),
  effectiveCoverage: auditOptional(auditNullable({ type: "number" })),
  minimumSaleQuantity: auditOptional(auditNullable({ type: "number", integer: true, minimum: 1, maximum: 2147483647 })),
  maximumSaleQuantity: auditOptional(auditNullable({ type: "number", integer: true, minimum: 1, maximum: 2147483647 })),
  mouldingUsableLengthMm: auditOptional(auditNullable({ type: "number", integer: true, minimum: 1, maximum: 100000 })),
  wasteFactor: auditOptional({ type: "number", minimum: 0 }),
  reorderLevel: auditOptional({ type: "number", minimum: 0 }),
  allowedColors: auditOptional({ type: "array", items: auditString(100), maxItems: 50 }),
  profile: auditOptional(auditNullable(auditString(200))),
  widthMm: auditOptional(auditNullable({ type: "number", minimum: 0 })),
  thicknessMm: auditOptional(auditNullable({ type: "number", minimum: 0 })),
  materialType: auditOptional(auditNullable(auditString(200))),
  finish: auditOptional(auditNullable(auditString(200))),
  stockLengthMm: auditOptional(auditNullable({ type: "number", integer: true, minimum: 0 })),
  overlapMm: auditOptional(auditNullable({ type: "number", integer: true, minimum: 0 })),
  minimumReusableOffcutMm: auditOptional(auditNullable({ type: "number", integer: true, minimum: 0 })),
  ffdEligible: auditOptional(auditBoolean),
  canSellDirectly: auditOptional(auditBoolean),
});
const stockChange = auditObject({
  oldQuantity: { type: "number", minimum: 0 }, newQuantity: { type: "number", minimum: 0 },
  quantityDelta: { type: "number" }, unitType: auditEnum(["METER", "PIECE", "BOX"]),
  reasonCode: auditEnum([...STOCK_REASON_CODES, "FULFILLMENT_CHANGED"]),
  reasonLabel: auditString(100), otherReason: auditOptional(auditString(500)),
});

// Bounded previews keep before/after details within the shared 16 KiB limit.
// Counts and fingerprints cover the complete allowlisted configuration/lines.
const draftState = auditObject({
  id: auditString(128), reference: auditString(128), clientName: auditString(200),
  clientPhone: auditOptional(auditNullable(auditString(11))),
  roofTakeoffCount: { type: "number", integer: true, minimum: 0 },
  spandrelTakeoffCount: auditOptional({ type: "number", integer: true, minimum: 0 }),
  deckingTakeoffCount: auditOptional({ type: "number", integer: true, minimum: 0 }),
  mouldingSelectionCount: auditOptional({ type: "number", integer: true, minimum: 0 }),
  runCount: { type: "number", integer: true, minimum: 0 },
  addOnCount: { type: "number", integer: true, minimum: 0 },
  contingencyCount: { type: "number", integer: true, minimum: 0 },
  configurationDigest: auditString(64),
  preview: { type: "array", maxItems: 3, items: auditObject({
    kind: auditEnum(["ROOF", "RUN", "ADD_ON", "SPANDREL", "DECKING"]), label: auditNullable(auditString(100)),
    materialId: auditString(128), selectedColor: auditNullable(auditString(100)),
    widthM: auditNullable({ type: "number" }), lengthM: auditNullable({ type: "number" }),
    pitchDegrees: auditNullable({ type: "number" }), quantity: auditNullable({ type: "number" }),
    moulding: auditOptional(auditObject({ materialId: auditString(128), selectedColor: auditNullable(auditString(100)) })),
  }) },
});
const roofSheetsPreview = auditOptional(auditObject({
  totalSheetCount: { type: "number", integer: true, minimum: 1 },
  totalLinearMeters: { type: "number", minimum: 0 },
  batchCount: { type: "number", integer: true, minimum: 1 },
  batchesPreview: { type: "array", maxItems: 3, items: auditObject({
    sourceRoofId: auditString(64), sourceRoofLabel: auditString(40),
    sheetCount: { type: "number", integer: true, minimum: 1 },
    sheetLengthM: { type: "number", minimum: 0 }, totalLinearMeters: { type: "number", minimum: 0 },
    requestedLength: auditOptional({ type: "number", minimum: 0 }),
    requestedLengthUnit: auditOptional(auditEnum(["METER", "FOOT"])),
  }) },
}));
const panelsPreview = auditOptional(auditObject({
  kind: auditEnum(["SPANDREL", "DECKING"]),
  totalPanelCount: { type: "number", integer: true, minimum: 1 },
  totalLinearMeters: { type: "number", minimum: 0 },
  batchCount: { type: "number", integer: true, minimum: 1 },
  batchesPreview: { type: "array", maxItems: 3, items: auditObject({
    sourceTakeoffId: auditString(64), sourceTakeoffLabel: auditString(40),
    panelCount: { type: "number", integer: true, minimum: 1 },
    panelLengthM: { type: "number", minimum: 0 }, totalLinearMeters: { type: "number", minimum: 0 },
  }) },
}));
const commercialSourcePreview = auditOptional(auditObject({
  source: auditEnum(COMMERCIAL_LINE_SOURCES), takeoffCount: { type: "number", integer: true, minimum: 0 },
  takeoffIdsPreview: { type: "array", maxItems: 3, items: auditString(64) },
}));
const quotationState = auditObject({
  id: auditString(128), reference: auditString(128), clientName: auditString(200), status: auditString(64),
  clientPhone: auditOptional(auditNullable(auditString(11))),
  totalAmount: { type: "number" }, itemCount: { type: "number", integer: true, minimum: 0 },
  itemsDigest: auditString(64), calculationDigest: auditNullable(auditString(64)),
  roofLength: { type: "number" }, roofWidth: { type: "number" }, pitchDegrees: { type: "number" },
  gutterRun: { type: "number" }, roofLengthMode: auditNullable(auditString(64)),
  archive: auditNullable(auditObject({
    archivedAt: auditString(35), archivedByUserId: auditNullable(auditUuid),
    archivedByName: auditNullable(auditString(100)), reason: auditNullable(auditString(500)),
  })),
  itemsPreview: { type: "array", maxItems: 3, items: auditObject({
    materialId: auditString(128), materialName: auditNullable(auditString(100)), sku: auditNullable(auditString(64)),
    quantity: { type: "number" }, subtotal: { type: "number" },
    unitPrice: auditNullable({ type: "number" }), unitType: auditNullable(auditString(64)),
    roofSheets: roofSheetsPreview,
    panels: panelsPreview,
    commercialSource: commercialSourcePreview,
    selectedColor: auditNullable(auditString(100)),
  }) },
});
const quotationChange = auditObject({ before: quotationState, after: quotationState });
const quotationDecision = auditObject({ before: quotationState, after: quotationState, reason: auditNullable(auditString(500)) });

const money = { type: "number", minimum: 0 } as const;
const salePayment = auditObject({
  id: auditString(128), reference: auditString(128),
  sequence: { type: "number", integer: true, minimum: 1 },
  method: auditEnum(["CASH", "GCASH", "BANK_TRANSFER"]),
  amountApplied: money, amountTendered: money, changeDue: money, paidAt: auditString(35),
});
const saleInvoice = auditObject({
  id: auditString(128), reference: auditString(128), customerName: auditString(200), totalAmount: money,
});
const saleBalance = auditObject({ amountPaid: money, remainingBalance: money });
const saleState = auditObject({
  ...saleInvoice.properties, ...saleBalance.properties,
  status: auditEnum(["COMPLETED", "VOIDED"]), fulfillment: auditEnum(["PICKUP", "DELIVERY"]), deliveryFee: money,
  paymentDueAt: auditNullable(auditString(35)),
  customerPhone: auditOptional(auditNullable(auditString(30))),
  paymentTerms: auditOptional(auditObject({ initialPaymentPercent: money, balanceDueDays: { type: "number", integer: true, minimum: 1 } })),
  paymentCount: { type: "number", integer: true, minimum: 0 },
  itemCount: { type: "number", integer: true, minimum: 0 }, itemsDigest: auditString(64),
  itemsPreview: { type: "array", maxItems: 3, items: auditObject({
    materialId: auditString(128), name: auditString(100), sku: auditNullable(auditString(64)), unitType: auditString(64),
    quantity: money, priceSold: money, subtotal: money, selectedColor: auditNullable(auditString(100)),
    fulfillmentMode: auditOptional(auditNullable(auditEnum(["STOCKED", "MADE_TO_ORDER"]))),
    roofSheets: roofSheetsPreview,
    panels: panelsPreview,
    commercialSource: commercialSourcePreview,
  }) },
});
const saleStockEffects = { type: "array", maxItems: 1000, items: auditObject({
  materialId: auditString(128), materialName: auditString(100), sku: auditNullable(auditString(64)), unitType: auditString(64),
  oldQuantity: money, newQuantity: money, quantityDelta: { type: "number" }, quantity: money,
}) } as const;

type ActionDefinition = {
  label: string;
  category: "BUSINESS" | "SECURITY";
  group: "ACCOUNTS_PERMISSIONS" | "SIGN_IN_VERIFICATION" | "INVENTORY" | "QUOTATIONS" | "SALES" | "SETTINGS";
  targetType: "ACCOUNT" | "AUTHENTICATION" | "MATERIAL" | "CATALOG" | "QUOTATION" | "QUOTATION_DRAFT" | "SALE" | "EXPORT" | "BUSINESS_SETTINGS";
  details: AuditSchema;
  detailsMaxBytes?: number;
};

const businessSettingsState = auditObject({
  legalName: auditString(200), tradeName: auditString(200), tagline: auditNullable(auditString(200)),
  addressLines: { type: "array", maxItems: 6, items: auditString(100) },
  phone: auditNullable(auditString(50)), email: auditNullable(auditString(254)), taxId: auditNullable(auditString(50)),
  logoDigest: auditNullable(auditString(64)),
  quotationTerms: { type: "array", maxItems: 8, items: auditString(600) },
  paymentInstructions: { type: "array", maxItems: 2000, items: auditString(2000) },
  receiptFooter: { type: "array", maxItems: 500, items: auditString(500) },
  operatingDefaults: auditOptional(auditObject({
    initialPaymentPercent: { type: "number", minimum: 0.01 },
    balanceDueDays: { type: "number", integer: true, minimum: 1 },
    acceptedPaymentMethods: { type: "array", maxItems: 3, items: auditEnum(["CASH", "GCASH", "BANK_TRANSFER"]) },
    defaultDeliveryFee: { type: "number", minimum: 0 },
    quotationValidityDays: { type: "number", integer: true, minimum: 0 },
    defaultLowStockLevel: { type: "number", minimum: 0 },
    estimatorPitchDegrees: { type: "number", minimum: 0 },
    estimatorLengthMode: auditEnum(["HORIZONTAL_RUN", "SLOPE_LENGTH"]),
    estimatorRedirectToDrafts: auditOptional({ type: "boolean" }),
    quotationsDefaultTab: auditOptional(auditEnum(["drafts", "active", "sold", "rejected", "archived"])),
    posQuotationsDefaultTab: auditOptional(auditEnum(["approved", "outstanding"])),
  })),
});

// Initial contracts only. Declaring an action here does not instrument a flow.
// Later phases add event-specific payloads and migrate the SQL validator with them.
export const AUDIT_ACTIONS = {
  BUSINESS_SETTINGS_UPDATED: { label: "Business settings updated", category: "BUSINESS", group: "SETTINGS", targetType: "BUSINESS_SETTINGS", detailsMaxBytes: 131072, details: auditObject({ before: businessSettingsState, after: businessSettingsState }) },
  ACCOUNT_CREATED: { label: "Account created", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ profile: accountState }) },
  ROLE_CHANGED: { label: "Account role changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ before: auditObject({ role }), after: auditObject({ role }) }) },
  DISPLAY_NAME_CHANGED: { label: "Account name changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ before: auditObject({ displayName: name }), after: auditObject({ displayName: name }) }) },
  ACCOUNT_DEACTIVATED: { label: "Account deactivated", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: statusChange },
  ACCOUNT_REACTIVATED: { label: "Account reactivated", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: statusChange },
  OWNERSHIP_TRANSFERRED: { label: "Ownership transferred", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ previousOwner: accountIdentity, newOwner: accountIdentity }) },
  OWNER_PROMOTED: { label: "Owner promoted", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ before: auditObject({ role }), after: auditObject({ role }) }) },
  AUTH_BAN_SYNCHRONIZED: { label: "Account ban synchronized", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ banned: auditBoolean, reasonCode: auditOptional(auditEnum(["PROVIDER_REJECTED", "PROVIDER_UNAVAILABLE"])) }) },
  PASSWORD_AUTHENTICATION: { label: "Password checked", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ purpose: auditEnum(["LOGIN", "CURRENT_PASSWORD"]), reasonCode: auditEnum(["ACCEPTED", "VERIFICATION_REQUIRED", "INVALID_CREDENTIALS", "ACCOUNT_DISABLED", "THROTTLED", "PROVIDER_UNAVAILABLE"]), request: requestContext }) },
  LOGIN_COMPLETED: { label: "Logged in", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ verificationRequired: auditBoolean, request: requestContext }) },
  LOGIN_CODE_SENT: { label: "Verification code requested", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ resend: auditBoolean, reasonCode: auditEnum(["SENT", "RESEND_COOLDOWN", "THROTTLED", "PROVIDER_REJECTED", "PROVIDER_UNAVAILABLE", "ATTEMPT_LIMIT", "CHALLENGE_EXPIRED", "LOGIN_REQUIRED", "ACCOUNT_DISABLED"]), request: requestContext }) },
  LOGIN_CODE_VERIFIED: { label: "Verification code checked", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ reasonCode: auditEnum(["ACCEPTED", "INVALID_CODE", "THROTTLED", "PROVIDER_UNAVAILABLE", "ATTEMPT_LIMIT", "CHALLENGE_EXPIRED", "LOGIN_REQUIRED", "ACCOUNT_DISABLED"]), remainingAttempts: auditOptional({ type: "number", integer: true, minimum: 0 }), request: requestContext }) },
  LOGIN_VERIFICATION_LOCKED: { label: "Sign-in verification locked", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ failures: { type: "number", integer: true, minimum: 0 }, windowStartedAt: auditString(35), retryAt: auditString(35), request: requestContext }) },
  LOGIN_SESSION_FAILED: { label: "Sign-in session failed", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ reasonCode: auditEnum(["COOKIE_WRITE_FAILED", "SESSION_INSTALL_FAILED", "SESSION_INVALIDATED"]), request: requestContext }) },
  LOGIN_CANCELLED: { label: "Pending sign-in cancelled", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ request: requestContext }) },
  LOGOUT_COMPLETED: { label: "Logged out", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ scope: auditEnum(["ACCOUNT", "CURRENT"]), reasonCode: auditOptional(auditEnum(["PROVIDER_UNAVAILABLE", "COOKIE_WRITE_FAILED"])), request: requestContext }) },
  PASSWORD_CHANGED: { label: "Password changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: providerChange },
  PASSWORD_RESET: { label: "Password reset", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ changed: auditBoolean }) },
  EMAIL_CHANGE_REQUESTED: { label: "Email change requested", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ requestedEmail: auditString(254), confirmationRequired: auditBoolean }) },
  RECOVERY_REQUESTED: { label: "Password recovery requested", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ requested: auditBoolean, provider: providerEvidence }) },
  EMAIL_CHANGED: { label: "Email changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: providerChange },
  CREDENTIAL_STORAGE_CHANGED: { label: "Credential storage changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: providerChange },
  AUTH_ACCOUNT_CREATED: { label: "Authentication account created", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ exists: auditBoolean, provider: providerEvidence }) },
  AUTH_ACCOUNT_DELETED: { label: "Authentication account deleted", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ exists: auditBoolean, provider: providerEvidence }) },
  AUTH_ACCOUNT_BAN_CHANGED: { label: "Provider account ban changed", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ banned: auditBoolean, provider: providerEvidence }) },
  ACCOUNT_SESSIONS_INVALIDATED: { label: "Account sessions invalidated", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ reasonCode: auditEnum(["ROLE_CHANGED", "DEACTIVATED", "REACTIVATED", "AUTH_VERSION_CHANGED", "ACCOUNT_REMOVED"]) }) },
  SESSION_REVOKED: { label: "Application session revoked", category: "SECURITY", group: "SIGN_IN_VERIFICATION", targetType: "AUTHENTICATION", details: auditObject({ purpose: auditEnum(["LOGIN", "RECOVERY"]), verified: auditBoolean, reasonCode: auditEnum(["REVOKED", "REMOVED"]) }) },
  SECURITY_ACTION_DENIED: { label: "Security action denied", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "ACCOUNT", details: auditObject({ requestedAction: auditEnum(["MANAGE_ACCOUNT", "TRANSFER_OWNERSHIP", "CHANGE_PASSWORD", "CHANGE_EMAIL", "MANAGE_CATALOG", "ADJUST_STOCK", "MANAGE_QUOTATION", "CHECKOUT", "RECORD_PAYMENT", "VOID_SALE", "EXPORT", "MANAGE_BUSINESS_SETTINGS"]), reasonCode: auditEnum(["UNAUTHENTICATED", "INSUFFICIENT_PERMISSION", "ACCOUNT_DISABLED", "VERIFICATION_REQUIRED", "CURRENT_PASSWORD_REJECTED"]), request: requestContext }) },
  MATERIAL_CREATED: { label: "Material created", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: auditObject({ after: materialState }) },
  MATERIAL_UPDATED: { label: "Material edited", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: auditObject({ before: materialState, after: materialState, stockChange: auditOptional(stockChange) }) },
  MATERIAL_DELETED: { label: "Material permanently deleted", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: auditObject({ before: materialState }) },
  MATERIAL_ARCHIVED: { label: "Material archived", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: auditObject({ before: materialState, after: materialState }) },
  MATERIAL_RESTORED: { label: "Material restored", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: auditObject({ before: materialState, after: materialState }) },
  STOCK_ADJUSTED: { label: "Stock adjusted", category: "BUSINESS", group: "INVENTORY", targetType: "MATERIAL", details: stockChange },
  CATALOG_IMPORTED: { label: "Catalog import completed", category: "BUSINESS", group: "INVENTORY", targetType: "CATALOG", details: auditObject({
    selected: { type: "number", integer: true, minimum: 0 }, inserted: { type: "number", integer: true, minimum: 0 },
    updated: { type: "number", integer: true, minimum: 0 }, unchanged: { type: "number", integer: true, minimum: 0 },
    coverageBackfilled: { type: "number", integer: true, minimum: 0 }, unavailableOnly: auditBoolean,
  }) },
  QUOTATION_DRAFT_CREATED: { label: "Shared quotation draft saved", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION_DRAFT", details: auditObject({ after: draftState }) },
  QUOTATION_DRAFT_UPDATED: { label: "Shared quotation draft edited", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION_DRAFT", details: auditObject({ before: draftState, after: draftState }) },
  QUOTATION_DRAFT_DELETED: { label: "Shared quotation draft deleted", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION_DRAFT", details: auditObject({ before: draftState }) },
  QUOTATION_ISSUED: { label: "Quotation issued", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: auditObject({ after: quotationState, sourceDraft: auditNullable(draftState) }) },
  QUOTATION_UPDATED: { label: "Issued quotation edited", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationChange },
  QUOTATION_CUSTOMER_EVENT: { label: "Quotation customer event recorded", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: auditObject({
    eventId: auditString(128), type: auditEnum(["PRESENTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "REOPENED", "REVISION_STARTED", "REVISION_CREATED", "SUPERSEDED"]),
    quotationVersion: auditString(35), happenedAt: auditString(35), recordedAt: auditString(35),
    method: auditNullable(auditString(32)), customerName: auditNullable(auditString(200)),
    reference: auditNullable(auditString(500)), reason: auditNullable(auditString(500)), relatedQuotationId: auditNullable(auditString(128)),
  }) },
  QUOTATION_APPROVED: { label: "Quotation approved", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationChange },
  QUOTATION_REJECTED: { label: "Quotation rejected", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationDecision },
  QUOTATION_APPROVAL_REVOKED: { label: "Quotation approval revoked", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationDecision },
  QUOTATION_REOPENED: { label: "Quotation reopened", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationDecision },
  QUOTATION_ARCHIVED: { label: "Quotation archived", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationChange },
  QUOTATION_RESTORED: { label: "Quotation restored", category: "BUSINESS", group: "QUOTATIONS", targetType: "QUOTATION", details: quotationChange },
  // Sales keep every actual stock effect, rather than truncating deductions or
  // restorations to a preview. Other actions retain their existing 16 KiB bound.
  SALE_CHECKED_OUT: { label: "Sale completed", category: "BUSINESS", group: "SALES", targetType: "SALE", detailsMaxBytes: 262144, details: auditObject({
    sale: saleState, initialPayment: salePayment, stockEffects: saleStockEffects,
    quotation: auditNullable(auditObject({ id: auditString(128), reference: auditString(128), clientName: auditString(200),
      statusBefore: auditString(64), statusAfter: auditEnum(["Converted to Sale"]) })),
  }) },
  SALE_PAYMENT_RECORDED: { label: "Installment payment recorded", category: "BUSINESS", group: "SALES", targetType: "SALE", detailsMaxBytes: 262144,
    details: auditObject({ invoice: saleInvoice, payment: salePayment, before: saleBalance, after: saleBalance }) },
  SALE_VOIDED: { label: "Sale voided", category: "BUSINESS", group: "SALES", targetType: "SALE", detailsMaxBytes: 262144,
    details: auditObject({ before: saleState, after: saleState, reason: auditString(500), stockEffects: saleStockEffects }) },
  QUOTATIONS_CSV_GENERATED: { label: "Quotations CSV generated for serving", category: "BUSINESS", group: "QUOTATIONS", targetType: "EXPORT", details: auditObject({
    dataset: auditEnum(["QUOTATIONS"]), filename: auditString(128), rowCount: { type: "number", integer: true, minimum: 0 }, request: requestContext,
    filters: auditObject({ view: auditEnum(["active", "sold", "rejected", "archived"]), q: auditNullable(auditString(200)) }),
  }) },
  SALES_CSV_GENERATED: { label: "Sales CSV generated for serving", category: "BUSINESS", group: "SALES", targetType: "EXPORT", details: auditObject({
    dataset: auditEnum(["SALES"]), filename: auditString(128), rowCount: { type: "number", integer: true, minimum: 0 }, request: requestContext,
    filters: auditObject({ from: auditString(10), to: auditString(10), q: auditNullable(auditString(80)),
      paymentMethod: auditNullable(auditEnum(["CASH", "GCASH", "BANK_TRANSFER"])), fulfillment: auditNullable(auditEnum(["PICKUP", "DELIVERY"])),
      source: auditNullable(auditEnum(["DIRECT", "QUOTATION"])), status: auditNullable(auditEnum(["COMPLETED", "VOIDED"])) }),
  }) },
  INVENTORY_CSV_GENERATED: { label: "Inventory CSV generated for serving", category: "BUSINESS", group: "INVENTORY", targetType: "EXPORT", details: auditObject({
    dataset: auditEnum(["INVENTORY"]), filename: auditString(128), rowCount: { type: "number", integer: true, minimum: 0 }, request: requestContext,
    filters: auditObject({ availability: auditEnum(["AVAILABLE", "UNAVAILABLE"]), category: auditNullable(auditEnum(CATALOG_CATEGORIES)),
      fulfillment: auditNullable(auditEnum(["STOCKED", "MADE_TO_ORDER"])), q: auditNullable(auditString(80)) }),
  }) },
  // Selected security filters can themselves be private. Keep the actor's
  // historical/current personal-security protections for this action.
  AUDIT_CSV_GENERATED: { label: "Audit CSV generated for serving", category: "SECURITY", group: "ACCOUNTS_PERMISSIONS", targetType: "EXPORT", details: auditObject({
    dataset: auditEnum(["AUDIT"]), filename: auditString(128), rowCount: { type: "number", integer: true, minimum: 0 }, request: requestContext,
    filters: auditObject({ category: auditEnum(["BUSINESS", "SECURITY", "ALL"]), group: auditNullable(auditEnum(["SIGN_IN_VERIFICATION", "ACCOUNTS_PERMISSIONS"])),
      from: auditString(10), to: auditString(10), actor: auditNullable(auditString(128)), action: auditNullable(auditString(64)),
      affectedAccount: auditOptional(auditNullable(auditUuid)),
      outcome: auditNullable(auditEnum(["SUCCESS", "FAILED", "BLOCKED", "UNKNOWN", "NOT_RECORDED"])), q: auditNullable(auditString(80)) }),
  }) },
} as const satisfies Record<string, ActionDefinition>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export type AuditDetails<A extends AuditAction> = InferAuditSchema<(typeof AUDIT_ACTIONS)[A]["details"]>;

export function isAuditAction(action: unknown): action is AuditAction {
  return typeof action === "string" && Object.hasOwn(AUDIT_ACTIONS, action);
}
