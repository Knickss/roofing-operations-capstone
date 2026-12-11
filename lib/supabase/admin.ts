import "server-only";

import { createClient, type User } from "@supabase/supabase-js";
import {
  getSupabasePublicConfig,
  getSupabaseSecretKey,
} from "@/lib/supabase/config";

export type AuthIdentity = {
  id: string;
  email: string | null;
  lastSignInAt: Date | null;
  createdAt: Date;
};

export function createAdminClient() {
  const { url } = getSupabasePublicConfig();

  return createClient(url, getSupabaseSecretKey(), {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function toAuthIdentity(user: User): AuthIdentity {
  return {
    id: user.id,
    email: user.email ?? null,
    lastSignInAt: user.last_sign_in_at ? new Date(user.last_sign_in_at) : null,
    createdAt: new Date(user.created_at),
  };
}

export async function listAuthIdentities(perPage = 1000): Promise<AuthIdentity[]> {
  const admin = createAdminClient();
  const pageSize = Math.min(Math.max(Math.floor(perPage), 1), 1000);
  const identities: AuthIdentity[] = [];
  let page = 1;

  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: pageSize,
    });

    if (error) throw error;

    identities.push(...data.users.map(toAuthIdentity));
    if (data.users.length < pageSize) break;
    page += 1;
  }

  return identities
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function findAuthIdentityByEmail(
  email: string,
): Promise<AuthIdentity | null> {
  const identities = await listAuthIdentities(1000);
  const normalized = email.trim().toLowerCase();
  return (
    identities.find(
      (identity) => identity.email?.toLowerCase() === normalized,
    ) ?? null
  );
}

export async function getAuthIdentityById(
  id: string,
): Promise<AuthIdentity | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(id);

  if (error?.status === 404 || error?.code === "user_not_found") {
    return null;
  }
  if (error) throw error;
  if (!data.user) return null;

  return toAuthIdentity(data.user);
}

export async function setAuthIdentityBanned(id: string, banned: boolean) {
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(id, {
    ban_duration: banned ? "876000h" : "none",
  });
  return error;
}
