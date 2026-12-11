import { serializeCsv } from "@/lib/csv";
import { formatAuditTimestamp } from "./format";
import { presentAuditDetails } from "./presentation";
import type { AuditReadEvent } from "./read";
import type { AuditLogQuery } from "./types";

export const AUDIT_CSV_COLUMNS = ["Event ID", "Date & Time (Asia/Manila)", "Performed by", "Role", "Action", "Target", "Reference", "Result", "Category", "Group", "Source", "Legacy", "Details", "Affected account"] as const;

export function buildAuditCsv(events: readonly AuditReadEvent[]) {
  return serializeCsv([[...AUDIT_CSV_COLUMNS], ...events.map((event) => [
    event.id, formatAuditTimestamp(event.createdAt), event.actor.name, event.actor.roleLabel,
    event.actionLabel, event.target.name, event.target.reference ?? event.target.id ?? "",
    event.outcomeLabel, event.category ?? "Not recorded", event.group ?? "Not recorded",
    event.source ?? "Not recorded", event.isLegacy ? "Yes" : "No",
    presentAuditDetails(event).map((section) => `${section.title}: ${section.rows.map((row) => `${row.label}: ${row.before === undefined ? row.value : `${row.before} → ${row.value}`}`).join("; ")}`).join(" | "),
    event.affectedAccount ? `${event.affectedAccount.name} · ${event.affectedAccount.roleLabel} (${event.affectedAccount.id})` : "",
  ])]);
}

export function auditCsvFilename(query: Pick<AuditLogQuery, "category" | "from" | "to">) {
  return `audit-${query.category.toLowerCase()}-${query.from}-to-${query.to}.csv`;
}
