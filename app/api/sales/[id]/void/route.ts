import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { saleMutationErrorResponse } from "@/lib/sales/mutation";
import { processSaleVoid } from "@/lib/sales/process-void";
import {
  parseVoidSaleRequest,
  saleVoidErrorResponse,
} from "@/lib/sales/void-sale";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const auth = await requireSecurityActor("ADMIN", "VOID_SALE", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Malformed JSON request body.", code: "INVALID_VOID" },
        { status: 400 },
      );
    }

    const { reason } = parseVoidSaleRequest(body);
    const sale = await processSaleVoid(id, { userId: auth.id, request }, reason);
    return NextResponse.json(sale);
  } catch (error) {
    const voidError = saleMutationErrorResponse(error) ?? saleVoidErrorResponse(error);
    if (voidError) {
      return NextResponse.json(voidError.body, { status: voidError.status });
    }
    console.error("[sales] Void transaction unavailable.");
    return NextResponse.json(
      { error: "Failed to void the sale." },
      { status: 500 },
    );
  }
}
