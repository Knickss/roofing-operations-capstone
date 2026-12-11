import { requirePageUser } from "@/lib/auth";
import { isAdministratorRole } from "@/lib/auth/policy";
import BusinessSettingsPage from "./business-settings-client";
import { readBusinessSettings } from "@/lib/business-settings/server";
import type { BusinessSettingsDto } from "@/lib/business-settings/types";

export default async function Page() {
  const user = await requirePageUser();
  const canManageBusiness = isAdministratorRole(user.role);
  let initialSettings: BusinessSettingsDto | null = null;
  let initialError: string | null = null;
  if (canManageBusiness) try {
    initialSettings = await readBusinessSettings();
  } catch {
    initialError = "Business settings are temporarily unavailable.";
  }
  return <BusinessSettingsPage canManageBusiness={canManageBusiness} initialSettings={initialSettings} initialError={initialError} />;
}
