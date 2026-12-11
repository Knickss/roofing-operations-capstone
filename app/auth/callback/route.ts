import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { createMutationClient } from "@/lib/supabase/server";
import { clearLoginCookie, createRecoverySession } from "@/lib/auth/login-session";
import { requestOrigin } from "@/lib/auth/http";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = requestOrigin(request);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const rawType = url.searchParams.get("type");
  // Sign-in codes must complete the password-bound challenge in /verify-code.
  // Do not consume old magic links or replace this browser's existing session.
  if (rawType === "email" || rawType === "magiclink") {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", "Sign in with your password, then enter the verification code in the same browser.");
    const response = NextResponse.redirect(loginUrl);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  const allowedTypes: readonly string[] = ["recovery", "email_change", "email", "magiclink", "signup", "invite"];
  const type = rawType && allowedTypes.includes(rawType) ? rawType as EmailOtpType : null;
  const isEmailChange = url.searchParams.get("flow") === "email-change" || type === "email_change";
  const emailChangeResult = (status: "complete" | "pending" | "invalid" | "session-error") => {
    const resultUrl = new URL("/auth/email-change", origin);
    resultUrl.searchParams.set("status", status);
    const response = NextResponse.redirect(resultUrl);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  const requestedNext = url.searchParams.get("next");
  const requestedRecovery = type === "recovery" || requestedNext === "/reset-password";
  // A requested destination cannot grant application access or recovery rights.
  if (isEmailChange && !code && !tokenHash && !url.searchParams.has("error") &&
      url.searchParams.get("message") === "Confirmation link accepted. Please proceed to confirm link sent to the other email") {
    // A provider redirect can carry first-link guidance without a session/code.
    // It is only pending UI guidance; it grants no rights or completed event.
    return emailChangeResult("pending");
  }
  const invalidLink = (unavailable = false) => {
    const resultUrl = new URL(requestedRecovery ? "/auth/recovery" : "/login", origin);
    if (requestedRecovery) resultUrl.searchParams.set("status", unavailable ? "unavailable" : "invalid");
    else resultUrl.searchParams.set("error", "The link is invalid or has expired.");
    const response = NextResponse.redirect(resultUrl);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  // Provider error redirects carry no usable recovery code. Preserve any
  // existing login and show the result instead of starting an exchange.
  if (!isEmailChange && requestedRecovery && (url.searchParams.has("error") || url.searchParams.has("error_code"))) return invalidLink();

  try {
    const mutation = await createMutationClient();
    const supabase = mutation.client;
    const result = code ? await supabase.auth.exchangeCodeForSession(code) :
      tokenHash && type ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type }) : null;
    if (!result || result.error) {
      return isEmailChange ? emailChangeResult(code ? "session-error" : "invalid") : invalidLink();
    }
    if (isEmailChange) {
      const user = result.data.user;
      // Secure email changes return no identity after the first required link.
      // Unknown/malformed replies and a still-pending new_email never complete.
      if (!user?.id || !user.email || user.new_email) return emailChangeResult("pending");
      if (result.data.session) mutation.assertCookieWrites();
      // Phase 6's actual email transition invalidates account sessions and emits
      // the completed event. The callback only clears this browser's app cookie.
      await clearLoginCookie();
      return emailChangeResult("complete");
    }
    mutation.assertCookieWrites();
    await clearLoginCookie();
    const recovery = requestedRecovery && await createRecoverySession(supabase, type === "recovery" && Boolean(tokenHash) && !code);
    if (requestedRecovery && !recovery) return invalidLink();
    const response = NextResponse.redirect(new URL(recovery ? "/reset-password" : "/login", origin));
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    if (isEmailChange) return emailChangeResult("session-error");
    if (requestedRecovery) return invalidLink(true);
    return new NextResponse("Authentication is temporarily unavailable. Please try again.", {
      status: 503, headers: { "Cache-Control": "no-store" },
    });
  }
}
