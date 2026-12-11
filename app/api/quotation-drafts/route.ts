import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { parseCompleteQuotationDraftWrite } from "@/lib/quotations/validate-draft";
import { quotationDraftListInclude, quotationDraftListSelect } from "@/lib/quotations/query";
import { toPrismaJson } from "@/lib/estimator/server-catalog";
import {
  readEstimatorJsonRequest,
  validationErrorResponse,
} from "@/lib/estimator/server-request";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { quotationMutation } from "@/lib/quotations/mutation";
import { draftSnapshot, quotationAuditContext } from "@/lib/quotations/audit";
import { writeAuditEvent } from "@/lib/audit/write";

export async function GET(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    if (new URL(request.url).searchParams.get("summary") === "1") {
      const drafts = await prisma.quotationDraft.findMany({
        select: quotationDraftListSelect,
        orderBy: { updatedAt: "desc" },
      });
      return NextResponse.json(drafts, { headers: { "Cache-Control": "private, no-store" } });
    }
    const drafts = await prisma.quotationDraft.findMany({
      include: quotationDraftListInclude,
      orderBy: { updatedAt: "desc" },
    });
    return NextResponse.json(drafts);
  } catch (error) {
    console.error("Failed to list quotation drafts:", error);
    return NextResponse.json(
      { error: "Failed to fetch drafts." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const body = await readEstimatorJsonRequest(request);
    return await quotationMutation(auth, request, async (tx, actor) => {
      const payload = await parseCompleteQuotationDraftWrite(body, tx);
      const draft = await tx.quotationDraft.create({
        data: { clientName: payload.clientName, payload: toPrismaJson(payload), createdByUserId: auth.id, updatedByUserId: auth.id },
        include: quotationDraftListInclude,
      });
      const after = draftSnapshot(draft);
      await writeAuditEvent(tx, { ...quotationAuditContext(actor, after, true), action: "QUOTATION_DRAFT_CREATED", details: { after } });
      return NextResponse.json(draft, { status: 201 });
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    console.error("[audit] Quotation draft creation could not be completed.");
    return NextResponse.json(
      { error: "Failed to save draft." },
      { status: 500 },
    );
  }
}
