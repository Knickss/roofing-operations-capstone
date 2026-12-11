import { authMutation } from "@/lib/auth/http";
import { challengeAction } from "@/lib/auth/login-actions";

export async function POST(request: Request) {
  return authMutation(request, () => challengeAction(request, "resend"));
}
