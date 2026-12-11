import type { UserRole } from "@/lib/generated/prisma/client";
import { AUDIT_ACTIONS, AUDIT_OUTCOMES, AUDIT_ROLES, AUDIT_SOURCES, isAuditAction, type AuditAction, type AuditDetails } from "./registry";
import { auditEnum, auditNullable, auditObject, auditOptional, auditString, auditUuid, AuditValidationError, isAuditObject, validateAuditValue } from "./schema";
import { parseStockReason, STOCK_REASONS } from "../catalog/stock-adjustment";
import { roundMoney } from "../sales/money";

export type AuditActor =
  | { type: "USER"; id: string; name: string | null; role: UserRole }
  | { type: "UNAUTHENTICATED"; id: "unauthenticated"; name: null; role: null }
  | { type: "SYSTEM"; id: `system:${string}`; name: string; role: null };
export type AuditSubject = { id: string; name: string | null; role: UserRole | null };
export type AuditTarget = {
  type: "ACCOUNT" | "AUTHENTICATION" | "MATERIAL" | "CATALOG" | "QUOTATION" | "QUOTATION_DRAFT" | "SALE" | "EXPORT" | "BUSINESS_SETTINGS";
  id: string | null;
  reference: string | null;
  name: string | null;
  // Set only for an existing profile. Business targets have no foreign key.
  accountUserId?: string | null;
};
type AuditContext = {
  actor: AuditActor;
  subject?: AuditSubject | null;
  target: AuditTarget;
  outcome: keyof typeof AUDIT_OUTCOMES;
  source: (typeof AUDIT_SOURCES)[number];
  correlationId?: string | null;
  eventKey?: string | null;
};
export type AuditEvent<A extends AuditAction = AuditAction> = {
  [K in A]: AuditContext & { action: K; details: AuditDetails<K> }
}[A];

// Also emitted into the migration: SQL callers cannot bypass the same closed
// envelope, actor rules, or per-action detail schemas.
export const AUDIT_ENVELOPE_SCHEMA = auditObject({
  action: auditString(64),
  actor: auditObject({ type: auditEnum(["USER", "UNAUTHENTICATED", "SYSTEM"]), id: auditString(128), name: auditNullable(auditString(100)), role: auditNullable(auditEnum(AUDIT_ROLES)) }),
  subject: auditOptional(auditNullable(auditObject({ id: auditUuid, name: auditNullable(auditString(100)), role: auditNullable(auditEnum(AUDIT_ROLES)) }))),
  target: auditObject({ type: auditEnum(["ACCOUNT", "AUTHENTICATION", "MATERIAL", "CATALOG", "QUOTATION", "QUOTATION_DRAFT", "SALE", "EXPORT", "BUSINESS_SETTINGS"]), id: auditNullable(auditString(128)), reference: auditNullable(auditString(128)), name: auditNullable(auditString(200)), accountUserId: auditOptional(auditNullable(auditUuid)) }),
  outcome: auditEnum(Object.keys(AUDIT_OUTCOMES)), source: auditEnum(AUDIT_SOURCES),
  correlationId: auditOptional(auditNullable(auditUuid)), eventKey: auditOptional(auditNullable(auditString(200))),
});

export function validateAuditEvent(value: unknown): asserts value is AuditEvent {
  if (!isAuditObject(value) || !isAuditAction(value.action) || !Object.hasOwn(value, "details")) throw new AuditValidationError();
  const { details, ...envelope } = value;
  validateAuditValue(envelope, AUDIT_ENVELOPE_SCHEMA);
  validateAuditValue(details, AUDIT_ACTIONS[value.action].details);
  const definition = AUDIT_ACTIONS[value.action];
  const maximum = "detailsMaxBytes" in definition ? definition.detailsMaxBytes : 16_384;
  if (Buffer.byteLength(JSON.stringify(details), "utf8") > maximum) throw new AuditValidationError();
  const { actor, target, subject } = value as AuditEvent;
  if (target.type !== AUDIT_ACTIONS[value.action].targetType) throw new AuditValidationError();
  if (["MATERIAL", "CATALOG", "QUOTATION", "QUOTATION_DRAFT", "SALE", "EXPORT", "BUSINESS_SETTINGS"].includes(target.type) && (target.id === null || target.name === null)) throw new AuditValidationError();
  if (actor.type === "USER") {
    validateAuditValue(actor.id, auditUuid);
    if (actor.role === null) throw new AuditValidationError();
  } else if (actor.type === "UNAUTHENTICATED") {
    if (actor.id !== "unauthenticated" || actor.name !== null || actor.role !== null) throw new AuditValidationError();
  } else if (!/^system:[a-z0-9][a-z0-9:_-]*$/.test(actor.id) || actor.name === null || actor.role !== null) {
    throw new AuditValidationError();
  }
  if (target.accountUserId && (target.type !== "ACCOUNT" || target.id?.toLowerCase() !== target.accountUserId.toLowerCase() || subject?.id.toLowerCase() !== target.accountUserId.toLowerCase())) {
    throw new AuditValidationError();
  }
  const event = value as AuditEvent;
  if (event.action === "SALES_CSV_GENERATED" || event.action === "INVENTORY_CSV_GENERATED" || event.action === "QUOTATIONS_CSV_GENERATED" || event.action === "AUDIT_CSV_GENERATED") {
    if (event.outcome !== "SUCCESS" || actor.type !== "USER" || event.source !== "APP" ||
        target.id !== actor.id || target.reference !== event.details.filename ||
        !/^[a-z0-9-]+\.csv$/.test(event.details.filename) ||
        ((event.action === "SALES_CSV_GENERATED" || event.action === "AUDIT_CSV_GENERATED") && actor.role === "EMPLOYEE") ||
        (event.action === "AUDIT_CSV_GENERATED" && (subject?.id !== actor.id || subject.role !== actor.role))) throw new AuditValidationError();
  }
  const stock = event.action === "STOCK_ADJUSTED" ? event.details : event.action === "MATERIAL_UPDATED" ? event.details.stockChange : undefined;
  if (stock) {
    if (stock.quantityDelta === 0 || stock.quantityDelta !== stock.newQuantity - stock.oldQuantity) throw new AuditValidationError();
    if (stock.reasonCode === "FULFILLMENT_CHANGED") {
      if (event.action !== "MATERIAL_UPDATED" || event.details.after.fulfillmentMode !== "MADE_TO_ORDER" || stock.newQuantity !== 0 ||
          !["Fulfillment changed to order from supplier", "Stock cleared for supplier-order fulfillment"].includes(stock.reasonLabel) ||
          stock.otherReason !== undefined) throw new AuditValidationError();
    } else {
      const reason = parseStockReason(stock, stock.quantityDelta);
      if (!reason.ok || stock.reasonLabel !== STOCK_REASONS[stock.reasonCode].label ||
          stock.otherReason !== reason.data.otherReason) throw new AuditValidationError();
    }
    if (event.action === "MATERIAL_UPDATED" && (stock.oldQuantity !== event.details.before.stockQuantity ||
        stock.newQuantity !== event.details.after.stockQuantity || stock.unitType !== event.details.before.unitType)) throw new AuditValidationError();
  }
  if (event.action.startsWith("QUOTATION_")) {
    const state = details as { before?: { id: string; reference: string; status?: string }; after?: { id: string; reference: string; status?: string }; reason?: string | null };
    for (const snapshot of [state.before, state.after]) {
      if (snapshot && (snapshot.id !== target.id || snapshot.reference !== target.reference)) throw new AuditValidationError();
    }
    if (typeof state.reason === "string" && state.reason !== state.reason.trim()) throw new AuditValidationError();
    const edges: Record<string, readonly [string, string]> = {
      QUOTATION_APPROVED: ["Pending", "Approved"], QUOTATION_REJECTED: ["Pending", "Rejected"],
      QUOTATION_APPROVAL_REVOKED: ["Approved", "Pending"], QUOTATION_REOPENED: ["Rejected", "Pending"],
    };
    const edge = edges[event.action];
    const normalize = (status?: string) => status?.trim().toLowerCase() === "draft" ? "pending" : status?.trim().toLowerCase();
    if (edge && (normalize(state.before?.status) !== normalize(edge[0]) || normalize(state.after?.status) !== normalize(edge[1]))) throw new AuditValidationError();
  }
  if (event.action === "SALE_CHECKED_OUT" || event.action === "SALE_PAYMENT_RECORDED" || event.action === "SALE_VOIDED") {
    if (event.outcome !== "SUCCESS" || actor.type !== "USER" || event.source !== "APP") throw new AuditValidationError();
    const invoice = event.action === "SALE_CHECKED_OUT" ? event.details.sale : event.action === "SALE_PAYMENT_RECORDED" ? event.details.invoice : event.details.after;
    if (invoice.id !== target.id || invoice.reference !== target.reference || invoice.customerName !== target.name) throw new AuditValidationError();
    const round = roundMoney;
    const balance = (state: { amountPaid: number; remainingBalance: number }) => {
      if (state.amountPaid > invoice.totalAmount || state.remainingBalance !== round(Math.max(0, round(invoice.totalAmount) - round(state.amountPaid)))) throw new AuditValidationError();
    };
    if (event.action === "SALE_PAYMENT_RECORDED") {
      balance(event.details.before); balance(event.details.after);
      if (event.details.payment.sequence <= 1 || event.details.after.amountPaid !== round(event.details.before.amountPaid + event.details.payment.amountApplied)) throw new AuditValidationError();
    } else {
      if (event.action === "SALE_CHECKED_OUT") {
        balance(event.details.sale);
        if (event.details.sale.status !== "COMPLETED" || event.details.initialPayment.sequence !== 1 || event.details.sale.amountPaid !== event.details.initialPayment.amountApplied ||
            (event.details.quotation && event.details.quotation.statusBefore.trim().toLowerCase() !== "approved")) throw new AuditValidationError();
      } else {
        balance(event.details.before); balance(event.details.after);
        if (event.details.before.id !== target.id || event.details.before.reference !== target.reference || event.details.before.status !== "COMPLETED" || event.details.after.status !== "VOIDED" ||
            event.details.before.totalAmount !== event.details.after.totalAmount || event.details.before.amountPaid !== event.details.after.amountPaid ||
            event.details.before.paymentCount !== event.details.after.paymentCount || event.details.before.itemsDigest !== event.details.after.itemsDigest ||
            event.details.reason !== event.details.reason.trim()) throw new AuditValidationError();
      }
      const ids = new Set<string>();
      for (const effect of event.details.stockEffects) {
        const direction = event.action === "SALE_CHECKED_OUT" ? -1 : 1;
        if (ids.has(effect.materialId) || effect.quantity <= 0 || effect.quantityDelta * direction <= 0 ||
            effect.quantityDelta !== effect.newQuantity - effect.oldQuantity || effect.newQuantity !== effect.oldQuantity + direction * effect.quantity) throw new AuditValidationError();
        ids.add(effect.materialId);
      }
    }
    const payment = event.action === "SALE_CHECKED_OUT" ? event.details.initialPayment : event.action === "SALE_PAYMENT_RECORDED" ? event.details.payment : null;
    if (payment && (payment.amountApplied <= 0 || payment.amountTendered < payment.amountApplied || payment.changeDue !== round(payment.amountTendered - payment.amountApplied) ||
        (payment.method !== "CASH" && payment.changeDue !== 0))) throw new AuditValidationError();
    const expectedKey = event.action === "SALE_VOIDED" ? `sale:void:${invoice.id}` : event.action === "SALE_PAYMENT_RECORDED" ? `sale:payment:${event.details.payment.id}` :
      event.details.quotation ? `quotation:checkout:${event.details.quotation.id}` : `sale:checkout:${invoice.id}`;
    if (event.eventKey !== expectedKey) throw new AuditValidationError();
  }
}

type ProfileSnapshot = { userId: string; displayName: string | null; role: UserRole };

// Pass profiles read from the server/transaction, never request metadata. Take
// these snapshots before ownership/role/name changes.
export function auditActorFromProfile(profile: ProfileSnapshot): AuditActor {
  return { type: "USER", id: profile.userId, name: profile.displayName, role: profile.role };
}
export function auditSubjectFromProfile(profile: ProfileSnapshot): AuditSubject {
  return { id: profile.userId, name: profile.displayName, role: profile.role };
}
export function unauthenticatedAuditActor(): AuditActor {
  return { type: "UNAUTHENTICATED", id: "unauthenticated", name: null, role: null };
}
export function systemAuditActor(id: `system:${string}`, name: string): AuditActor {
  return { type: "SYSTEM", id, name, role: null };
}
