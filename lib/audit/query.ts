import {
  daysInclusive, isValidDateOnly, manilaToday, startOfMonth,
} from "@/lib/analytics-dates";
import type { AuditLogQuery } from "./types";

export const AUDIT_DEFAULT_PAGE_SIZE = 20;
export const AUDIT_MAX_PAGE_SIZE = 200;
export const AUDIT_MAX_SEARCH_LENGTH = 80;
export const AUDIT_MAX_RANGE_DAYS = 366;

export class AuditQueryError extends Error {
  readonly status = 400;
  readonly code = "INVALID_AUDIT_QUERY";
}

function choice<T extends string>(value: string | null, values: readonly T[], field: string): T | null {
  if (!value || value === "ALL") return null;
  const found = values.find((item) => item === value);
  if (!found) throw new AuditQueryError(`Invalid ${field} filter.`);
  return found;
}

function positiveInteger(value: string | null, fallback: number, field: string) {
  if (!value) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < 1) {
    throw new AuditQueryError(`${field} must be a positive integer.`);
  }
  return number;
}

export function parseAuditLogQuery(params: URLSearchParams, today = manilaToday()): AuditLogQuery {
  const fields = new Set(["category", "tab", "group", "from", "to", "actor", "affectedAccount", "action", "outcome", "q", "page", "pageSize"]);
  for (const key of params.keys()) {
    if (!fields.has(key) || params.getAll(key).length !== 1) {
      throw new AuditQueryError("Unsupported or repeated audit query parameter.");
    }
  }
  const categoryValue = params.get("category") || params.get("tab") || "BUSINESS";
  if (params.get("category") && params.get("tab") && params.get("category") !== params.get("tab")) {
    throw new AuditQueryError("category and tab must match.");
  }
  const category = choice(categoryValue, ["BUSINESS", "SECURITY"] as const, "category") ?? "ALL";
  const group = choice(params.get("group"), ["SIGN_IN_VERIFICATION", "ACCOUNTS_PERMISSIONS"] as const, "group");
  if (group && category === "BUSINESS") throw new AuditQueryError("Security groups require Security or All Activity.");
  const from = params.get("from")?.trim() || startOfMonth(today);
  const to = params.get("to")?.trim() || today;
  if (!isValidDateOnly(from) || !isValidDateOnly(to)) throw new AuditQueryError("from and to must be valid YYYY-MM-DD dates.");
  if (from > to) throw new AuditQueryError("from must be on or before to.");
  if (daysInclusive(from, to) > AUDIT_MAX_RANGE_DAYS) throw new AuditQueryError("Date range cannot exceed 366 days.");
  const q = params.get("q")?.trim() || null;
  if (q && (q.length > AUDIT_MAX_SEARCH_LENGTH || /[\u0000-\u001f\u007f]/u.test(q))) {
    throw new AuditQueryError("Search must contain at most 80 characters without control characters.");
  }
  const actor = params.get("actor")?.trim() || null;
  if (actor && (actor.length > 128 || /[\u0000-\u001f\u007f]/u.test(actor))) throw new AuditQueryError("Invalid actor filter.");
  const affectedAccount = params.get("affectedAccount")?.trim().toLowerCase() || null;
  if (affectedAccount && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(affectedAccount)) {
    throw new AuditQueryError("Invalid affected account filter.");
  }
  if (affectedAccount && category === "BUSINESS") throw new AuditQueryError("Affected accounts require Security or All Activity.");
  const action = params.get("action") || null;
  if (action && (action.length > 64 || !/^[A-Z][A-Z0-9_]*$/.test(action))) throw new AuditQueryError("Invalid action filter.");
  const outcome = choice(params.get("outcome"), ["SUCCESS", "FAILED", "BLOCKED", "UNKNOWN", "NOT_RECORDED"] as const, "outcome");
  const page = positiveInteger(params.get("page"), 1, "page");
  const pageSize = Math.min(positiveInteger(params.get("pageSize"), AUDIT_DEFAULT_PAGE_SIZE, "pageSize"), AUDIT_MAX_PAGE_SIZE);
  if ((page - 1) * pageSize > 2_147_483_647) throw new AuditQueryError("Requested page is too large.");
  return { category, group, from, to, actor, affectedAccount, action, outcome, q, page, pageSize };
}
