import "server-only";
import { NextResponse } from "next/server";

export function authJson(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return NextResponse.json(body, { ...init, headers });
}

export function requestOrigin(request: Request) {
  const url = new URL(request.url);
  // Next.js can normalize local route-handler URLs to localhost even when the
  // browser uses 127.0.0.1 or a LAN address. Compare against the inbound Host;
  // browser requests cannot replace Host with an unrelated Origin.
  return new URL(`${url.protocol}//${request.headers.get("host") ?? url.host}`).origin;
}

export function requireSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (origin !== requestOrigin(request) ||
      (fetchSite !== null && fetchSite !== "same-origin")) {
    return authJson({ error: "A same-origin request is required." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json") &&
      request.headers.get("content-length") !== "0") {
    // Empty-body actions (logout/cancel/resend) need no content type.
    if (request.body !== null) return authJson({ error: "Use a JSON request." }, { status: 415 });
  }
  return null;
}

export async function authMutation(request: Request, action: () => Promise<NextResponse>) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  try { return await action(); }
  catch {
    // Never log thrown provider/database errors; they can contain credentials.
    console.error("[auth] Authentication operation unavailable.");
    return authJson({ error: "Sign-in is temporarily unavailable. Please try again.", code: "AUTH_UNAVAILABLE" }, { status: 503 });
  }
}
