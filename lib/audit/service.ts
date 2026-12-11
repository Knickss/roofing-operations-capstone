import "server-only";
import { Prisma, type AccountChangeLog, type PrismaClient } from "@/lib/generated/prisma/client";
import { manilaDayEnd, manilaDayStart } from "@/lib/analytics-dates";
import { isConvertedQuotationStatus, isRejectedQuotationStatus } from "@/lib/quotation-types";
import { AUDIT_ACTIONS, AUDIT_OUTCOMES, LEGACY_AUDIT_ACTIONS, isAuditAction } from "./registry";
import { AUDIT_NOT_RECORDED, readAuditEvent } from "./read";
import { AuditAccessError, auditVisibilitySql, type AuditViewer } from "./visibility";
import type { AuditLogDetailResponse, AuditLogListResponse, AuditLogQuery, AuditOutcomeFilter } from "./types";
import { compareAuditIdentities } from "./identity-labels";

type Database = Pick<PrismaClient, "$transaction">;

async function loadViewer(tx: Prisma.TransactionClient, id: string): Promise<AuditViewer> {
  const profile = await tx.userProfile.findUnique({ where: { userId: id }, select: { userId: true, role: true, isActive: true } });
  if (!profile?.isActive || (profile.role !== "OWNER" && profile.role !== "ADMIN")) throw new AuditAccessError();
  return { id: profile.userId, role: profile.role };
}

const legacyActions = Object.keys(LEGACY_AUDIT_ACTIONS);
// Mirrors the legacy adapter: only a bounded, nonblank recorded display name
// can participate in search. Raw JSON, credential fields and live names cannot.
function legacyName(snapshot: "before" | "after") {
  const json = snapshot === "before" ? Prisma.sql`a.before` : Prisma.sql`a.after`;
  return Prisma.sql`CASE WHEN jsonb_typeof(${json}->'displayName') = 'string'
    AND length(${json}->>'displayName') BETWEEN 1 AND 100
    AND btrim(${json}->>'displayName') <> '' AND (${json}->>'displayName') !~ '[[:cntrl:]]'
    THEN ${json}->>'displayName' ELSE NULL END`;
}

function scopedHistory(viewer: AuditViewer, query: AuditLogQuery): Prisma.Sql {
  const filters: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.group) filters.push(Prisma.sql`v._group = ${query.group}`);
  if (query.actor) filters.push(Prisma.sql`v."actorId" = ${query.actor}`);
  if (query.affectedAccount) filters.push(Prisma.sql`v._affected_account = ${query.affectedAccount}`);
  if (query.action) filters.push(Prisma.sql`v.action = ${query.action}`);
  if (query.outcome) filters.push(query.outcome === "NOT_RECORDED" ? Prisma.sql`v._outcome IS NULL` : Prisma.sql`v._outcome = ${query.outcome}`);
  if (query.q) {
    // Escape LIKE metacharacters so searching '%' or '_' means those characters.
    const search = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
    filters.push(Prisma.sql`(v._name ILIKE ${search} OR v._reference ILIKE ${search} OR v._target_id ILIKE ${search})`);
  }
  return Prisma.sql`WITH visible AS MATERIALIZED (
    SELECT a.*,
      CASE WHEN a."eventVersion" = 0 THEN CASE WHEN a.action IN (${Prisma.join(legacyActions)}) THEN 'SECURITY' ELSE NULL END ELSE a.category::text END AS _category,
      CASE WHEN a."eventVersion" = 0 THEN CASE WHEN a.action IN (${Prisma.join(legacyActions)}) THEN 'ACCOUNTS_PERMISSIONS' ELSE NULL END ELSE a."group"::text END AS _group,
      CASE WHEN a."eventVersion" = 0 THEN NULL ELSE a.outcome::text END AS _outcome,
      CASE WHEN a."eventVersion" = 0 AND a.action IN ('ACCOUNT_CREATED', 'ROLE_CHANGED')
        THEN coalesce(${legacyName("after")}, ${legacyName("before")})
        WHEN a."eventVersion" = 0 THEN NULL ELSE a."targetName" END AS _name,
      CASE WHEN a."eventVersion" = 0 THEN a."targetUserId"::text ELSE a."targetReference" END AS _reference,
      CASE WHEN a."eventVersion" = 0 THEN a."targetUserId"::text ELSE a."targetId" END AS _target_id,
      CASE WHEN a."eventVersion" = 0 THEN a."targetUserId"::text
        WHEN a."targetType" IN ('ACCOUNT', 'AUTHENTICATION') THEN
          lower(coalesce(a."subjectId"::text, a."targetUserId"::text,
            CASE WHEN a."targetId" ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN a."targetId" ELSE NULL END))
        ELSE NULL END AS _affected_account
    FROM public."AccountChangeLog" a WHERE ${auditVisibilitySql(viewer)}
      AND a."createdAt" >= ${manilaDayStart(query.from)} AND a."createdAt" <= ${manilaDayEnd(query.to)}
  ), option_scope AS (SELECT * FROM visible v WHERE ${query.category === "ALL" ? Prisma.sql`TRUE` : Prisma.sql`v._category = ${query.category}`}),
  filtered AS (SELECT * FROM option_scope v WHERE ${Prisma.join(filters, " AND ")})`;
}

// Select before adding the export event, within the caller's authorized snapshot.
export async function selectAuditExport(tx: Prisma.TransactionClient, viewer: AuditViewer, query: AuditLogQuery) {
  const rows = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`${scopedHistory(viewer, query)}
    SELECT * FROM filtered ORDER BY "createdAt" DESC, id DESC`);
  return rows.map(readAuditEvent);
}

function actionLabel(action: string) {
  if (isAuditAction(action)) return AUDIT_ACTIONS[action].label;
  if (Object.hasOwn(LEGACY_AUDIT_ACTIONS, action)) return LEGACY_AUDIT_ACTIONS[action as keyof typeof LEGACY_AUDIT_ACTIONS].label;
  return "Legacy account activity";
}

export async function listAuditLogs(db: Database, viewerId: string, query: AuditLogQuery): Promise<AuditLogListResponse> {
  return db.$transaction(async (tx) => {
    const viewer = await loadViewer(tx, viewerId);
    const scope = scopedHistory(viewer, query);
    const rows = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`${scope}
      SELECT * FROM filtered ORDER BY "createdAt" DESC, id DESC LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`);
    const [stats] = await tx.$queryRaw<{
      count: bigint; actions: string[] | null; outcomes: (string | null)[] | null;
      categories: AuditLogListResponse["filterOptions"]["categories"] | null;
      groups: AuditLogListResponse["filterOptions"]["groups"] | null;
    }[]>(Prisma.sql`${scope} SELECT (SELECT count(*) FROM filtered) AS count, array_agg(DISTINCT action) AS actions,
      array_agg(DISTINCT _outcome) AS outcomes,
      array_agg(DISTINCT _category) FILTER (WHERE _category IS NOT NULL) AS categories,
      array_agg(DISTINCT _group) FILTER (WHERE _group IS NOT NULL) AS groups FROM option_scope`);
    const actors = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`${scope}
      SELECT DISTINCT ON ("actorId") * FROM option_scope ORDER BY "actorId", "createdAt" DESC, id DESC`);
    const accounts = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`${scope}
      SELECT DISTINCT ON (_affected_account) * FROM option_scope WHERE _affected_account IS NOT NULL
      ORDER BY _affected_account, "createdAt" DESC, id DESC`);
    const totalCount = Number(stats.count);
    return {
      items: rows.map((row) => {
        const event = readAuditEvent(row);
        return {
          id: event.id, createdAt: event.createdAt, eventVersion: event.eventVersion,
          isLegacy: event.isLegacy, legacyOwnershipDirection: event.legacyOwnershipDirection,
          action: event.action, actionLabel: event.actionLabel, category: event.category,
          group: event.group, outcome: event.outcome, outcomeLabel: event.outcomeLabel,
          actor: event.actor, subject: event.subject, affectedAccount: event.affectedAccount, target: event.target,
        };
      }),
      page: query.page, pageSize: query.pageSize, totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)), filters: query,
      filterOptions: {
        actors: actors.map((row) => readAuditEvent(row).actor).sort(compareAuditIdentities),
        affectedAccounts: accounts.flatMap((row) => readAuditEvent(row).affectedAccount ?? []).sort(compareAuditIdentities),
        actions: (stats.actions ?? []).sort().map((value) => ({ value, label: actionLabel(value) })),
        outcomes: (stats.outcomes ?? []).map((value) => ({ value: (value ?? "NOT_RECORDED") as AuditOutcomeFilter,
          label: value ? AUDIT_OUTCOMES[value as keyof typeof AUDIT_OUTCOMES] : AUDIT_NOT_RECORDED })),
        categories: stats.categories ?? [], groups: stats.groups ?? [],
      },
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getAuditLog(db: Database, viewerId: string, id: string): Promise<AuditLogDetailResponse | null> {
  return db.$transaction(async (tx) => {
    const viewer = await loadViewer(tx, viewerId);
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return null;
    const [row] = await tx.$queryRaw<AccountChangeLog[]>(Prisma.sql`
      SELECT a.* FROM public."AccountChangeLog" a WHERE ${auditVisibilitySql(viewer)} AND a.id = ${id} LIMIT 1`);
    if (!row) return null;
    const event = readAuditEvent(row);
    const links: NonNullable<AuditLogDetailResponse["links"]> = [];
    const targetId = event.target.id;
    // Resolve current existence only after event visibility. Live values are
    // used for navigation; the immutable event snapshots remain untouched.
    if (targetId && event.target.type === "SALE" && await tx.sale.findUnique({ where: { id: targetId }, select: { id: true } })) {
      links.push({ href: `/pos/history?saleId=${encodeURIComponent(targetId)}`, label: "Open invoice" });
    }
    if (targetId && event.target.type === "MATERIAL") {
      const material = await tx.material.findUnique({ where: { id: targetId }, select: { name: true, sku: true, availability: true } });
      if (material) links.push({ href: `/materials?${new URLSearchParams({ q: material.sku || material.name, availability: material.availability })}`, label: "Open product in inventory" });
    }
    if (targetId && event.target.type === "QUOTATION") {
      const quotation = await tx.quotation.findUnique({ where: { id: targetId }, select: { archivedAt: true, status: true, sale: { select: { id: true } } } });
      if (quotation) {
        const view = quotation.archivedAt ? "archived"
          : quotation.sale || isConvertedQuotationStatus(quotation.status) ? "sold"
          : isRejectedQuotationStatus(quotation.status) ? "rejected" : "active";
        links.push({ href: `/quotations?${new URLSearchParams({ q: event.target.reference ?? "", view })}`, label: "Open quotation" });
      }
    }
    if (targetId && event.target.type === "QUOTATION_DRAFT" && await tx.quotationDraft.findUnique({ where: { id: targetId }, select: { id: true } })) {
      links.push({ href: `/estimator?draftId=${encodeURIComponent(targetId)}`, label: "Open shared draft" });
    }
    if (targetId && event.target.type === "ACCOUNT" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) {
      const profile = await tx.userProfile.findUnique({ where: { userId: targetId }, select: { displayName: true } });
      if (profile) links.push({ href: `/admin/users?${new URLSearchParams({ q: targetId })}`, label: "Open account in Users" });
    }
    return { event, links };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
