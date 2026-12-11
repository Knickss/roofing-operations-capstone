import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isAdministratorRole, type Role } from "@/lib/auth/policy";
import { listAuthIdentities } from "@/lib/supabase/admin";
import { formatDateShort } from "@/lib/formatters";
import { isConvertedQuotationStatus, isRejectedQuotationStatus, normalizeIssuedQuotationStatus } from "@/lib/quotation-types";
import {
  SEARCH_GROUP_LIMIT, SEARCH_MIN_LENGTH, searchMatchScore,
  type SearchGroup, type SearchResponse, type SearchResult,
} from "@/lib/search";

function literalLike(query: string) {
  return query.replace(/[\\%_]/g, "\\$&");
}

type MaterialMatch = { id: string; name: string; sku: string | null; category: string };
type QuotationMatch = { id: string; clientName: string; reference: string; status: string; sold: boolean; createdAt: Date };
type DraftMatch = { id: string; clientName: string; updatedAt: Date };
type SaleMatch = { id: string; invoiceNumber: string; customerName: string; status: string; createdAt: Date };
type UserMatch = { userId: string; displayName: string | null; role: Role; isActive: boolean };

// These records are shared by authenticated staff, as on the existing catalog,
// quotation/draft and sales APIs. User identities remain administrator-only.
export async function searchRecords(query: string, role: Role): Promise<SearchResponse> {
  if (query.length < SEARCH_MIN_LENGTH) return { results: [], unavailableGroups: [] };
  const exact = query.toLowerCase();
  const contains = `%${literalLike(exact)}%`;
  const prefix = `${literalLike(exact)}%`;
  const tasks: { group: SearchGroup; run: () => Promise<SearchResult[]> }[] = [
    { group: "materials", run: async () => {
      const rows = await prisma.$queryRaw<MaterialMatch[]>(Prisma.sql`
        SELECT id, name, sku, category FROM public."Material"
        WHERE availability = 'AVAILABLE' AND (name ILIKE ${contains} OR sku ILIKE ${contains})
        ORDER BY CASE WHEN lower(name) = ${exact} OR lower(sku) = ${exact} THEN 0
          WHEN name ILIKE ${prefix} OR sku ILIKE ${prefix} THEN 1 ELSE 2 END,
          "updatedAt" DESC, id LIMIT ${SEARCH_GROUP_LIMIT}
      `);
      return rows.map((row) => ({ id: `material:${row.id}`, group: "materials", title: row.name,
        description: [row.sku, row.category.replaceAll("_", " ").toLowerCase()].filter(Boolean).join(" · "),
        href: `/materials?q=${encodeURIComponent(row.sku || row.name)}`,
        score: searchMatchScore(query, [row.name, row.sku]) }));
    } },
    { group: "quotations", run: async () => {
      // Match the visible reference, including its Manila date and ID suffix.
      // Prisma DateTime columns store UTC timestamps without a time zone.
      const rows = await prisma.$queryRaw<QuotationMatch[]>(Prisma.sql`
        SELECT * FROM (
          SELECT q.id, q."clientName", q.status, q."createdAt",
            'QT-' || to_char(q."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Manila', 'YYYYMMDD')
              || '-' || upper(right(regexp_replace(q.id, '[^a-zA-Z0-9]', '', 'g'), 4)) AS reference,
            EXISTS (SELECT 1 FROM public."Sale" s WHERE s."quotationId" = q.id) AS sold
          FROM public."Quotation" q WHERE q."archivedAt" IS NULL
        ) matches
        WHERE reference ILIKE ${contains} OR "clientName" ILIKE ${contains}
        ORDER BY CASE WHEN lower(reference) = ${exact} OR lower("clientName") = ${exact} THEN 0
          WHEN reference ILIKE ${prefix} OR "clientName" ILIKE ${prefix} THEN 1 ELSE 2 END,
          "createdAt" DESC, id LIMIT ${SEARCH_GROUP_LIMIT}
      `);
      return rows.map((row) => {
        const view = row.sold || isConvertedQuotationStatus(row.status) ? "sold"
          : isRejectedQuotationStatus(row.status) ? "rejected" : "active";
        return { id: `quotation:${row.id}`, group: "quotations", title: row.reference,
          description: `${row.clientName} · ${normalizeIssuedQuotationStatus(row.status)}`,
          href: `/quotations?view=${view}&quotationId=${encodeURIComponent(row.id)}`,
          score: searchMatchScore(query, [row.reference, row.clientName]) };
      });
    } },
    { group: "drafts", run: async () => {
      const rows = await prisma.$queryRaw<DraftMatch[]>(Prisma.sql`
        SELECT id, "clientName", "updatedAt" FROM public."QuotationDraft"
        WHERE "clientName" ILIKE ${contains}
        ORDER BY CASE WHEN lower("clientName") = ${exact} THEN 0
          WHEN "clientName" ILIKE ${prefix} THEN 1 ELSE 2 END,
          "updatedAt" DESC, id LIMIT ${SEARCH_GROUP_LIMIT}
      `);
      return rows.map((row) => ({ id: `draft:${row.id}`, group: "drafts", title: row.clientName || "Untitled draft",
        description: `Draft · Updated ${formatDateShort(row.updatedAt)}`,
        href: `/estimator?draftId=${encodeURIComponent(row.id)}`,
        score: searchMatchScore(query, [row.clientName]) }));
    } },
    { group: "sales", run: async () => {
      const rows = await prisma.$queryRaw<SaleMatch[]>(Prisma.sql`
        SELECT id, "invoiceNumber", "customerName", status, "createdAt" FROM public."Sale"
        WHERE "invoiceNumber" ILIKE ${contains} OR "customerName" ILIKE ${contains}
        ORDER BY CASE WHEN lower("invoiceNumber") = ${exact} OR lower("customerName") = ${exact} THEN 0
          WHEN "invoiceNumber" ILIKE ${prefix} OR "customerName" ILIKE ${prefix} THEN 1 ELSE 2 END,
          "createdAt" DESC, id LIMIT ${SEARCH_GROUP_LIMIT}
      `);
      return rows.map((row) => ({ id: `sale:${row.id}`, group: "sales", title: row.invoiceNumber,
        description: `${row.customerName} · ${formatDateShort(row.createdAt)}${row.status === "VOIDED" ? " · Voided" : ""}`,
        href: `/pos/history?saleId=${encodeURIComponent(row.id)}`,
        score: searchMatchScore(query, [row.invoiceNumber, row.customerName]) }));
    } },
  ];

  if (isAdministratorRole(role)) {
    tasks.push({ group: "users", run: async () => {
      // Reuse the identity provider used by Users; do not grant the application
      // database role new access to Supabase's auth schema for this search.
      const identities = await listAuthIdentities();
      const emails = new Map(identities.map((identity) => [identity.id, identity.email]));
      const matchingIds = identities.filter((identity) => searchMatchScore(query, [identity.email]) < 3).map((identity) => identity.id);
      const exactIds = identities.filter((identity) => searchMatchScore(query, [identity.email]) === 0).map((identity) => identity.id);
      const prefixIds = identities.filter((identity) => searchMatchScore(query, [identity.email]) <= 1).map((identity) => identity.id);
      const idMatch = (ids: string[]) => ids.length ? Prisma.sql`"userId"::text IN (${Prisma.join(ids)})` : Prisma.sql`FALSE`;
      const profiles = await prisma.$queryRaw<UserMatch[]>(Prisma.sql`
        SELECT "userId", "displayName", role, "isActive" FROM public."UserProfile"
        WHERE "displayName" ILIKE ${contains} OR ${idMatch(matchingIds)}
        ORDER BY CASE WHEN lower("displayName") = ${exact} OR ${idMatch(exactIds)} THEN 0
          WHEN "displayName" ILIKE ${prefix} OR ${idMatch(prefixIds)} THEN 1 ELSE 2 END,
          "updatedAt" DESC, "userId" LIMIT ${SEARCH_GROUP_LIMIT}
      `);
      return profiles.filter((profile) => emails.has(profile.userId)).map((profile): SearchResult => {
        const email = emails.get(profile.userId) ?? "";
        return { id: `user:${profile.userId}`, group: "users", title: profile.displayName || email || "Account",
          description: `${email} · ${profile.role === "OWNER" ? "Owner" : profile.role === "ADMIN" ? "Administrator" : "Employee"}${profile.isActive ? "" : " · Deactivated"}`,
          href: `/admin/users?q=${encodeURIComponent(email || profile.displayName || "")}`,
          score: searchMatchScore(query, [profile.displayName, email]) };
      }).sort((a, b) => a.score - b.score || a.title.localeCompare(b.title)).slice(0, SEARCH_GROUP_LIMIT);
    } });
  }

  const settled = await Promise.allSettled(tasks.map((task) => task.run()));
  const results: SearchResult[] = [];
  const unavailableGroups: SearchGroup[] = [];
  settled.forEach((result, index) => {
    if (result.status === "fulfilled") results.push(...result.value);
    else {
      unavailableGroups.push(tasks[index].group);
      console.error(`Search unavailable for ${tasks[index].group}.`);
    }
  });
  return { results, unavailableGroups };
}
