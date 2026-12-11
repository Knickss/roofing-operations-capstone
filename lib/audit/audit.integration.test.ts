import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { auditActorFromProfile, auditSubjectFromProfile, systemAuditActor, unauthenticatedAuditActor, type AuditEvent } from "./contract";
import { AUDIT_ACTIONS } from "./registry";
import { auditSqlContract } from "./sql-contract";
import { auditActorProfile, auditSubjectProfile, materialAuditEvent, materialSnapshot } from "./test-fixtures";

vi.mock("server-only", () => ({}));
import { readAuditEvent } from "./read";
import { writeAuditEvent } from "./write";

const connectionString = process.env.AUDIT_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1"].includes(url.hostname) ||
      !(url.pathname === "/roofing_audit_review" || /^\/roofing_audit_review_[a-f0-9]{8}$/.test(url.pathname) ||
        (process.env.CI === "true" && url.pathname === "/ci"))) {
    throw new Error("Audit integration tests require an isolated local audit or CI database.");
  }
}
let prisma: PrismaClient;

describe.runIf(Boolean(connectionString))("audit foundation on isolated PostgreSQL", () => {
  beforeAll(() => {
    prisma = new PrismaClient({ adapter: new PrismaPg(new pg.Pool({ connectionString, max: 8 })) });
  });
  beforeEach(async () => {
    for (const profile of [auditActorProfile, auditSubjectProfile]) {
      const { userId, ...data } = profile;
      await prisma.userProfile.upsert({ where: { userId }, create: { userId, ...data }, update: { ...data, isActive: true } });
    }
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it("keeps the installed SQL contract identical to the typed registry", async () => {
    const [row] = await prisma.$queryRaw<{ contract: unknown }[]>`SELECT public.roofing_audit_contract() AS contract`;
    expect(row.contract).toEqual(auditSqlContract());
  });

  it("keeps prior login payloads compatible while rejecting raw or unbounded request context in SQL", async () => {
    const event: AuditEvent = { action: "LOGIN_COMPLETED", actor: auditActorFromProfile(auditActorProfile),
      subject: auditSubjectFromProfile(auditActorProfile), target: { type: "AUTHENTICATION", id: auditActorProfile.userId, reference: null, name: null },
      outcome: "SUCCESS", source: "APP", details: { verificationRequired: true } };
    const old = await writeAuditEvent(prisma, event);
    expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: old.id } })).details).toEqual({ verificationRequired: true });
    for (const request of [
      { headers: { cookie: "private-token" } }, { browser: "raw private-token" }, { ip: "x".repeat(46) }, { platform: "WINDOWS\nprivate-token" },
    ]) {
      const payload = JSON.stringify({ ...event, details: { ...event.details, request } });
      await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${payload}::jsonb)`).rejects.toThrow();
    }
  });

  it("commits business mutation and audit together, retaining snapshots after deletion and role/name changes", async () => {
    const event = materialAuditEvent();
    const written = await prisma.$transaction(async (tx) => {
      const material = await tx.material.create({ data: { id: event.target.id!, name: materialSnapshot.name, pricePerMeter: materialSnapshot.pricePerMeter, stockQuantity: materialSnapshot.stockQuantity } });
      const result = await writeAuditEvent(tx, event);
      await tx.material.delete({ where: { id: material.id } });
      return result;
    });
    await prisma.userProfile.update({ where: { userId: auditActorProfile.userId }, data: { displayName: "Later name", role: "EMPLOYEE" } });
    const record = await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: written.id } });
    expect(record.targetUserId).toBeNull();
    expect(readAuditEvent(record)).toMatchObject({ actor: { name: "Original Admin", role: "ADMIN" }, target: { name: "Roof sheet", id: event.target.id }, details: event.details });
    expect(await prisma.material.findUnique({ where: { id: event.target.id! } })).toBeNull();
  });

  it("supports unauthenticated attempts and explicit SQL/CLI system actors without account relations", async () => {
    const attempt: AuditEvent = {
      action: "PASSWORD_AUTHENTICATION", actor: unauthenticatedAuditActor(),
      target: { type: "AUTHENTICATION", id: null, reference: null, name: null },
      outcome: "FAILED", source: "APP", details: { purpose: "LOGIN", reasonCode: "INVALID_CREDENTIALS" },
    };
    const result = await writeAuditEvent(prisma, attempt);
    expect(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: result.id } })).toMatchObject({ actorType: "UNAUTHENTICATED", actorRole: null, subjectId: null, targetUserId: null });
    const event = { ...materialAuditEvent(), actor: systemAuditActor("system:catalog-import", "System / Catalog import"), source: "CLI" } satisfies AuditEvent;
    const [sqlResult] = await prisma.$queryRaw<{ id: string; inserted: boolean }[]>`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(event)}::jsonb)`;
    expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: sqlResult.id } }))).toMatchObject({ actor: { type: "SYSTEM", name: "System / Catalog import", role: null }, source: "CLI" });
  });

  it("preserves account subject snapshots and the existing restrictive account foreign key", async () => {
    const event: AuditEvent = {
      action: "ROLE_CHANGED", actor: auditActorFromProfile(auditActorProfile), subject: auditSubjectFromProfile(auditSubjectProfile),
      target: { type: "ACCOUNT", id: auditSubjectProfile.userId, reference: null, name: auditSubjectProfile.displayName, accountUserId: auditSubjectProfile.userId },
      outcome: "SUCCESS", source: "APP", details: { before: { role: "EMPLOYEE" }, after: { role: "ADMIN" } },
    };
    const result = await writeAuditEvent(prisma, event);
    await prisma.userProfile.update({ where: { userId: auditSubjectProfile.userId }, data: { displayName: "Later target name", role: "ADMIN" } });
    expect(readAuditEvent(await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: result.id } }))).toMatchObject({ subject: { name: "Original Employee", role: "EMPLOYEE" }, target: { name: "Original Employee" } });
    await expect(prisma.userProfile.delete({ where: { userId: auditSubjectProfile.userId } })).rejects.toThrow();
  });

  it("rolls back the mutation when payload validation or SQL persistence fails", async () => {
    for (const sqlPath of [false, true]) {
      const event = materialAuditEvent();
      const unsafe = { ...event, details: { ...event.details, providerException: "secret-provider-text" } };
      await expect(prisma.$transaction(async (tx) => {
        await tx.material.create({ data: { id: event.target.id!, name: "Must roll back", pricePerMeter: 1 } });
        if (sqlPath) await tx.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(unsafe)}::jsonb)`;
        else await writeAuditEvent(tx, unsafe as unknown as AuditEvent);
      })).rejects.toThrow("Invalid audit event payload");
      expect(await prisma.material.findUnique({ where: { id: event.target.id! } })).toBeNull();
      expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
    }
  });

  it("rolls back an already written audit row when the surrounding transaction aborts", async () => {
    const event = materialAuditEvent();
    await expect(prisma.$transaction(async (tx) => {
      await tx.material.create({ data: { id: event.target.id!, name: "Must roll back", pricePerMeter: 1 } });
      await writeAuditEvent(tx, event);
      throw new Error("Simulated later mutation failure");
    })).rejects.toThrow("Simulated later mutation failure");
    expect(await prisma.material.findUnique({ where: { id: event.target.id! } })).toBeNull();
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });

  it("deduplicates sequential and concurrent replays without poisoning the transaction", async () => {
    const event = materialAuditEvent(randomUUID(), `material:${randomUUID()}:created`);
    const results = await Promise.all(Array.from({ length: 4 }, () => prisma.$transaction(async (tx) => {
      const result = await writeAuditEvent(tx, event);
      await tx.userProfile.findUniqueOrThrow({ where: { userId: auditActorProfile.userId } });
      return result;
    })));
    expect(new Set(results.map((result) => result.id)).size).toBe(1);
    expect(results.filter((result) => result.inserted)).toHaveLength(1);
    expect(await writeAuditEvent(prisma, event)).toEqual({ id: results[0].id, inserted: false });
    expect(await prisma.accountChangeLog.count({ where: { eventKey: event.eventKey } })).toBe(1);
  });

  it("rejects conflicting event-key reuse and rolls back its mutation", async () => {
    const event = materialAuditEvent(randomUUID(), `material:${randomUUID()}:created`);
    const original = await writeAuditEvent(prisma, event);
    await expect(prisma.$transaction(async (tx) => {
      await tx.userProfile.update({ where: { userId: auditActorProfile.userId }, data: { displayName: "Must roll back" } });
      await writeAuditEvent(tx, { ...event, outcome: "UNKNOWN" });
    })).rejects.toThrow("Audit event key conflicts");
    expect((await prisma.userProfile.findUniqueOrThrow({ where: { userId: auditActorProfile.userId } })).displayName).toBe("Original Admin");
    expect((await prisma.accountChangeLog.findUniqueOrThrow({ where: { id: original.id } })).outcome).toBe("SUCCESS");
  });

  it("retains separate attempts when no event key is supplied", async () => {
    const event = materialAuditEvent();
    const one = await writeAuditEvent(prisma, event);
    const two = await writeAuditEvent(prisma, event);
    expect(one.inserted && two.inserted).toBe(true);
    expect(one.id).not.toBe(two.id);
  });

  it("keeps old Prisma writers compatible and all logs append-only", async () => {
    const legacy = await prisma.accountChangeLog.create({ data: { actorId: auditActorProfile.userId, targetUserId: auditSubjectProfile.userId, action: "OWNER_TRANSFERRED_IN", before: { role: "ADMIN" }, after: { role: "OWNER" } } });
    const current = await writeAuditEvent(prisma, materialAuditEvent());
    expect(legacy.eventVersion).toBe(0);
    expect(readAuditEvent(legacy).legacyOwnershipDirection).toBe("IN");
    for (const id of [legacy.id, current.id]) {
      await expect(prisma.accountChangeLog.update({ where: { id }, data: { actorName: "Changed" } })).rejects.toThrow("append-only");
      await expect(prisma.accountChangeLog.delete({ where: { id } })).rejects.toThrow("append-only");
    }
    await expect(prisma.$executeRaw`TRUNCATE TABLE public."AccountChangeLog"`).rejects.toThrow("append-only");
  });

  it("blocks malformed direct inserts rather than relying on the TypeScript writer", async () => {
    const event = materialAuditEvent();
    const definition = AUDIT_ACTIONS[event.action];
    const data = {
      actorId: auditActorProfile.userId, eventVersion: 1, action: event.action,
      category: definition.category, group: definition.group, outcome: "SUCCESS" as const, source: "APP" as const,
      actorType: "USER" as const, actorRole: "ADMIN" as const, actorName: "Original Admin",
      targetType: "MATERIAL", targetId: event.target.id, targetName: event.target.name, details: event.details,
    };
    await expect(prisma.accountChangeLog.create({ data: { ...data, details: { after: { ...materialSnapshot, passwordHash: "secret" } } } })).rejects.toThrow("Invalid audit event payload");
    await expect(prisma.accountChangeLog.create({ data: { ...data, category: "SECURITY" } })).rejects.toThrow("Invalid audit event classification");
    await expect(prisma.accountChangeLog.create({ data: { ...data, eventVersion: 0 } })).rejects.toThrow("Invalid legacy audit event payload");
    await expect(prisma.accountChangeLog.create({ data: { ...data, eventVersion: 2 } })).rejects.toThrow("Invalid audit event payload");
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });

  it.each(["anon", "authenticated"])("denies %s reads/inserts/functions, and RLS still denies after accidental grants", async (role) => {
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`); // role is a fixed test enum, never user input.
      await tx.accountChangeLog.count();
    })).rejects.toThrow();
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      await writeAuditEvent(tx, materialAuditEvent());
    })).rejects.toThrow();
    const event = materialAuditEvent();
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`GRANT SELECT, INSERT ON public."AccountChangeLog" TO ${role}`);
      await tx.$executeRawUnsafe(`GRANT EXECUTE ON FUNCTION public.roofing_audit_contract(), public.roofing_validate_audit_event(jsonb), public.roofing_append_audit_event(jsonb) TO ${role}`);
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      expect(await tx.accountChangeLog.count()).toBe(0);
      await writeAuditEvent(tx, event);
    })).rejects.toThrow(/row.level security/i);
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });

  it("permits the restricted server service role to append but never update or delete", async () => {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE service_role`;
      return writeAuditEvent(tx, materialAuditEvent());
    });
    for (const action of ["update", "delete"] as const) {
      await expect(prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE service_role`;
        if (action === "update") await tx.accountChangeLog.update({ where: { id: result.id }, data: { actorName: "Changed" } });
        else await tx.accountChangeLog.delete({ where: { id: result.id } });
      })).rejects.toThrow();
    }
  });

  it("stores new timestamps as UTC even in a Manila SQL session", async () => {
    const start = Date.now();
    const record = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Manila'`;
      const result = await writeAuditEvent(tx, materialAuditEvent());
      return tx.accountChangeLog.findUniqueOrThrow({ where: { id: result.id } });
    });
    expect(record.createdAt.getTime()).toBeGreaterThanOrEqual(start - 1000);
    expect(record.createdAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it.each(["password", "otp", "token", "cookies", "encrypted_password", "requestBody", "providerException"])("excludes %s from the SQL envelope and nested details", async (key) => {
    const event = materialAuditEvent();
    const secret = "never-persist-this-secret";
    for (const unsafe of [
      { ...event, [key]: secret },
      { ...event, details: { after: { ...materialSnapshot, [key]: secret } } },
    ]) await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(unsafe)}::jsonb)`).rejects.toThrow("Invalid audit event payload");
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });

  it("excludes secret and structured body fields from new legacy inserts while retaining CLI payloads", async () => {
    for (const after of [
      { changed: true, password: "never-persist-this-secret" },
      { changed: true, providerException: "never-persist-this-secret" },
      { changed: { rawRequestBody: "never-persist-this-secret" } },
    ]) await expect(prisma.accountChangeLog.create({ data: { actorId: "system:bootstrap-admin", targetUserId: auditSubjectProfile.userId, action: "PASSWORD_RESET", after } })).rejects.toThrow("Invalid legacy audit event payload");
    const reset = await prisma.accountChangeLog.create({ data: { actorId: "system:bootstrap-admin", targetUserId: auditSubjectProfile.userId, action: "PASSWORD_RESET", after: { resetByBootstrapCommand: true } } });
    expect(reset.eventVersion).toBe(0);
    const role = await prisma.accountChangeLog.create({ data: { actorId: "system:bootstrap-admin", targetUserId: auditSubjectProfile.userId, action: "ROLE_CHANGED", before: { role: "EMPLOYEE" }, after: { email: "bootstrap@example.com", role: "ADMIN", isActive: true } } });
    expect(readAuditEvent(role).details.after).toMatchObject({ email: "bootstrap@example.com" });
  });

  it.each([" ", "\u00a0", "\ufeff", "\u2003"])("rejects a whitespace-only SQL snapshot %j consistently with TypeScript", async (name) => {
    const event = materialAuditEvent();
    const unsafe = { ...event, actor: { ...event.actor, name } };
    await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${JSON.stringify(unsafe)}::jsonb)`).rejects.toThrow("Invalid audit event payload");
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });

  it("rejects SQL numbers that cannot be represented as finite JavaScript values", async () => {
    const event = materialAuditEvent();
    const payload = JSON.stringify(event).replace('"pricePerMeter":125', '"pricePerMeter":1e1000');
    await expect(prisma.$queryRaw`SELECT * FROM public.roofing_append_audit_event(${payload}::jsonb)`).rejects.toThrow("Invalid audit event payload");
    expect(await prisma.accountChangeLog.count({ where: { targetId: event.target.id } })).toBe(0);
  });
});
