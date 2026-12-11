import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { calculateEstimate } from "@/lib/estimator";
import { assertEstimatorWorkload } from "@/lib/estimator/workload";
import {
  collectEstimatorMaterialIds,
  parseEstimatorRequest,
  parseQuotationClientPhone,
} from "@/lib/estimator/request";
import {
  adaptEstimatorMaterial,
  loadReferencedMaterials,
} from "@/lib/estimator/server-catalog";
import {
  readEstimatorJsonRequest,
  validationErrorResponse,
} from "@/lib/estimator/server-request";

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const body = await readEstimatorJsonRequest(request);
    const revisionDraftId = typeof (body as Record<string, unknown>)?.revisionDraftId === "string" ? String((body as Record<string, unknown>).revisionDraftId).slice(0, 128) : null;
    const revisionDraft = revisionDraftId ? await prisma.quotationDraft.findUnique({ where: { id: revisionDraftId }, select: { revisionOfId: true } }) : null;
    const input = parseEstimatorRequest(body, Boolean(revisionDraft?.revisionOfId));
    parseQuotationClientPhone((body as Record<string, unknown>).clientPhone);
    const materials = await loadReferencedMaterials(
      collectEstimatorMaterialIds(input),
    );
    const catalog = materials.map(adaptEstimatorMaterial);
    assertEstimatorWorkload(input, catalog);
    const result = calculateEstimate({
      ...input,
      materials: catalog,
    });
    return NextResponse.json(result);
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;

    console.error("Estimator calculation failed:", error);
    return NextResponse.json(
      { error: "Failed to calculate estimate." },
      { status: 500 },
    );
  }
}
