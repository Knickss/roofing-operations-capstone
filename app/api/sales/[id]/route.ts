import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { saleDetailInclude, serializeSaleDetail } from "@/lib/sales/serialize";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const sale = await prisma.sale.findUnique({
      where: { id },
      include: saleDetailInclude,
    });
    if (!sale) {
      return NextResponse.json(
        { error: "Sale not found.", code: "SALE_NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json(serializeSaleDetail(sale), {
      headers: {
        "Cache-Control": "private, no-store",
        "X-Account-Id": auth.id,
        "X-Account-Role": auth.role,
      },
    });
  } catch (error) {
    console.error("Failed to fetch sale detail:", error);
    return NextResponse.json(
      { error: "Failed to retrieve the sale record." },
      { status: 500 },
    );
  }
}
