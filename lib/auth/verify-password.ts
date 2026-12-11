import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

export type CurrentPasswordResult = {
  status: "ACCEPTED" | "INVALID_CREDENTIALS" | "THROTTLED" | "ACCOUNT_DISABLED" | "PROVIDER_UNAVAILABLE";
};

export function currentPasswordFailure(result: CurrentPasswordResult) {
  switch (result.status) {
    case "ACCEPTED": return null;
    case "INVALID_CREDENTIALS": return { status: 401, error: "Your current password is incorrect." };
    case "THROTTLED": return { status: 429, error: "Too many password checks. Please wait and try again." };
    case "ACCOUNT_DISABLED": return { status: 403, error: "This account is deactivated. Contact your administrator." };
    case "PROVIDER_UNAVAILABLE": return { status: 503, error: "Password verification is temporarily unavailable. Please try again." };
  }
}

export async function verifyCurrentPassword(
  userId: string,
  email: string,
  password: string,
): Promise<CurrentPasswordResult> {
  try {
    const { url, publishableKey } = getSupabasePublicConfig();
    const supabase = createClient(url, publishableKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
    });

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      if (error.status === 429 || error.code === "over_request_rate_limit") return { status: "THROTTLED" };
      if (error.code === "user_banned") return { status: "ACCOUNT_DISABLED" };
      if (error.code === "invalid_credentials") return { status: "INVALID_CREDENTIALS" };
      return { status: "PROVIDER_UNAVAILABLE" };
    }
    if (!data.user) return { status: "PROVIDER_UNAVAILABLE" };
    return { status: data.user.id === userId ? "ACCEPTED" : "INVALID_CREDENTIALS" };
  } catch {
    // Provider/configuration errors can contain credentials. Return only a code.
    return { status: "PROVIDER_UNAVAILABLE" };
  }
}
