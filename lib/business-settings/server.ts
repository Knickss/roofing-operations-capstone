import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { Prisma, UserProfile } from "@/lib/generated/prisma/client";
import { auditActorFromProfile } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import { isAdministratorRole } from "@/lib/auth/policy";
import { BusinessSettingsError } from "./input";
import { DEFAULT_BUSINESS_SETTINGS, createBusinessDocumentSnapshot, type BusinessSettingsDto, type BusinessSettingsValues, type EditableBusinessSettings } from "./types";
import { parseBusinessRules, resolveBusinessRules } from "./rules";

type SettingsDatabase = Pick<Prisma.TransactionClient, "businessSettings">;

function settingsValues(value: Omit<BusinessSettingsValues, "operatingDefaults"> & { operatingDefaults?: unknown }): BusinessSettingsValues {
  const { legalName, tradeName, tagline, addressLines, phone, email, taxId, logoDataUrl, quotationTerms, paymentInstructions, receiptFooter } = value;
  return { legalName, tradeName, tagline, addressLines: [...addressLines], phone, email, taxId, logoDataUrl, quotationTerms: [...quotationTerms], paymentInstructions, receiptFooter,
    operatingDefaults: resolveBusinessRules(value.operatingDefaults) };
}

export async function readBusinessSettings(database: SettingsDatabase = prisma): Promise<BusinessSettingsDto> {
  const row = await database.businessSettings.findUnique({ where: { id: 1 } });
  return row ? { ...settingsValues(row), version: row.version, updatedAt: row.updatedAt.toISOString() } :
    { ...settingsValues(DEFAULT_BUSINESS_SETTINGS), version: 0, updatedAt: null };
}

export async function captureBusinessDocument(database: SettingsDatabase) {
  return createBusinessDocumentSnapshot({ ...await readBusinessSettings(database), taxId: "" });
}

export async function readBusinessRules(database: SettingsDatabase = prisma) {
  const row = await database.businessSettings.findUnique({ where: { id: 1 }, select: { operatingDefaults: true } });
  return resolveBusinessRules(row?.operatingDefaults);
}

function auditSettings(values: BusinessSettingsValues) {
  const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
  return {
    legalName: values.legalName, tradeName: values.tradeName, tagline: values.tagline || null,
    addressLines: values.addressLines, phone: values.phone || null, email: values.email || null, taxId: values.taxId || null,
    logoDigest: values.logoDataUrl ? createHash("sha256").update(values.logoDataUrl).digest("hex") : null,
    quotationTerms: values.quotationTerms, paymentInstructions: lines(values.paymentInstructions), receiptFooter: lines(values.receiptFooter),
    operatingDefaults: values.operatingDefaults,
  };
}

export async function saveBusinessSettings(actorId: string, editable: EditableBusinessSettings, expectedVersion: number) {
  return prisma.$transaction(async (tx) => {
    const [profile] = await tx.$queryRaw<UserProfile[]>`
      SELECT * FROM public."UserProfile" WHERE "userId" = ${actorId}::uuid FOR SHARE
    `;
    if (!profile?.isActive || profile.authSyncPending || !isAdministratorRole(profile.role)) {
      throw new BusinessSettingsError("Your account no longer has permission to change business settings.", 403);
    }
    // Also serialize the first save before a singleton row exists.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(73421, 1)::text`;
    const before = await readBusinessSettings(tx);
    // Keep legacy fields for persisted rows/audit compatibility. Personal
    // workflow defaults are now managed solely through account preferences.
    const operatingDefaults = { ...parseBusinessRules(editable.operatingDefaults),
      estimatorPitchDegrees: before.operatingDefaults.estimatorPitchDegrees,
      estimatorLengthMode: before.operatingDefaults.estimatorLengthMode,
      estimatorRedirectToDrafts: before.operatingDefaults.estimatorRedirectToDrafts,
      quotationsDefaultTab: before.operatingDefaults.quotationsDefaultTab,
      posQuotationsDefaultTab: before.operatingDefaults.posQuotationsDefaultTab,
    };
    const values = settingsValues({ ...before, addressLines: editable.addressLines, phone: editable.phone, email: editable.email,
      quotationTerms: editable.quotationTerms, paymentInstructions: editable.paymentInstructions, receiptFooter: editable.receiptFooter,
      operatingDefaults });
    if (before.version !== expectedVersion) throw new BusinessSettingsError("Settings were changed by someone else. Reload the latest settings before saving.", 409);
    if (JSON.stringify(settingsValues(before)) === JSON.stringify(values)) return before;
    const row = await tx.businessSettings.upsert({
      where: { id: 1 }, create: { id: 1, ...values, version: 1 },
      update: { ...values, version: { increment: 1 } },
    });
    await writeAuditEvent(tx, {
      action: "BUSINESS_SETTINGS_UPDATED", actor: auditActorFromProfile(profile),
      target: { type: "BUSINESS_SETTINGS", id: "1", reference: "Business settings", name: values.tradeName },
      source: "APP", outcome: "SUCCESS", details: { before: auditSettings(before), after: auditSettings(values) },
    });
    return { ...settingsValues(row), version: row.version, updatedAt: row.updatedAt.toISOString() };
  });
}
