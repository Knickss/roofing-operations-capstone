import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { saleMutationErrorResponse } from "@/lib/sales/mutation";
import {
  parseSubsequentPaymentRequest,
  salePaymentErrorResponse,
} from "@/lib/sales/payments";
import { processSalePayment } from "@/lib/sales/process-payment";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const auth = await requireSecurityActor(undefined, "RECORD_PAYMENT", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Malformed JSON request body.", code: "INVALID_PAYMENT" },
        { status: 400 },
      );
    }

    const input = parseSubsequentPaymentRequest(body);
    const result = await processSalePayment(id, input, { userId: auth.id, request });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    const paymentError = saleMutationErrorResponse(error) ?? salePaymentErrorResponse(error);
    if (paymentError) {
      return NextResponse.json(paymentError.body, {
        status: paymentError.status,
      });
    }
    console.error("[sales] Payment transaction unavailable.");
    return NextResponse.json(
      { error: "Failed to record the payment." },
      { status: 500 },
    );
  }
}
