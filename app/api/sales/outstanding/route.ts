import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { canViewFinancialReports } from "@/lib/auth/policy";
import {
  outstandingSaleInclude,
  outstandingSaleWhere,
  parseOutstandingSalesQuery,
  serializeOutstandingSale,
  summarizePaymentSales,
  OutstandingSalesQueryError,
} from "@/lib/sales/outstanding";
import { isSaleStatus } from "@/lib/sales/types";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const query = parseOutstandingSalesQuery(new URL(request.url).searchParams);
    const [sales, summarySales] = await Promise.all([
      prisma.sale.findMany({
        where: outstandingSaleWhere(query),
        include: outstandingSaleInclude,
        orderBy: [{ paymentDueAt: "asc" }, { createdAt: "asc" }],
      }),
      query.q
        ? prisma.sale.findMany({
            where: outstandingSaleWhere({ q: null }),
            select: { totalAmount: true, amountPaid: true },
          })
        : Promise.resolve(null),
    ]);

    const now = new Date();
    const items = sales.flatMap((sale) => {
      if (!isSaleStatus(sale.status)) return [];
      const serialized = serializeOutstandingSale(
        {
          ...sale,
          status: sale.status,
        },
        now,
      );
      return serialized ? [serialized] : [];
    });

    const paymentStatusSales = summarizePaymentSales(
      summarySales ?? sales,
    );
    return NextResponse.json({
      items,
      paymentStatusSales: canViewFinancialReports(auth.role)
        ? paymentStatusSales
        : { outstanding: paymentStatusSales.outstanding },
    });
  } catch (error) {
    if (error instanceof OutstandingSalesQueryError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    console.error("Failed to fetch outstanding invoices:", error);
    return NextResponse.json(
      { error: "Failed to retrieve outstanding invoices." },
      { status: 500 },
    );
  }
}
