import { authJson, authMutation } from "@/lib/auth/http";
import { challengeAction, challengeDetails } from "@/lib/auth/login-actions";

export async function POST(request: Request) {
  return authMutation(request, () => challengeAction(request, "verify"));
}

export async function GET() {
  try { return await challengeDetails(); }
  catch {
    return authJson({ error: "Verification is temporarily unavailable.", code: "AUTH_UNAVAILABLE" }, { status: 503 });
  }
}
