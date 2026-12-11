import { daysInclusive, isValidDateOnly } from "@/lib/analytics-dates";
import { AUDIT_MAX_RANGE_DAYS } from "./query";
import type { AuditCategoryFilter, AuditLogQuery, AuditLogListResponse } from "./types";

export function auditQueryParams(query: AuditLogQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== "") params.set(key, String(value));
  }
  return params;
}

export function auditDateError(from: string, to: string): string | null {
  if (!from || !to) return "Enter both dates to update the range.";
  if (!isValidDateOnly(from) || !isValidDateOnly(to)) return "Enter valid dates.";
  if (from > to) return "From must be on or before Through.";
  if (daysInclusive(from, to) > AUDIT_MAX_RANGE_DAYS) return "Date range cannot exceed 366 days.";
  return null;
}

type DropdownFilters = Pick<AuditLogQuery, "group" | "actor" | "affectedAccount" | "action" | "outcome" | "pageSize">;
export function changeAuditDropdown(query: AuditLogQuery, filters: Partial<DropdownFilters>): AuditLogQuery {
  return { ...query, ...filters, page: 1 };
}

export function changeAuditCategory(query: AuditLogQuery, category: AuditCategoryFilter): AuditLogQuery {
  return { ...query, category, group: null, actor: null, affectedAccount: null, action: null, outcome: null, page: 1 };
}

// Preserve the recorded label of a selected identity when a new date scope has
// no matching snapshot. Other choices always come from the new authorized scope.
export function retainSelectedAuditOptions(previous: AuditLogListResponse["filterOptions"] | undefined,
  response: AuditLogListResponse): AuditLogListResponse["filterOptions"] {
  const next = response.filterOptions;
  const actor = previous?.actors.find((item) => item.id === response.filters.actor);
  const account = previous?.affectedAccounts.find((item) => item.id === response.filters.affectedAccount);
  const action = previous?.actions.find((item) => item.value === response.filters.action);
  return { ...next,
    actors: actor && !next.actors.some((item) => item.id === actor.id) ? [...next.actors, actor] : next.actors,
    affectedAccounts: account && !next.affectedAccounts.some((item) => item.id === account.id) ? [...next.affectedAccounts, account] : next.affectedAccounts,
    actions: action && !next.actions.some((item) => item.value === action.value) ? [...next.actions, action] : next.actions,
  };
}
