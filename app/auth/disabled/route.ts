import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { clearLoginCookie, readIdentity, revokeAccountSessions } from "@/lib/auth/login-session";
import { requestOrigin } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const identity = await readIdentity(supabase);
  const profile = identity && await prisma.userProfile.findUnique({ where: { userId: identity.user.id } });
  const disabled = profile && !profile.isActive;
  // This redirect can be reached by a cross-site navigation. Only a confirmed
  // disabled account may trigger logout; active accounts retain their sessions.
  if (disabled && identity) {
    await revokeAccountSessions(identity.user.id);
    await supabase.auth.signOut();
    await clearLoginCookie();
  }
  const loginUrl = new URL(disabled ? "/login?disabled=1" : identity ? "/" : "/login", requestOrigin(request));
  const response = NextResponse.redirect(loginUrl);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
