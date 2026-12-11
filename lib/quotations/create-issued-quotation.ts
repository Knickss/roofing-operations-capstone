import "server-only";
import { saleMinimum, saleMaximum } from "@/lib/catalog/sale-minimum";

import type { Prisma } from "@/lib/generated/prisma/client";
import { calculateEstimate } from "@/lib/estimator";
import {
  collectEstimatorMaterialIds,
  assertEstimatorRequestBounds,
  type QuotationCreateInput,
} from "@/lib/estimator/request";
import { assertEstimatorWorkload } from "@/lib/estimator/workload";
import {
  adaptEstimatorMaterial,
  loadLockedReferencedMaterials,
  toPrismaJson,
} from "@/lib/estimator/server-catalog";
import { quotationDetailInclude } from "./query";
import { captureBusinessDocument } from "@/lib/business-settings/server";
import { readBusinessRules } from "@/lib/business-settings/server";
import { capturePaymentTerms, quotationValidUntil } from "@/lib/business-settings/rules";

type QuotationDatabase = Pick<
  Prisma.TransactionClient,
  "material" | "quotation" | "businessSettings" | "$queryRaw"
>;

export async function createIssuedQuotation(
  input: QuotationCreateInput,
  database: QuotationDatabase,
) {
  assertEstimatorRequestBounds(input.estimator);
  const materialRows = await loadLockedReferencedMaterials(
    collectEstimatorMaterialIds(input.estimator),
    database,
  );
  const materials = materialRows.map(adaptEstimatorMaterial);
  assertEstimatorWorkload(input.estimator, materials);
  const calculation = calculateEstimate({
    ...input.estimator,
    materials,
  });
  const firstRoofTakeoff = input.estimator.roofTakeoffs?.[0];
  const rules = await readBusinessRules(database);
  const issuedAt = new Date();
  const gutterRun =
    input.estimator.fixedRuns?.reduce(
      (total, run) => total + (run.lengthMm * run.quantity) / 1000,
      0,
    ) ?? 0;

  return database.quotation.create({
    data: {
      clientName: input.clientName,
      clientPhone: input.clientPhone,
      status: input.status,
      createdAt: issuedAt,
      validUntil: quotationValidUntil(issuedAt, rules.quotationValidityDays),
      paymentTermsSnapshot: capturePaymentTerms(rules),
      roofLength: firstRoofTakeoff?.lengthM ?? 0,
      roofWidth: firstRoofTakeoff?.widthM ?? 0,
      pitchDegrees: firstRoofTakeoff?.pitchDegrees ?? 15,
      gutterRun,
      roofLengthMode: firstRoofTakeoff?.lengthMode,
      calculationSnapshot: toPrismaJson(calculation.snapshot),
      documentSnapshot: toPrismaJson(await captureBusinessDocument(database)),
      totalAmount: calculation.totals.totalAmount,
      items: {
        create: calculation.commercialLines.map((line) => ({
          fulfillmentModeSnapshot: materialRows.find((material) => material.id === line.materialId)?.fulfillmentMode,
          minimumSaleQuantitySnapshot: saleMinimum(materials.find((m) => m.id === line.materialId)!),
          maximumSaleQuantitySnapshot: saleMaximum(materials.find((m) => m.id === line.materialId)!),
          materialId: line.materialId,
          quantity: line.quantity,
          subtotal: line.subtotal,
          unitPriceSnapshot: line.unitPrice,
          unitTypeSnapshot: line.unitType,
          selectedColor: line.selectedColor,
          ...(line.roofSheetSnapshot ? { roofSheetSnapshot: toPrismaJson(line.roofSheetSnapshot) } : {}),
          ...(line.panelRequirementSnapshot ? { panelRequirementSnapshot: toPrismaJson(line.panelRequirementSnapshot) } : {}),
          ...(line.commercialSourceSnapshot ? { commercialSourceSnapshot: toPrismaJson(line.commercialSourceSnapshot) } : {}),
        })),
      },
    },
    include: quotationDetailInclude,
  });
}
