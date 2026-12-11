import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { prisma } from "@/lib/prisma";
import { LOGIN_COOLDOWN_MS, MAX_PASSWORD_FAILURES, PASSWORD_FAILURE_WINDOW_MS } from "./session-policy";

export function passwordLimitKey(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

// Serialize the provider check and counter update across processes. Never use
// this restriction when authorizing an existing application session.
export async function checkLoginPassword(client: SupabaseClient, email: string, password: string) {
  const emailHash = passwordLimitKey(email);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${emailHash}, 20731002))`;
    const now = new Date();
    const limit = await tx.loginPasswordLimit.findUnique({ where: { emailHash } });
    if (limit?.cooldownUntil && limit.cooldownUntil > now) {
      return { response: null, retryAt: limit.cooldownUntil.getTime(), remainingAttempts: 0 };
    }
    const failureTimes = limit?.cooldownUntil ? [] :
      (limit?.failureTimes ?? []).filter((time) => time.getTime() > now.getTime() - PASSWORD_FAILURE_WINDOW_MS);
    const response = await client.auth.signInWithPassword({ email, password }).catch(() => null);
    const completedAt = new Date();
    if (response?.error?.code === "invalid_credentials") {
      const recent = failureTimes.filter((time) => time.getTime() > completedAt.getTime() - PASSWORD_FAILURE_WINDOW_MS);
      recent.push(completedAt);
      const cooldownUntil = recent.length >= MAX_PASSWORD_FAILURES ? new Date(completedAt.getTime() + LOGIN_COOLDOWN_MS) : null;
      await tx.loginPasswordLimit.upsert({ where: { emailHash },
        create: { emailHash, failureTimes: recent, cooldownUntil }, update: { failureTimes: recent, cooldownUntil } });
      return { response, retryAt: cooldownUntil?.getTime(), remainingAttempts: MAX_PASSWORD_FAILURES - recent.length };
    }
    if (response && !response.error && response.data.session && limit) {
      await tx.loginPasswordLimit.update({ where: { emailHash }, data: { failureTimes: [], cooldownUntil: null } });
    }
    return { response, retryAt: undefined, remainingAttempts: undefined };
  }, { maxWait: 5_000, timeout: 30_000 });
}
