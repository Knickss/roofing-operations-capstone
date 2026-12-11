import { isAuthError, requireApiUser, getCurrentUserPreferences } from "@/lib/auth";
import { authJson, requireSameOrigin } from "@/lib/auth/http";
import { createMutationClient } from "@/lib/supabase/server";
import { parsePreferencePatch, PreferenceValidationError, PREFERENCES_METADATA_KEY, resolveUserPreferences } from "@/lib/user-preferences";

export async function GET() {
  const user = await requireApiUser();
  if (isAuthError(user)) return user;
  return authJson({ preferences: await getCurrentUserPreferences() });
}

export async function PATCH(request: Request) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const user = await requireApiUser();
  if (isAuthError(user)) return user;
  try {
    const patch = parsePreferencePatch(await request.json().catch(() => null));
    // The authenticated provider client can update only its own user. No actor ID
    // or authorization fields can be supplied in the request.
    const mutation = await createMutationClient();
    const current = await mutation.client.auth.getUser();
    if (current.error || current.data.user?.id !== user.id) return authJson({ error: "Your account could not be verified." }, { status: 401 });
    const preferences = { ...resolveUserPreferences(current.data.user.user_metadata), ...patch };
    const result = await mutation.client.auth.updateUser({ data: { [PREFERENCES_METADATA_KEY]: preferences } });
    if (result.error || result.data.user?.id !== user.id) throw new Error("Preference update unavailable.");
    mutation.assertCookieWrites();
    return authJson({ preferences: resolveUserPreferences(result.data.user.user_metadata) });
  } catch (error) {
    if (error instanceof PreferenceValidationError) return authJson({ error: error.message, field: error.field }, { status: 400 });
    return authJson({ error: "Your preferences could not be confirmed. Reload settings to check before trying again." }, { status: 503 });
  }
}
