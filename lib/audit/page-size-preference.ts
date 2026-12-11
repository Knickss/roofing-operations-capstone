import { AUDIT_DEFAULT_PAGE_SIZE } from "./query";

export const AUDIT_PAGE_SIZE_OPTIONS = [20, 50, 100, 200] as const;
type AuditPageSize = (typeof AUDIT_PAGE_SIZE_OPTIONS)[number];

function storageKey(userId: string) {
  return `roofing:audit-logs:page-size:${userId}`;
}

export function readAuditPageSize(userId: string): number {
  if (typeof window === "undefined") return AUDIT_DEFAULT_PAGE_SIZE;
  try {
    const stored = window.localStorage.getItem(storageKey(userId));
    return AUDIT_PAGE_SIZE_OPTIONS.find((size) => String(size) === stored) ?? AUDIT_DEFAULT_PAGE_SIZE;
  } catch {
    return AUDIT_DEFAULT_PAGE_SIZE;
  }
}

export function saveAuditPageSize(userId: string, pageSize: AuditPageSize): void {
  try {
    window.localStorage.setItem(storageKey(userId), String(pageSize));
  } catch {
    // The current selection still works when browser storage is unavailable.
  }
}
