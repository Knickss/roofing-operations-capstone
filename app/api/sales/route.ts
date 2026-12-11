import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { saleMutationErrorResponse } from "@/lib/sales/mutation";
import { canViewFinancialReports } from "@/lib/auth/policy";
import {
  processSaleCheckout,
  saleCheckoutErrorResponse,
} from "@/lib/sales/process-checkout";
import {
  buildSaleHistoryWhere,
  buildRoleSalesHistorySummary,
  buildSalesHistorySummary,
  parseSalesHistoryQuery,
  salesHistorySkip,
  SalesHistoryQueryError,
} from "@/lib/sales/history-query";
import { saleListInclude, serializeSaleListItem, serializeSaleDetail } from "@/lib/sales/serialize";
import {
  outstandingSaleWhere,
  summarizePaymentSales,
} from "@/lib/sales/outstanding";
import type { SalesHistoryResponse } from "@/lib/sales/types";

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const auth = await requireSecurityActor(undefined, "CHECKOUT", request);
  if (isAuthError(auth)) return auth;

  try {
    const body = await request.json();
    const result = await processSaleCheckout(body, { userId: auth.id, request });
    return NextResponse.json(serializeSaleDetail(result), { status: 201 });
  } catch (error: unknown) {
    const checkoutError = saleMutationErrorResponse(error) ?? saleCheckoutErrorResponse(error);
    if (checkoutError) {
      return NextResponse.json(checkoutError.body, {
        status: checkoutError.status,
      });
    }

    const isJsonError = error instanceof SyntaxError;
    if (!isJsonError) console.error("[sales] Checkout transaction unavailable.");
    return NextResponse.json(
      { error: isJsonError ? "Malformed JSON request body." : "Failed to complete the sale." },
      { status: isJsonError ? 400 : 500 },
    );
  }
}

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const query = parseSalesHistoryQuery(new URL(request.url).searchParams);
    const where = buildSaleHistoryWhere(query);
    const canViewFinancials = canViewFinancialReports(auth.role);

    const [items, totalCount, completedStats, voidedCount, outstandingSales] = await Promise.all([
      prisma.sale.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: salesHistorySkip(query),
        take: query.pageSize,
        include: saleListInclude,
      }),
      prisma.sale.count({ where }),
      canViewFinancials
        ? prisma.sale.aggregate({
            where: { AND: [where, { status: "COMPLETED" }] },
            _sum: { totalAmount: true, amountPaid: true },
            _count: true,
          })
        : Promise.resolve(null),
      prisma.sale.count({
        where: { AND: [where, { status: "VOIDED" }] },
      }),
      prisma.sale.findMany({
        where: outstandingSaleWhere({ q: null }),
        select: { totalAmount: true, amountPaid: true },
      }),
    ]);

    const now = new Date();
    const totalPages = Math.max(1, Math.ceil(totalCount / query.pageSize));
    const payload: SalesHistoryResponse = {
      items: items.map((sale) => serializeSaleListItem(sale, now)),
      page: query.page,
      pageSize: query.pageSize,
      totalCount,
      totalPages: totalCount === 0 ? 1 : totalPages,
      summary: buildRoleSalesHistorySummary(
        buildSalesHistorySummary({
          transactionCount: totalCount,
          completedCount: completedStats?._count ?? 0,
          voidedCount,
          completedInvoiceTotal: Number(completedStats?._sum.totalAmount ?? 0),
          completedAmountPaid: Number(completedStats?._sum.amountPaid ?? 0),
        }),
        canViewFinancials,
        summarizePaymentSales(outstandingSales).outstanding,
      ),
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Account-Id": auth.id,
        "X-Account-Role": auth.role,
      },
    });
  } catch (error) {
    if (error instanceof SalesHistoryQueryError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("Failed to fetch sales history:", error);
    return NextResponse.json(
      { error: "Failed to retrieve historical sales data." },
      { status: 500 },
    );
  }
}
