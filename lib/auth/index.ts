import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getLoginState, type LoginState } from "@/lib/auth/login-session";
import { authJson } from "@/lib/auth/http";
import { hasRequiredRole, type Role } from "@/lib/auth/policy";
import { resolveUserPreferences } from "@/lib/user-preferences";

export type AppRole = Role;
export type AuthenticatedUser = {
  id: string; email: string; displayName: string | null; role: AppRole;
  isActive: boolean; createdAt: Date; updatedAt: Date;
};

const currentState = cache(getLoginState);

export const getCurrentUserPreferences = cache(async () => {
  const state = await currentState();
  return resolveUserPreferences(state.status === "complete" || state.status === "legacy" ? state.user.user_metadata : null);
});

function appUser(state: LoginState): AuthenticatedUser | null {
  if (state.status !== "complete" && state.status !== "legacy" && state.status !== "disabled") return null;
  return {
    id: state.user.id, email: state.user.email!, displayName: state.profile.displayName,
    role: state.profile.role, isActive: state.profile.isActive,
    createdAt: state.profile.createdAt, updatedAt: state.profile.updatedAt,
  };
}

export const getCurrentUser = cache(async () => appUser(await currentState()));

export async function requirePageUser() {
  const state = await currentState();
  if (state.status === "pending") redirect("/verify-code");
  if (state.status === "disabled") redirect("/auth/disabled");
  const user = appUser(state);
  if (!user) redirect("/login");
  return user;
}

export async function requireAdminPage() {
  const user = await requirePageUser();
  if (!hasRequiredRole(user.role, "ADMIN")) redirect("/");
  return user;
}

export async function requireApiUser(requiredRole?: AppRole) {
  let state: LoginState;
  try { state = await currentState(); }
  catch { return authJson({ error: "Authentication is temporarily unavailable." }, { status: 503 }); }
  if (state.status === "pending") return authJson({
    error: "Complete email verification before continuing.", code: "VERIFICATION_REQUIRED",
  }, { status: 403 });
  if (state.status === "disabled") return authJson({
    error: "This account is deactivated. Contact your administrator.", code: "ACCOUNT_DEACTIVATED",
  }, { status: 403 });
  const user = appUser(state);
  if (!user) return authJson({ error: "Authentication required." }, { status: 401 });
  if (!hasRequiredRole(user.role, requiredRole)) return authJson({ error: "Administrator access required." }, { status: 403 });
  return user;
}

export function isAuthError(value: AuthenticatedUser | NextResponse): value is NextResponse {
  return value instanceof NextResponse;
}
