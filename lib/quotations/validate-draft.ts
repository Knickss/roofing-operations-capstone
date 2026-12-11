import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import {
  adaptEstimatorMaterial,
  loadLockedReferencedMaterials,
} from "@/lib/estimator/server-catalog";
import type { EstimatorDraft } from "@/app/(app)/estimator/estimator-draft";
import {
  collectDraftMaterialIds,
  estimatorDraftToCreateInput,
  parseQuotationDraftWrite,
} from "./draft-payload";
import { validateQuotationClientName } from "./audit";
import { RequestValidationError, parseQuotationClientPhone } from "@/lib/estimator/request";
import { calculateEstimate } from "@/lib/estimator";

type MaterialDatabase = Pick<Prisma.TransactionClient, "material" | "$queryRaw">;

// Draft routes pass their authorized transaction, holding catalog rows stable
// through validation, draft persistence and its audit event.
export async function parseCompleteQuotationDraftWrite(
  value: unknown,
  database: MaterialDatabase,
  allowManualOnlyRevision = false,
): Promise<EstimatorDraft> {
  const parsed = parseQuotationDraftWrite(value);
  const payload = { ...parsed, clientName: parsed.clientName.trim(), clientPhone: parseQuotationClientPhone(parsed.clientPhone) };
  if (!validateQuotationClientName(payload.clientName)) throw new RequestValidationError("Client name must contain at most 200 characters without control characters.");
  const materialRows = await loadLockedReferencedMaterials(
    collectDraftMaterialIds(payload),
    database,
  );
  const materials = materialRows.map(adaptEstimatorMaterial);
  const input = estimatorDraftToCreateInput(payload, materials, allowManualOnlyRevision);
  calculateEstimate({ ...input.estimator, materials });
  return payload;
}
