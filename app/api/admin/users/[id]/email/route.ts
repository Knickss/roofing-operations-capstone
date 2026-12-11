import { isAuthError } from "@/lib/auth";
import { accountActor, accountDeniedResponse, requireAccountActor } from "@/lib/auth/account-audit";

// Preserve a clear response for older clients without bypassing the user's
// Supabase email-confirmation flow through the Admin API.
export async function PATCH() {
  const actor = await requireAccountActor("ADMIN", "MANAGE_ACCOUNT");
  if (isAuthError(actor)) return actor;

  return accountDeniedResponse(accountActor(actor), "MANAGE_ACCOUNT", "Users must change their own email in Account settings and confirm the change through Supabase.");
}
