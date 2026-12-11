import { authJson } from "@/lib/auth/http";
import { isAuthError, requireApiUser } from "@/lib/auth";

export async function GET() {
  const user = await requireApiUser();
  if (isAuthError(user)) return user;

  return authJson({ user });
}
