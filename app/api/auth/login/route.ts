import { authMutation } from "@/lib/auth/http";
import { passwordLogin } from "@/lib/auth/login-actions";

export async function POST(request: Request) {
  return authMutation(request, () => passwordLogin(request));
}
