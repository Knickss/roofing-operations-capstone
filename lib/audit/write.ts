import "server-only";
import type { Prisma } from "@/lib/generated/prisma/client";
import { validateAuditEvent, type AuditEvent } from "./contract";

export type AuditWriteResult = { id: string; inserted: boolean };
type AuditDatabase = Pick<Prisma.TransactionClient, "$queryRaw">;

// Always pass the mutation's transaction for success events. For attempts with
// no business mutation, a server PrismaClient is also accepted. No independent
// connection is opened: this works with the application's single-connection pool.
export async function writeAuditEvent(db: AuditDatabase, event: AuditEvent): Promise<AuditWriteResult> {
  validateAuditEvent(event);
  const payload = JSON.stringify(event);
  const [result] = await db.$queryRaw<AuditWriteResult[]>`
    SELECT id, inserted FROM public.roofing_append_audit_event(${payload}::jsonb)
  `;
  if (!result) throw new Error("Audit event persistence failed.");
  return result;
}
