import "server-only";
import { Prisma, type AccountChangeLog, type PrismaClient } from "@/lib/generated/prisma/client";
import { AUDIT_NOT_RECORDED, readAuditEvent, type AuditReadEvent } from "@/lib/audit/read";
import { auditVisibilitySql } from "@/lib/audit/visibility";
import { isConvertedQuotationStatus, isRejectedQuotationStatus } from "@/lib/quotation-types";
import { recentActivityActions, RecentActivityAccessError } from "./policy";
import { RECENT_ACTIVITY_LIMIT, type RecentActivityCategory, type RecentActivityItem, type RecentActivityResponse } from "./types";

type Database = Pick<PrismaClient, "$transaction">;

async function recordLinks(tx: Prisma.TransactionClient, events: AuditReadEvent[]) {
  const ids = (type: string) => [...new Set(events.flatMap((event) =>
    event.target.type === type && event.target.id ? [event.target.id] : []))];
  const saleIds = ids("SALE"), draftIds = ids("QUOTATION_DRAFT"), quotationIds = ids("QUOTATION"), materialIds = ids("MATERIAL");
  const accountIds = ids("ACCOUNT").filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  const [sales, drafts, quotations, materials, accounts] = await Promise.all([
    saleIds.length ? tx.sale.findMany({ where: { id: { in: saleIds } }, select: { id: true } }) : [],
    draftIds.length ? tx.quotationDraft.findMany({ where: { id: { in: draftIds } }, select: { id: true } }) : [],
    quotationIds.length ? tx.quotation.findMany({ where: { id: { in: quotationIds } },
      select: { id: true, status: true, archivedAt: true, sale: { select: { id: true } } } }) : [],
    materialIds.length ? tx.material.findMany({ where: { id: { in: materialIds } },
      select: { id: true, name: true, sku: true, availability: true } }) : [],
    accountIds.length ? tx.userProfile.findMany({ where: { userId: { in: accountIds } }, select: { userId: true } }) : [],
  ]);
  const links = new Map<string, string>();
  for (const sale of sales) links.set(`SALE:${sale.id}`, `/pos/history?saleId=${encodeURIComponent(sale.id)}`);
  for (const draft of drafts) links.set(`QUOTATION_DRAFT:${draft.id}`, `/estimator?draftId=${encodeURIComponent(draft.id)}`);
  for (const quotation of quotations) {
    const view = quotation.archivedAt ? "archived"
      : quotation.sale || isConvertedQuotationStatus(quotation.status) ? "sold"
      : isRejectedQuotationStatus(quotation.status) ? "rejected" : "active";
    links.set(`QUOTATION:${quotation.id}`, `/quotations?${new URLSearchParams({ view, quotationId: quotation.id })}`);
  }
  for (const material of materials) {
    links.set(`MATERIAL:${material.id}`, `/materials?${new URLSearchParams({
      q: material.sku || material.name, availability: material.availability,
    })}`);
  }
  for (const account of accounts) links.set(`ACCOUNT:${account.userId}`, `/admin/users?q=${encodeURIComponent(account.userId)}`);
  return links;
}

export async function listRecentActivity(db: Database, viewerId: string, category: RecentActivityCategory): Promise<RecentActivityResponse> {
  return db.$transaction(async (tx) => {
    // Recheck current server-controlled access inside the same snapshot used to
    // read events. Staff records are shared, matching the existing record APIs.
    const profile = await tx.userProfile.findUnique({ where: { userId: viewerId }, select: { role: true, isActive: true } });
    if (!profile?.isActive) throw new RecentActivityAccessError();
    const actions = recentActivityActions(profile.role, category);
    const visibility = category === "SECURITY" ? auditVisibilitySql({ id: viewerId, role: profile.role }) : Prisma.sql`TRUE`;
    const rows = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`
      SELECT a.* FROM public."AccountChangeLog" a
      WHERE a."eventVersion" = 1 AND a.category::text = ${category}
        AND a.outcome = 'SUCCESS' AND a.action IN (${Prisma.join(actions)}) AND ${visibility}
      ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${RECENT_ACTIVITY_LIMIT}
    `);
    const events = rows.map(readAuditEvent);
    const links = await recordLinks(tx, events);
    return { category, items: events.map((event): RecentActivityItem => ({
      id: event.id, title: event.actionLabel,
      kind: event.target.type === "SALE" ? "sale" : event.target.type === "QUOTATION_DRAFT" ? "draft"
        : event.target.type === "QUOTATION" ? "quotation" : event.category === "SECURITY" ? "account" : "inventory",
      reference: event.category === "BUSINESS" ? event.target.reference : null,
      targetName: event.target.name === AUDIT_NOT_RECORDED ? null : event.target.name,
      actorName: event.actor.type === "SYSTEM" ? "System" : event.actor.name,
      createdAt: event.createdAt,
      href: links.get(`${event.target.type}:${event.target.id}`) ??
        (event.category === "SECURITY" ? "/admin/audit-logs" : event.target.type === "CATALOG" ? "/materials" : null),
    })) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
