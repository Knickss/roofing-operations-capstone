import "server-only";
import { isIP } from "node:net";
import {
  auditActorFromProfile, auditSubjectFromProfile, unauthenticatedAuditActor,
  validateAuditEvent,
} from "@/lib/audit/contract";
import type { AuditDetails } from "@/lib/audit/registry";
import { writeAuditEvent } from "@/lib/audit/write";
import type { UserRole } from "@/lib/generated/prisma/client";

export type SecuritySnapshot = { userId: string; displayName: string | null; role: UserRole };
export type AuditDatabase = Parameters<typeof writeAuditEvent>[0];
type LoginAction = "PASSWORD_AUTHENTICATION" | "LOGIN_COMPLETED" | "LOGIN_CODE_SENT" |
  "LOGIN_CODE_VERIFIED" | "LOGIN_VERIFICATION_LOCKED" | "LOGIN_SESSION_FAILED" |
  "LOGIN_CANCELLED" | "LOGOUT_COMPLETED";
type LoginAttempt = { [A in LoginAction]: {
  action: A; outcome: "SUCCESS" | "FAILED" | "BLOCKED" | "UNKNOWN"; details: AuditDetails<A>;
} }[LoginAction];
type RequestContext = NonNullable<AuditDetails<"LOGIN_COMPLETED">["request"]>;

// Keep browser information categorical. Never retain arbitrary user-agent text,
// request bodies, credentials, cookies, or caller-supplied identity metadata.
export function securityRequestContext(request?: Request): RequestContext {
  if (!request) return {};
  const ua = (request.headers.get("user-agent") ?? "").slice(0, 512).replace(/[\u0000-\u001f\u007f]/gu, "");
  const context: { -readonly [K in keyof RequestContext]: RequestContext[K] } = {};
  if (ua) {
    context.browser = /Edg\//i.test(ua) ? "EDGE" : /Chrome\/|CriOS\//i.test(ua) ? "CHROME" :
      /Firefox\/|FxiOS\//i.test(ua) ? "FIREFOX" : /Safari\//i.test(ua) ? "SAFARI" : "OTHER";
    context.platform = /Android/i.test(ua) ? "ANDROID" : /iPhone|iPad|iPod/i.test(ua) ? "IOS" :
      /Windows/i.test(ua) ? "WINDOWS" : /Macintosh|Mac OS X/i.test(ua) ? "MACOS" : /Linux/i.test(ua) ? "LINUX" : "OTHER";
  }
  // Vercel supplies this header at its trusted ingress. Generic forwarding
  // headers on self-hosted/local servers are not evidence of the client's IP.
  const ip = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for")?.trim() : undefined;
  if (ip && ip.length <= 45 && isIP(ip)) context.ip = ip;
  return context;
}

export function loginAuditContext(profile: SecuritySnapshot | null, authenticated = true) {
  return {
    actor: profile && authenticated ? auditActorFromProfile(profile) : unauthenticatedAuditActor(),
    subject: profile ? auditSubjectFromProfile(profile) : null,
    target: { type: "AUTHENTICATION" as const, id: profile?.userId ?? null,
      reference: profile?.userId ?? null, name: profile?.displayName ?? null },
    source: "APP" as const,
  };
}

export async function recordLoginEvent(
  db: AuditDatabase, profile: SecuritySnapshot | null, event: LoginAttempt,
  request?: Request, authenticated = true, correlationId?: string,
) {
  // Runtime validation also narrows the action/detail union after spreading
  // its shared request fields. No unchecked provider payload crosses this bound.
  const payload: unknown = {
    ...loginAuditContext(profile, authenticated), ...event,
    details: { ...event.details, request: securityRequestContext(request) }, correlationId,
  };
  validateAuditEvent(payload);
  return writeAuditEvent(db, payload);
}

export async function bestEffortLoginEvent(...args: Parameters<typeof recordLoginEvent>) {
  try { await recordLoginEvent(...args); }
  catch { console.error("[audit] Security event could not be recorded."); }
}
