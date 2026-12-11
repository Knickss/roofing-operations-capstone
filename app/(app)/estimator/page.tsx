import { prisma } from "@/lib/prisma";
import { requirePageUser } from "@/lib/auth";
import {
  MANUAL_ADD_ON_CATEGORIES,
  MANUAL_ADD_ON_UNIT_TYPES,
} from "@/lib/catalog/constants";
import type { EstimatorMaterial } from "@/lib/estimator/types";
import { parseEstimatorDraft } from "./estimator-draft";
import { EstimatorClient } from "./estimator-client";
import { recoverUntouchedRevision } from "@/lib/quotations/revision-input";
import { formatQuotationNumber } from "@/lib/quotations/document";

export default async function EstimatorPage({
  searchParams,
}: {
  searchParams: Promise<{ draftId?: string }>;
}) {
  await requirePageUser();
  const { draftId: rawDraftId } = await searchParams;
  const draftId = rawDraftId?.trim() || null;

  const [rows, draftRow] = await Promise.all([
    prisma.material.findMany({
      where: {
        availability: "AVAILABLE",
        OR: [
          {
            category: "ROOFING",
            unitType: "METER",
            effectiveCoverage: { gt: 0 },
          },
          {
            category: { in: ["SPANDREL", "STEEL_DECKING"] },
            unitType: "METER",
            effectiveCoverage: { gt: 0 },
          },
          {
            category: "ACCESSORIES",
            ffdEligible: true,
            unitType: "PIECE",
          },
          {
            category: { in: [...MANUAL_ADD_ON_CATEGORIES] },
            unitType: { in: [...MANUAL_ADD_ON_UNIT_TYPES] },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        sku: true,
        pricePerMeter: true,
        unitType: true,
        category: true,
        availability: true,
        effectiveCoverage: true,
        allowedColors: true,
        profile: true,
        widthMm: true,
        thicknessMm: true,
        materialType: true,
        finish: true,
        stockLengthMm: true,
        overlapMm: true,
        minimumReusableOffcutMm: true,
        mouldingUsableLengthMm: true,
        minimumSaleQuantity: true,
        maximumSaleQuantity: true,
        ffdEligible: true,
      },
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    draftId
      ? prisma.quotationDraft.findUnique({ where: { id: draftId } })
      : Promise.resolve(null),
  ]);

  const materials: EstimatorMaterial[] = rows.map(
    ({ pricePerMeter, ...material }) => ({
      ...material,
      unitPrice: pricePerMeter,
      availability: "AVAILABLE",
    }),
  );

  const savedDraft = draftRow ? parseEstimatorDraft(draftRow.payload) : null;
  const original = draftRow?.revisionOfId ? await prisma.quotation.findUnique({ where: { id: draftRow.revisionOfId }, include: { items: { include: { material: true } } } }) : null;
  const recovered = savedDraft && draftRow?.revisionNote && original ? recoverUntouchedRevision(original, savedDraft) : null;
  const serverDraft = recovered ?? savedDraft;

  return (
    <EstimatorClient
      key={draftId ?? "new-estimate"}
      materials={materials}
      serverDraft={serverDraft}
      revisionNote={recovered ? null : draftRow?.revisionNote ?? null}
      revisionOfId={draftRow?.revisionOfId ?? null}
      revisionRecovered={Boolean(recovered)}
      revisionOriginalReference={original ? formatQuotationNumber({ id: original.id, createdAt: original.createdAt.toISOString() }) : null}
      revisionOriginalUpdatedAt={original?.updatedAt.toISOString()}
      serverDraftId={serverDraft ? draftRow?.id ?? null : null}
      serverDraftUpdatedAt={serverDraft ? draftRow?.updatedAt.toISOString() ?? null : null}
      draftMissing={Boolean(draftId) && !serverDraft}
    />
  );
}
