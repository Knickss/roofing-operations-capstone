import { isAdministratorRole, type Role } from "@/lib/auth/policy";
import type { AuditAction } from "@/lib/audit/registry";
import type { RecentActivityCategory } from "./types";

const STAFF_ACTIONS = [
  "SALE_CHECKED_OUT", "SALE_PAYMENT_RECORDED", "SALE_VOIDED",
  "QUOTATION_DRAFT_CREATED", "QUOTATION_DRAFT_UPDATED", "QUOTATION_DRAFT_DELETED",
  "QUOTATION_ISSUED", "QUOTATION_UPDATED", "QUOTATION_APPROVED", "QUOTATION_REJECTED",
  "QUOTATION_APPROVAL_REVOKED", "QUOTATION_REOPENED", "QUOTATION_ARCHIVED", "QUOTATION_RESTORED",
] as const satisfies readonly AuditAction[];

const INVENTORY_ACTIONS = [
  "STOCK_ADJUSTED", "MATERIAL_CREATED", "MATERIAL_UPDATED", "MATERIAL_DELETED",
  "MATERIAL_ARCHIVED", "MATERIAL_RESTORED", "CATALOG_IMPORTED",
] as const satisfies readonly AuditAction[];

// Organizational account changes only. Sign-ins, credential changes, exports,
// provider internals and future unreviewed actions stay in the full Audit Log.
const SECURITY_ACTIONS = [
  "ACCOUNT_CREATED", "ACCOUNT_DEACTIVATED", "ACCOUNT_REACTIVATED", "ROLE_CHANGED",
  "OWNERSHIP_TRANSFERRED", "OWNER_PROMOTED",
] as const satisfies readonly AuditAction[];

export class RecentActivityQueryError extends Error {
  readonly status = 400;
  constructor() { super("Choose Business or Security activity."); }
}

export class RecentActivityAccessError extends Error {
  readonly status = 403;
  constructor() { super("You do not have access to this activity."); }
}

export function parseRecentActivityCategory(params: URLSearchParams): RecentActivityCategory {
  for (const key of params.keys()) {
    if (key !== "category") throw new RecentActivityQueryError();
  }
  const values = params.getAll("category");
  if (values.length === 0) return "BUSINESS";
  if (values.length !== 1 || (values[0] !== "BUSINESS" && values[0] !== "SECURITY")) {
    throw new RecentActivityQueryError();
  }
  return values[0];
}

export function recentActivityActions(role: Role, category: RecentActivityCategory): readonly AuditAction[] {
  if (category === "SECURITY") {
    if (!isAdministratorRole(role)) throw new RecentActivityAccessError();
    return SECURITY_ACTIONS;
  }
  return isAdministratorRole(role) ? [...STAFF_ACTIONS, ...INVENTORY_ACTIONS] : STAFF_ACTIONS;
}
