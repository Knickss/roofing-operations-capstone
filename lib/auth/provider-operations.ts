import "server-only";
import { Prisma, type ProviderOperation, type ProviderOperationObservation } from "@/lib/generated/prisma/client";
import { lockUserManagement } from "./user-management";
import { observeProviderRequest, PROVIDER_OPERATION_DIAGNOSTICS } from "./provider-request";
import {
  ProviderOperationError, validateProviderOperationIntent, type ProviderOperationIntent,
} from "./provider-operation-contract";

export type ProviderOperationDatabase = {
  $transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, options?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T>;
};
type Database = ProviderOperationDatabase;
type OperationRecord = ProviderOperation & { observations: ProviderOperationObservation[] };
type ProviderOutcome = "PROVIDER_ACKNOWLEDGED" | "PROVIDER_REJECTED" | "OUTCOME_UNKNOWN";
export type ProviderOperationState = "PREPARED" | "IN_FLIGHT" | ProviderOutcome;
export type ProviderOperationQuery = { scope: "UNFINISHED" | "ALL"; action?: ProviderOperationIntent["action"]; page: number; pageSize: number };

// These functions deliberately require a root client. The intent and dispatch
// marker must COMMIT before HTTP; never invoke them inside a mutation transaction.
// Callers must authorize the requested credential/recovery action first (Phase 7).
export async function prepareProviderOperation(db: Database, intent: ProviderOperationIntent): Promise<string> {
  validateProviderOperationIntent(intent);
  // Copy the validated snapshot before any asynchronous boundary.
  const snapshot: ProviderOperationIntent = JSON.parse(JSON.stringify(intent));
  return db.$transaction(async (tx) => {
    const operation = await tx.providerOperation.create({ data: {
      action: snapshot.action, actorType: snapshot.actor.type, actorId: snapshot.actor.id,
      actorName: snapshot.actor.name, actorRole: snapshot.actor.role,
      subjectId: snapshot.subject?.id, subjectName: snapshot.subject?.name, subjectRole: snapshot.subject?.role,
      source: snapshot.source, context: snapshot.context,
    } });
    return operation.id;
  });
}

export async function invokeProviderOperation(
  db: Database, operationId: string, invoke: (signal: AbortSignal) => Promise<unknown>, timeoutMs = 10_000,
): Promise<{ operationId: string; providerOutcome: ProviderOutcome; journalRecorded: boolean }> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000 || !validId(operationId)) {
    throw new ProviderOperationError("INVALID_INPUT");
  }
  // Database validation serializes this insert and rejects ANY second dispatch,
  // including after a timeout, restart, rejection, or administrative review.
  await db.$transaction(async (tx) => {
    const existing = await tx.providerOperation.findUnique({ where: { id: operationId }, include: { observations: true } });
    if (!existing) throw new ProviderOperationError("NOT_FOUND");
    if (existing.observations.length) throw new ProviderOperationError("ALREADY_DISPATCHED");
    await tx.providerOperationObservation.create({ data: { operationId, kind: "DISPATCH_STARTED" } });
  });

  const observation = await observeProviderRequest(invoke, timeoutMs);
  if (observation.kind === "OUTCOME_UNKNOWN") console.error(PROVIDER_OPERATION_DIAGNOSTICS.uncertain);

  try {
    await db.$transaction(async (tx) => {
      await tx.providerOperationObservation.create({ data: { operationId, ...observation } });
    });
    return { operationId, providerOutcome: observation.kind, journalRecorded: true };
  } catch {
    // Acknowledgment survives an application persistence failure in this reply;
    // the durable IN_FLIGHT marker enables inspection after process interruption.
    console.error(PROVIDER_OPERATION_DIAGNOSTICS.resultNotRecorded);
    return { operationId, providerOutcome: observation.kind, journalRecorded: false };
  }
}

export async function runProviderOperation(
  db: Database, intent: ProviderOperationIntent, invoke: (signal: AbortSignal) => Promise<unknown>, timeoutMs?: number,
) {
  const operationId = await prepareProviderOperation(db, intent);
  return invokeProviderOperation(db, operationId, invoke, timeoutMs);
}

function validId(value: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value); }

function serializeOperation(row: OperationRecord) {
  const intent: unknown = {
    action: row.action, actor: { type: row.actorType, id: row.actorId, name: row.actorName, role: row.actorRole },
    subject: row.subjectId ? { id: row.subjectId, name: row.subjectName, role: row.subjectRole } : null,
    context: row.context, source: row.source,
  };
  validateProviderOperationIntent(intent);
  const result = row.observations.find((item) => ["PROVIDER_ACKNOWLEDGED", "PROVIDER_REJECTED", "OUTCOME_UNKNOWN"].includes(item.kind));
  const reviewed = row.observations.some((item) => item.kind === "INTERRUPTION_REVIEWED");
  const state: ProviderOperationState = result ? result.kind as ProviderOutcome : reviewed ? "OUTCOME_UNKNOWN" :
    row.observations.some((item) => item.kind === "DISPATCH_STARTED") ? "IN_FLIGHT" : "PREPARED";
  return {
    id: row.id, ...intent, createdAt: row.createdAt.toISOString(), state,
    unfinished: state !== "PROVIDER_ACKNOWLEDGED" && state !== "PROVIDER_REJECTED",
    // Only authoritative Phase 6 projection can establish a completed change.
    completedChange: "NOT_ESTABLISHED" as const,
    observations: row.observations.map((item) => ({
      id: item.id, kind: item.kind, reasonCode: item.reasonCode, createdAt: item.createdAt.toISOString(),
      reviewer: item.reviewerId ? { id: item.reviewerId, name: item.reviewerName, role: item.reviewerRole } : null,
    })),
  };
}

async function loadOwner(tx: Prisma.TransactionClient, viewerId: string) {
  if (!validId(viewerId)) throw new ProviderOperationError("ACCESS_DENIED");
  const profile = await tx.userProfile.findUnique({ where: { userId: viewerId } });
  if (!profile?.isActive || profile.authSyncPending || profile.role !== "OWNER") throw new ProviderOperationError("ACCESS_DENIED");
  return profile;
}

export function parseProviderOperationQuery(params: URLSearchParams): ProviderOperationQuery {
  const allowed = new Set(["scope", "action", "page", "pageSize"]);
  if (Array.from(params.keys()).some((key) => !allowed.has(key) || params.getAll(key).length !== 1)) {
    throw new ProviderOperationError("INVALID_INPUT");
  }
  const scope = params.get("scope") ?? "UNFINISHED";
  const action = params.get("action");
  const page = params.get("page") ?? "1";
  const pageSize = params.get("pageSize") ?? "20";
  if (!["UNFINISHED", "ALL"].includes(scope) || (action !== null &&
      !["RECOVERY_REQUEST", "PASSWORD_CHANGE", "PASSWORD_RESET", "EMAIL_CHANGE_REQUEST"].includes(action)) ||
      !/^[1-9]\d{0,5}$/.test(page) || !/^[1-9]\d?$/.test(pageSize) || Number(pageSize) > 50) {
    throw new ProviderOperationError("INVALID_INPUT");
  }
  return { scope: scope as ProviderOperationQuery["scope"], action: action as ProviderOperationQuery["action"] ?? undefined,
    page: Number(page), pageSize: Number(pageSize) };
}

const observations = { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } satisfies Prisma.ProviderOperation$observationsArgs;

export async function listProviderOperations(db: Database, viewerId: string, query: ProviderOperationQuery) {
  // Validate direct server callers too, before calculating offsets.
  const params = new URLSearchParams({ scope: query.scope, page: String(query.page), pageSize: String(query.pageSize) });
  if (query.action) params.set("action", query.action);
  parseProviderOperationQuery(params);
  return db.$transaction(async (tx) => {
    await loadOwner(tx, viewerId);
    const where: Prisma.ProviderOperationWhereInput = {
      action: query.action,
      ...(query.scope === "UNFINISHED" ? { observations: { none: { kind: { in: ["PROVIDER_ACKNOWLEDGED", "PROVIDER_REJECTED"] } } } } : {}),
    };
    const rows = await tx.providerOperation.findMany({ where, include: { observations },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: query.pageSize, skip: (query.page - 1) * query.pageSize });
    const totalCount = await tx.providerOperation.count({ where });
    return { items: rows.map(serializeOperation), totalCount, page: query.page, pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / query.pageSize)) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function getProviderOperation(db: Database, viewerId: string, id: string) {
  return db.$transaction(async (tx) => {
    await loadOwner(tx, viewerId);
    if (!validId(id)) return null;
    const row = await tx.providerOperation.findUnique({ where: { id }, include: { observations } });
    return row ? serializeOperation(row) : null;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

// Explicit recovery is evidence-preserving triage, never a credential retry or
// a manual declaration of provider success/failure. A late actual HTTP response
// can still be appended; nearby native activity cannot settle this operation.
export async function reviewInterruptedProviderOperation(db: Database, viewerId: string, id: string) {
  if (!validId(id)) throw new ProviderOperationError("NOT_FOUND");
  return db.$transaction(async (tx) => {
    await lockUserManagement(tx);
    const owner = await loadOwner(tx, viewerId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id.toLowerCase()}, 5))`;
    const row = await tx.providerOperation.findUnique({ where: { id }, include: { observations } });
    if (!row) throw new ProviderOperationError("NOT_FOUND");
    if (row.observations.some((item) => item.kind === "PROVIDER_ACKNOWLEDGED" || item.kind === "PROVIDER_REJECTED")) {
      throw new ProviderOperationError("SETTLED");
    }
    if (!row.observations.some((item) => item.kind === "INTERRUPTION_REVIEWED")) {
      const review = await tx.providerOperationObservation.create({ data: {
        operationId: id, kind: "INTERRUPTION_REVIEWED", reasonCode: "INTERRUPTED",
        reviewerId: owner.userId, reviewerName: owner.displayName, reviewerRole: owner.role,
      } });
      row.observations.push(review);
    }
    return serializeOperation(row);
  });
}
