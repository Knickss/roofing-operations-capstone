import { NextResponse } from "next/server";
import { isAuthError } from "@/lib/auth";
import { validationErrorResponse } from "@/lib/estimator/server-request";
import {
  issueQuotationDraft,
  isDraftIssueError,
} from "@/lib/quotations/issue-draft";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { parseExpectedUpdatedAt, quotationMutation, readOptionalQuotationBody } from "@/lib/quotations/mutation";
import { prisma } from "@/lib/prisma";
import { isQuotationTransitionError } from "@/lib/quotations/transitions";
import { serializeIssuedQuotation } from "@/lib/quotations/query";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const expected = parseExpectedUpdatedAt(await readOptionalQuotationBody(request));
    const observed = await prisma.quotationDraft.findUnique({ where: { id }, select: { updatedAt: true } });
    if (!observed) return NextResponse.json({ error: "This draft was already used to create a quotation or discarded.", code: "DRAFT_ALREADY_ISSUED" }, { status: 409 });
    return await quotationMutation(auth, request, async (tx, actor) => {
      const quotation = await issueQuotationDraft(id, tx, actor, expected ?? observed.updatedAt);
      return NextResponse.json(serializeIssuedQuotation(quotation), { status: 201 });
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    if (isDraftIssueError(error)) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status },
      );
    }
    if (isQuotationTransitionError(error)) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[audit] Quotation draft issuance could not be completed.");
    return NextResponse.json(
      { error: "Failed to create quotation." },
      { status: 500 },
    );
  }
}
