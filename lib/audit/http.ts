import "server-only";
import { NextResponse } from "next/server";
import { Prisma } from "@/lib/generated/prisma/client";
import { AuditQueryError } from "./query";
import { AuditAccessError } from "./visibility";
import { isAuditObject } from "./schema";

export function auditNoStore<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

// Classify structured database errors only. Never expose or inspect raw SQL,
// connection details, or provider exception text in a browser response.
export function auditDatabaseNotReadyResponse(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const adapterError = error.meta?.driverAdapterError;
  const adapterCause = typeof adapterError === "object" && adapterError !== null && "cause" in adapterError
    ? adapterError.cause : undefined;
  const databaseCode = isAuditObject(adapterCause) ? adapterCause.originalCode : error.meta?.code;
  const missingSchema = error.code === "P2021" || error.code === "P2022" ||
    (error.code === "P2010" && typeof databaseCode === "string" && ["42P01", "42703", "42883"].includes(databaseCode));
  if (!missingSchema) return null;
  console.error("[audit] Audit database schema is not ready.");
  return auditNoStore(NextResponse.json({
    error: "Audit logging is unavailable because the database needs an update. Contact the Owner.",
    code: "AUDIT_DATABASE_NOT_READY",
  }, { status: 503 }));
}

export function auditReadError(error: unknown) {
  if (error instanceof AuditQueryError || error instanceof AuditAccessError) {
    return auditNoStore(NextResponse.json({ error: error.message, code: error.code }, { status: error.status }));
  }
  const databaseNotReady = auditDatabaseNotReadyResponse(error);
  if (databaseNotReady) return databaseNotReady;
  console.error("Failed to read audit history.");
  return auditNoStore(NextResponse.json({ error: "Could not load audit history." }, { status: 500 }));
}
