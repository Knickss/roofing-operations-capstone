import "server-only";
import { Prisma, type PrismaClient, type UserProfile } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, auditSubjectFromProfile } from "./contract";
import { writeAuditEvent } from "./write";
import { selectAuditExport } from "./service";
import { buildAuditCsv, auditCsvFilename } from "./export-csv";
import type { AuditLogQuery } from "./types";
import { buildSalesTransactionsCsv, salesTransactionsCsvFilename } from "@/lib/sales/export-csv";
import { buildSaleHistoryWhere, type SalesHistoryQuery } from "@/lib/sales/history-query";
import { saleListInclude, serializeSaleListItem } from "@/lib/sales/serialize";
import { buildMaterialsCsv, materialsCsvFilename } from "@/lib/catalog/export-materials";
import { matchesInventoryExport, type InventoryExportQuery } from "@/lib/catalog/export-query";
import { securityRequestContext } from "@/lib/auth/login-audit";
import { recordSecurityDenied } from "@/lib/auth/security-audit";
import { issuedQuotationViewWhere } from "@/lib/quotations/query";
import { quotationMatchesSearch, type QuotationExportQuery } from "@/lib/quotations/export-query";
import { buildQuotationsCsv, quotationsCsvFilename } from "@/lib/quotations/export-csv";
import { loadAnalyticsExportData } from "@/lib/analytics-server";
import { analyticsCsvFilename, buildAnalyticsCsv } from "@/lib/analytics-export";

type Database = Pick<PrismaClient, "$transaction"> & Parameters<typeof writeAuditEvent>[0];
export type GeneratedCsv = { csv: string; filename: string; rowCount: number };
export class ExportAccessError extends Error {
  readonly status = 403;
  readonly code = "EXPORT_ACCESS_DENIED";
  constructor() { super("Export permission changed. Reload and try again."); }
}

async function auditedExport(db: Database, actorId: string, adminOnly: boolean, request: Request | undefined,
  generate: (tx: Prisma.TransactionClient, profile: UserProfile) => Promise<GeneratedCsv>) {
  const result = await db.$transaction(async (tx) => {
    const [profile] = await tx.$queryRaw<UserProfile[]>`SELECT * FROM public."UserProfile" WHERE "userId" = ${actorId}::uuid FOR SHARE`;
    if (!profile?.isActive || profile.authSyncPending || (adminOnly && profile.role !== "ADMIN" && profile.role !== "OWNER")) {
      return { allowed: false as const, profile: profile ?? null };
    }
    return { allowed: true as const, value: await generate(tx, profile) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });
  if (result.allowed) return result.value;
  if (result.profile) {
    try { await recordSecurityDenied(db, auditActorFromProfile(result.profile), "EXPORT",
      result.profile.isActive ? "INSUFFICIENT_PERMISSION" : "ACCOUNT_DISABLED", result.profile, request); }
    catch { console.error("[audit] Export denial could not be recorded."); }
  }
  throw new ExportAccessError();
}

const exportTarget = (profile: UserProfile, filename: string, name: string) => ({ type: "EXPORT" as const, id: profile.userId, reference: filename, name });

export function exportQuotationsCsv(db: Database, actorId: string, query: QuotationExportQuery, request?: Request) {
  return auditedExport(db, actorId, false, request, async (tx, profile) => {
    const quotations = (await tx.quotation.findMany({
      where: issuedQuotationViewWhere(query.view),
      select: {
        id: true, clientName: true, createdAt: true, updatedAt: true, status: true,
        totalAmount: true, validUntil: true, archivedAt: true,
        sale: { select: { invoiceNumber: true } }, _count: { select: { items: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })).filter((quotation) => quotationMatchesSearch(quotation, query.q));
    const filename = quotationsCsvFilename(query.view);
    const csv = buildQuotationsCsv(quotations);
    await writeAuditEvent(tx, { action: "QUOTATIONS_CSV_GENERATED", actor: auditActorFromProfile(profile),
      target: exportTarget(profile, filename, "Quotations CSV"), outcome: "SUCCESS", source: "APP",
      details: { dataset: "QUOTATIONS", filters: query, filename, rowCount: quotations.length, request: securityRequestContext(request) } });
    return { csv, filename, rowCount: quotations.length };
  });
}

export function exportInventoryCsv(db: Database, actorId: string, query: InventoryExportQuery, request?: Request) {
  return auditedExport(db, actorId, false, request, async (tx, profile) => {
    const materials = (await tx.material.findMany({ where: { availability: query.availability }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }))
      .filter((material) => matchesInventoryExport(material, query));
    const filename = materialsCsvFilename(query.availability === "UNAVAILABLE" ? "archived" : "active");
    const csv = buildMaterialsCsv(materials, query.availability === "UNAVAILABLE" ? "Archived" : "Active");
    await writeAuditEvent(tx, { action: "INVENTORY_CSV_GENERATED", actor: auditActorFromProfile(profile), target: exportTarget(profile, filename, "Inventory CSV"),
      outcome: "SUCCESS", source: "APP", details: { dataset: "INVENTORY", filters: query, filename, rowCount: materials.length, request: securityRequestContext(request) } });
    return { csv, filename, rowCount: materials.length };
  });
}

export function exportSalesCsv(db: Database, actorId: string, query: SalesHistoryQuery, request?: Request) {
  return auditedExport(db, actorId, true, request, async (tx, profile) => {
    const sales = await tx.sale.findMany({ where: buildSaleHistoryWhere(query), orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: saleListInclude });
    const now = new Date();
    const csv = buildSalesTransactionsCsv(sales.map((sale) => serializeSaleListItem(sale, now)));
    const filename = salesTransactionsCsvFilename(query.from, query.to);
    const { from, to, q, paymentMethod, fulfillment, source, status } = query;
    await writeAuditEvent(tx, { action: "SALES_CSV_GENERATED", actor: auditActorFromProfile(profile), target: exportTarget(profile, filename, "Sales transactions CSV"),
      outcome: "SUCCESS", source: "APP", details: { dataset: "SALES", filters: { from, to, q, paymentMethod, fulfillment, source, status }, filename,
        rowCount: sales.length, request: securityRequestContext(request) } });
    return { csv, filename, rowCount: sales.length };
  });
}

export function exportAnalyticsCsv(db: Database, actorId: string, range: { from: string; to: string }, request?: Request) {
  return auditedExport(db, actorId, true, request, async (tx, profile) => {
    const [snapshot] = await tx.$queryRaw<Array<{ asOf: Date }>>`SELECT transaction_timestamp() AS "asOf"`;
    const data = await loadAnalyticsExportData(tx, range, snapshot.asOf);
    const generated = buildAnalyticsCsv(data);
    const filename = analyticsCsvFilename(range.from, range.to);
    // Reuse the existing sales-export audit contract; no schema rollout is needed.
    await writeAuditEvent(tx, {
      action: "SALES_CSV_GENERATED", actor: auditActorFromProfile(profile),
      target: exportTarget(profile, filename, "Sales performance CSV"), outcome: "SUCCESS", source: "APP",
      details: { dataset: "SALES", filename, rowCount: generated.rowCount,
        filters: { ...range, q: null, paymentMethod: null, fulfillment: null, source: null, status: "COMPLETED" },
        request: securityRequestContext(request) },
    });
    return { ...generated, filename };
  });
}

export function exportAuditCsv(db: Database, actorId: string, query: AuditLogQuery, request?: Request) {
  return auditedExport(db, actorId, true, request, async (tx, profile) => {
    const events = await selectAuditExport(tx, { id: profile.userId, role: profile.role }, query);
    const csv = buildAuditCsv(events);
    const filename = auditCsvFilename(query);
    const { category, group, from, to, actor, affectedAccount, action, outcome, q } = query;
    await writeAuditEvent(tx, { action: "AUDIT_CSV_GENERATED", actor: auditActorFromProfile(profile), subject: auditSubjectFromProfile(profile),
      target: exportTarget(profile, filename, "Audit history CSV"), outcome: "SUCCESS", source: "APP", details: { dataset: "AUDIT",
        filters: { category, group, from, to, actor, affectedAccount, action, outcome, q }, filename, rowCount: events.length, request: securityRequestContext(request) } });
    return { csv, filename, rowCount: events.length };
  });
}
