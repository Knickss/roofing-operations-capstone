import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { resolveLoginState } from "@/lib/auth/login-session";
import { cookiePersistence, supabaseCookieOptions } from "@/lib/auth/cookie-persistence";
import { LOGIN_COOKIE, internalDestination } from "@/lib/auth/session-policy";
import { requestOrigin } from "@/lib/auth/http";
import { preferredLoginDestination } from "@/lib/user-preferences";

const publicPaths = new Set(["/login", "/forgot-password", "/reset-password", "/verify-code"]);

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const pathname = request.nextUrl.pathname;
  const isCallback = pathname.startsWith("/auth/");
  try {
    const { url, publishableKey } = getSupabasePublicConfig();
    const supabase = createServerClient(url, publishableKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        async setAll(cookiesToSet) {
          const persistence = await cookiePersistence(request.cookies.get(LOGIN_COOKIE)?.value);
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, supabaseCookieOptions(options, persistence)));
        },
      },
    });
    if (isCallback) return response;
    const state = await resolveLoginState(supabase, request.cookies.get(LOGIN_COOKIE)?.value);
    let destination: string | null = null;
    if (state.status === "disabled" && !publicPaths.has(pathname)) destination = "/auth/disabled";
    else if (state.status === "pending" && pathname !== "/verify-code" && pathname !== "/reset-password") destination = "/verify-code";
    else if ((state.status === "complete" || state.status === "legacy") &&
      (pathname === "/login" || pathname === "/verify-code")) {
      destination = preferredLoginDestination(request.nextUrl.searchParams.get("next") ?? state.session?.destination, state.user.user_metadata);
    } else if (state.status !== "complete" && state.status !== "legacy" &&
      state.status !== "pending" && !publicPaths.has(pathname)) {
      destination = pathname === "/" && !request.nextUrl.search ? "/login" :
        `/login?${new URLSearchParams({ next: internalDestination(`${pathname}${request.nextUrl.search}`) })}`;
    }
    if (destination) {
      const redirected = NextResponse.redirect(new URL(destination, requestOrigin(request)));
      response.cookies.getAll().forEach((cookie) => redirected.cookies.set(cookie));
      redirected.headers.set("Cache-Control", "no-store");
      return redirected;
    }
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    if (publicPaths.has(pathname) || isCallback) {
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    return new NextResponse("Authentication is temporarily unavailable. Please try again.", {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}
