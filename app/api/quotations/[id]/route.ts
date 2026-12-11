import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import {
  collectManualMaterialIds,
  parseManualQuotationItems,
  parseQuotationMetadata,
  RequestValidationError,
  repriceManualQuotation,
  requireRequestObject,
} from "@/lib/estimator/request";
import {
  isPrismaNotFoundError,
  loadLockedReferencedMaterials,
} from "@/lib/estimator/server-catalog";
import {
  readJsonRequest,
  validationErrorResponse,
} from "@/lib/estimator/server-request";
import {
  quotationDetailInclude,
  serializeIssuedQuotation,
} from "@/lib/quotations/query";
import {
  isQuotationTransitionError,
  QuotationTransitionError,
  assertQuotationMetadataUpdate,
} from "@/lib/quotations/transitions";
import { randomUUID } from "node:crypto";
import { requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { assertQuotationVersion, lockQuotation, nextQuotationVersion, parseExpectedUpdatedAt, quotationMutation } from "@/lib/quotations/mutation";
import { quotationAuditContext, quotationItemsDigest, quotationSnapshot, validateQuotationClientName } from "@/lib/quotations/audit";
import { assertQuotationReasonAction, parseQuotationReason, quotationStatusAction } from "@/lib/quotations/reason";
import { writeAuditEvent } from "@/lib/audit/write";
import { normalizeIssuedQuotationStatus } from "@/lib/quotation-types";

const SNAPSHOT_MUTATION_FIELDS = [
  "items",
  "calculationSnapshot",
  "totalAmount",
  "roof",
  "roofTakeoffs",
  "fixedRuns",
  "contingencies",
  "roofLength",
  "roofWidth",
  "pitchDegrees",
  "gutterRun",
  "roofLengthMode",
  "manualAddOns",
] as const;

function transitionErrorResponse(error: QuotationTransitionError) {
  return NextResponse.json(
    { error: error.message, code: error.code },
    { status: error.status },
  );
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireApiUser();
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const quotation = await prisma.quotation.findUnique({
      where: { id },
      include: quotationDetailInclude,
    });
    if (!quotation) {
      return NextResponse.json(
        { error: "Quotation not found." },
        { status: 404 },
      );
    }
    return NextResponse.json(serializeIssuedQuotation(quotation));
  } catch (error) {
    console.error("Quotation lookup failed:", error);
    return NextResponse.json(
      { error: "Failed to fetch quotation." },
      { status: 500 },
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const auth = await requireSecurityActor(undefined, "MANAGE_QUOTATION", request);
  if (isAuthError(auth)) return auth;

  try {
    const { id } = await params;
    const rawBody = requireRequestObject(await readJsonRequest(request));
    if (Object.hasOwn(rawBody, "documentSnapshot")) throw new RequestValidationError("Issued document details cannot be changed.");
    const metadata = parseQuotationMetadata(rawBody);
    const reason = parseQuotationReason(rawBody);
    const expected = parseExpectedUpdatedAt(rawBody);
    if (metadata.clientName !== undefined && !validateQuotationClientName(metadata.clientName)) {
      throw new RequestValidationError("Client name must contain at most 200 characters without control characters.");
    }
    const observed = await prisma.quotation.findUnique({ where: { id }, select: { updatedAt: true } });
    if (!observed) {
      return NextResponse.json(
        { error: "Quotation not found." },
        { status: 404 },
      );
    }

    return await quotationMutation(auth, request, async (transaction, actor) => {
      await lockQuotation(transaction, id);
      const existing = await transaction.quotation.findUnique({ where: { id }, include: quotationDetailInclude });
      if (!existing) return NextResponse.json({ error: "Quotation not found." }, { status: 404 });
      assertQuotationVersion(existing, expected ?? observed.updatedAt);
      assertQuotationMetadataUpdate(existing, metadata.status);
      if (metadata.status !== undefined && metadata.status !== normalizeIssuedQuotationStatus(existing.status)) {
        throw new RequestValidationError("Record the actual customer decision through Customer actions. Status alone does not record acceptance.");
      }
      if (existing.supersededById || existing.customerEvents.length > 0) {
        if (Object.hasOwn(rawBody, "items") || (metadata.clientName !== undefined && metadata.clientName !== existing.clientName)) {
          throw new RequestValidationError("This quotation has customer history. Create a revision to change the agreed document.");
        }
      }
      const statusAction = quotationStatusAction(existing.status, metadata.status ?? existing.status);
      assertQuotationReasonAction(reason, statusAction);
      if (existing.calculationSnapshot !== null) {
        const attemptedMutation = SNAPSHOT_MUTATION_FIELDS.find((field) => Object.hasOwn(rawBody, field));
        if (attemptedMutation) throw new RequestValidationError(`Snapshot quotation field "${attemptedMutation}" is immutable.`, {
          field: attemptedMutation, message: "Estimator calculations, dimensions, and items cannot be changed after issuing.",
        });
      }
      let repriced: ReturnType<typeof repriceManualQuotation> | undefined;
      if (existing.calculationSnapshot === null && Object.hasOwn(rawBody, "items")) {
        const items = parseManualQuotationItems(rawBody.items);
        const materials = await loadLockedReferencedMaterials(collectManualMaterialIds(items), transaction);
        repriced = repriceManualQuotation(items, materials);
      }
      const before = quotationSnapshot(existing);
      const clientName = metadata.clientName ?? existing.clientName;
      const existingLines = existing.items.map((item) => ({ materialId: item.materialId, quantity: item.quantity, subtotal: item.subtotal,
        unitPriceSnapshot: item.unitPriceSnapshot, unitTypeSnapshot: item.unitTypeSnapshot, selectedColor: item.selectedColor ?? null }));
      const nextLines = repriced?.items.map((item) => ({ ...item, selectedColor: item.selectedColor ?? null }));
      const linesChanged = repriced !== undefined && (repriced.totalAmount !== existing.totalAmount || quotationItemsDigest(existingLines) !== quotationItemsDigest(nextLines ?? []));
      const edited = clientName !== existing.clientName || linesChanged;
      if (!edited && !statusAction) return NextResponse.json(serializeIssuedQuotation(existing));
      if (linesChanged) await transaction.quotationItem.deleteMany({ where: { quotationId: id } });
      const updatedQuote = await transaction.quotation.update({
        where: { id }, data: {
          clientName, ...(statusAction ? { status: metadata.status } : {}), updatedAt: nextQuotationVersion(existing),
          ...(linesChanged && repriced ? { totalAmount: repriced.totalAmount, items: { create: repriced.items.map((item) => ({ ...item })) } } : {}),
        }, include: quotationDetailInclude,
      });
      const after = quotationSnapshot(updatedQuote);
      const correlationId = randomUUID();
      const context = { ...quotationAuditContext(actor, after), correlationId };
      if (edited) await writeAuditEvent(transaction, { ...context, action: "QUOTATION_UPDATED", details: { before, after } });
      if (statusAction === "QUOTATION_APPROVED") await writeAuditEvent(transaction, { ...context, action: statusAction, details: { before, after } });
      else if (statusAction) await writeAuditEvent(transaction, { ...context, action: statusAction, details: { before, after, reason } });
      return NextResponse.json(serializeIssuedQuotation(updatedQuote));
    });
  } catch (error) {
    const validationResponse = validationErrorResponse(error);
    if (validationResponse) return validationResponse;
    if (isQuotationTransitionError(error)) {
      return transitionErrorResponse(error);
    }
    if (isPrismaNotFoundError(error)) {
      return NextResponse.json(
        { error: "Quotation not found." },
        { status: 404 },
      );
    }
    console.error("[audit] Quotation update could not be completed.");
    return NextResponse.json({ error: "Update failed" }, { status: 500 });
  }
}
