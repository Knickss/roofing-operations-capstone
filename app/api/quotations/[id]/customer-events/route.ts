import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { requireRequestObject, RequestValidationError } from "@/lib/estimator/request";
import { readJsonRequest, validationErrorResponse } from "@/lib/estimator/server-request";
import { parseCustomerEvent } from "@/lib/quotations/customer-decision";
import { recordCustomerEvent } from "@/lib/quotations/customer-events";
import { parseExpectedUpdatedAt, quotationMutation } from "@/lib/quotations/mutation";
import { isQuotationTransitionError } from "@/lib/quotations/transitions";
import { SaleCheckoutError } from "@/lib/sales/checkout";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;
  try {
    const { id } = await params;
    const body = requireRequestObject(await readJsonRequest(request));
    const input = parseCustomerEvent(body);
    const expected = parseExpectedUpdatedAt(body);
    if (!expected) throw new RequestValidationError("Reload and review the quotation before recording the customer's decision.");
    return await quotationMutation(auth, request, (tx, actor) => recordCustomerEvent(tx, actor, id, input, expected));
  } catch (error) {
    const invalid = validationErrorResponse(error);
    if (invalid) return invalid;
    if (isQuotationTransitionError(error) || error instanceof SaleCheckoutError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[audit] Customer decision could not be recorded.");
    return NextResponse.json({ error: "Unable to record the customer decision." }, { status: 500 });
  }
}
