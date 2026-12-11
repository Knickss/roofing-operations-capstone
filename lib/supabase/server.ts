import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { cookiePersistence, supabaseCookieOptions, type CookiePersistence } from "@/lib/auth/cookie-persistence";
import { LOGIN_COOKIE } from "@/lib/auth/session-policy";

export class CookieWriteError extends Error {
  constructor() { super("Authentication cookies could not be saved."); }
}

async function serverClient(persistence: CookiePersistence | undefined, mutation: boolean, transport?: typeof fetch) {
  const cookieStore = await cookies();
  const { url, publishableKey } = getSupabasePublicConfig();
  // Resolve before any caller opens a transaction. The runtime pool has one
  // connection; a cookie callback querying Prisma inside that transaction stalls.
  const lifetime = persistence ?? await cookiePersistence(cookieStore.get(LOGIN_COOKIE)?.value);

  let failed = false;
  let writes = 0;
  const names = new Set(cookieStore.getAll().filter(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name)).map(({ name }) => name));
  const client = createServerClient(url, publishableKey, {
    ...(transport ? { global: { fetch: transport } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      async setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            names.add(name);
            cookieStore.set(name, value, supabaseCookieOptions(options, lifetime));
            writes += 1;
          });
        } catch {
          failed = true;
          if (mutation) throw new CookieWriteError();
          // Server Components cannot write cookies. Proxy refreshes the session.
        }
      },
    },
  });
  return {
    client,
    assertCookieWrites() {
      // Auth callbacks may catch exceptions themselves. Observe the failure
      // independently, and reject nominal success that never wrote a cookie.
      if (failed || writes === 0) throw new CookieWriteError();
    },
    clearCookies() {
      let cleared = true;
      for (const name of names) {
        try { cookieStore.set(name, "", { path: "/", maxAge: 0, secure: process.env.NODE_ENV === "production", sameSite: "lax" }); }
        catch { cleared = false; }
      }
      if (!cleared) throw new CookieWriteError();
    },
  };
}

export async function createClient(persistence?: CookiePersistence) {
  return (await serverClient(persistence, false)).client;
}

// Mutation routes must observe cookie installation. Cookie callbacks only write
// cookies; they never query Prisma or open a second database connection.
export async function createMutationClient(persistence?: CookiePersistence, transport?: typeof fetch) {
  return serverClient(persistence, true, transport);
}
