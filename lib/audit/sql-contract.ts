import { AUDIT_ENVELOPE_SCHEMA } from "./contract";
import { AUDIT_ACTIONS, LEGACY_AUDIT_ACTIONS } from "./registry";

export function auditSqlContract() {
  return { envelope: AUDIT_ENVELOPE_SCHEMA, actions: AUDIT_ACTIONS, legacyActions: LEGACY_AUDIT_ACTIONS };
}

// Emit this definition into a NEW reviewed migration whenever the registry or
// envelope changes. Never edit an already deployed migration. Integration tests
// compare this contract with the installed SQL function to detect drift.
export function renderAuditSqlContract() {
  return `-- Generated from lib/audit via scripts/render-audit-contract.ts.\n` +
    `CREATE OR REPLACE FUNCTION public.roofing_audit_contract()\n` +
    `RETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $audit_contract$\n` +
    `  SELECT $audit_json$${JSON.stringify(auditSqlContract(), null, 2)}$audit_json$::jsonb;\n` +
    `$audit_contract$;\n`;
}
