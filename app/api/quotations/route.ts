import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { parseQuotationCreate } from "@/lib/estimator/request";
import {
  readEstimatorJsonRequest,
  validationErrorResponse,
} from "@/lib/estimator/server-request";
import { createIssuedQuotation } from "@/lib/quotations/create-issued-quotation";
import {
  approvedQuotationQueueWhere,
  issuedQuotationViewWhere,
  nonArchivedQuotationWhere,
  quotationDetailInclude,
  quotationListSelect,
  serializeQuotationListItem,
  serializeIssuedQuotation,
} from "@/lib/quotations/query";
import { parseIssuedQuotationView } from "@/lib/quotation-types";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { quotationMutation } from "@/lib/quotations/mutation";
import { quotationAuditContext, quotationSnapshot, validateQuotationClientName } from "@/lib/quotations/audit";
import { writeAuditEvent } from "@/lib/audit/write";
import { RequestValidationError } from "@/lib/estimator/request";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const params = new URL(request.url).searchParams;
    const view = parseIssuedQuotationView(
      params.get("view"),
    );
    const where = params.get("ready") === "1"
      ? approvedQuotationQueueWhere()
      : view ? issuedQuotationViewWhere(view) : nonArchivedQuotationWhere();
    if (params.get("summary") === "1") {
      const quotes = await prisma.quotation.findMany({
        where,
        select: quotationListSelect,
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json(quotes.map((quote) => serializeQuotationListItem(quote)), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const quotes = await prisma.quotation.findMany({
      where,
      include: quotationDetailInclude,
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(quotes.map((quote) => serializeIssuedQuotation(quote)));
  } catch (error) {
    console.error("Failed to fetch quotations:", error);
    return NextResponse.json({ error: "Failed to fetch quotes" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const input = parseQuotationCreate(await readEstimatorJsonRequest(request));
    if (!validateQuotationClientName(input.clientName)) throw new RequestValidationError("Client name must contain at most 200 characters without control characters.");
    return await quotationMutation(auth, request, async (transaction, actor) => {
      const newQuote = await createIssuedQuotation(input, transaction);
      const after = quotationSnapshot(newQuote);
      await writeAuditEvent(transaction, { ...quotationAuditContext(actor, after), action: "QUOTATION_ISSUED", details: { after, sourceDraft: null } });
      return NextResponse.json(serializeIssuedQuotation(newQuote), { status: 201 });
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;

    console.error("[audit] Quotation creation could not be completed.");
    return NextResponse.json(
      { error: "Failed to create quote." },
      { status: 500 },
    );
  }
}
