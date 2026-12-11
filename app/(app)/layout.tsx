import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { requirePageUser, getCurrentUserPreferences } from "@/lib/auth";
import { UserPreferencesProvider } from "@/components/user-preferences-provider";
import { readBusinessRules } from "@/lib/business-settings/server";
import { BusinessRulesProvider } from "@/components/business-rules-provider";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const currentUser = await requirePageUser();
  const [rules, preferences] = await Promise.all([readBusinessRules().catch(() => null), getCurrentUserPreferences()]);

  return <UserPreferencesProvider key={currentUser.id} initialPreferences={preferences}><BusinessRulesProvider rules={rules}><AppShell currentUser={currentUser}>{children}</AppShell></BusinessRulesProvider></UserPreferencesProvider>;
}
