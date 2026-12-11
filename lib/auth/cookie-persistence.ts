import "server-only";
import { createHash } from "node:crypto";
import type { CookieOptions } from "@supabase/ssr";
import { prisma } from "@/lib/prisma";

export type CookiePersistence = { rememberMe: boolean; expiresAt: Date };

export async function cookiePersistence(token?: string): Promise<CookiePersistence | undefined> {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const session = await prisma.loginSession.findUnique({ where: { tokenHash } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return undefined;
  return session;
}

export function supabaseCookieOptions(options: CookieOptions, persistence?: CookiePersistence): CookieOptions {
  if (options.maxAge === 0) return options;
  const adjusted = { ...options, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const };
  delete adjusted.maxAge;
  delete adjusted.expires;
  if (persistence?.rememberMe) adjusted.expires = persistence.expiresAt;
  return adjusted;
}
