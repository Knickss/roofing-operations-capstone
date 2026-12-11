import type { AuditReadEvent } from "./read";

// Type-only imports keep this response contract usable by the later client UI.
export type AuditCategoryFilter = "BUSINESS" | "SECURITY" | "ALL";
export type AuditSecurityGroup = "SIGN_IN_VERIFICATION" | "ACCOUNTS_PERMISSIONS";
export type AuditOutcomeFilter = "SUCCESS" | "FAILED" | "BLOCKED" | "UNKNOWN" | "NOT_RECORDED";
export type AuditLogQuery = {
  category: AuditCategoryFilter;
  group: AuditSecurityGroup | null;
  from: string;
  to: string;
  actor: string | null;
  affectedAccount: string | null;
  action: string | null;
  outcome: AuditOutcomeFilter | null;
  q: string | null;
  page: number;
  pageSize: number;
};
export type AuditLogListItem = Omit<AuditReadEvent, "details" | "correlationId" | "source">;
export type AuditRecordLink = { href: string; label: string };
export type AuditLogDetailResponse = { event: AuditReadEvent; links?: AuditRecordLink[] };
export type AuditLogListResponse = {
  items: AuditLogListItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  filters: AuditLogQuery;
  // Options describe authorized history in the tab/date scope, before filters.
  filterOptions: {
    actors: AuditReadEvent["actor"][];
    affectedAccounts: NonNullable<AuditReadEvent["affectedAccount"]>[];
    actions: { value: string; label: string }[];
    outcomes: { value: AuditOutcomeFilter; label: string }[];
    categories: NonNullable<AuditReadEvent["category"]>[];
    groups: NonNullable<AuditReadEvent["group"]>[];
  };
};
