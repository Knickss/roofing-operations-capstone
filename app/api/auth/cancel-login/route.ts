import { authMutation } from "@/lib/auth/http";
import { cancelPendingLogin } from "@/lib/auth/login-actions";

export async function POST(request: Request) {
  return authMutation(request, () => cancelPendingLogin(request));
}
