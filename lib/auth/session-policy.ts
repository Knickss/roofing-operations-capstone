export const LOGIN_COOKIE = "roofing-login";
export const CHALLENGE_MS = 10 * 60 * 1000;
export const SESSION_MS = 12 * 60 * 60 * 1000;
export const REMEMBERED_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
export const RESEND_MS = 60 * 1000;
export const MAX_CODE_FAILURES = 5;
export const MAX_PASSWORD_FAILURES = 5;
export const PASSWORD_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_COOLDOWN_MS = 5 * 60 * 1000;
export const CODE_SEND_WINDOW_MS = 15 * 60 * 1000;
export const MAX_ACCOUNT_CODE_SENDS = 5;
export const MAX_CHALLENGE_CODE_SENDS = 3;
// Match Authentication > Email > OTP length before releasing (see docs).
export const CODE_LENGTH = 6;

export function internalDestination(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 ||
      !value.startsWith("/") || value.startsWith("//") ||
      /[\\\s\u0000-\u001f\u007f]/.test(value)) return "/";
  try {
    const url = new URL(value, "https://internal.invalid");
    if (url.origin !== "https://internal.invalid" ||
        /^\/(?:api|auth|login|verify-code|forgot-password|reset-password)(?:\/|$)/.test(url.pathname)) return "/";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return "/"; }
}

export function loginCookieOptions(rememberMe: boolean, expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    ...(rememberMe ? { expires: expiresAt } : {}),
  };
}

export type IdentityClaims = {
  sub?: unknown;
  session_id?: unknown;
  amr?: unknown;
};

export function authenticationTime(claims: IdentityClaims, method: string) {
  if (!Array.isArray(claims.amr)) return null;
  const entry: unknown = claims.amr.find((item: unknown) =>
    typeof item === "object" && item !== null && "method" in item && item.method === method);
  if (typeof entry !== "object" || entry === null || !("timestamp" in entry) ||
      typeof entry.timestamp !== "number" || !Number.isFinite(entry.timestamp)) return null;
  return new Date(entry.timestamp * 1000);
}

export function legacyEmployeeAllowed(
  role: string, authVersion: number, claims: IdentityClaims, now = new Date(),
) {
  const rollout = process.env.AUTH_SESSION_ROLLOUT_AT;
  if (role !== "EMPLOYEE" || authVersion !== 0 || !rollout) return false;
  const rolloutAt = new Date(rollout).getTime();
  const passwordAt = authenticationTime(claims, "password")?.getTime();
  // A refreshed JWT's iat is not the password-login time.
  return Number.isFinite(rolloutAt) && now.getTime() >= rolloutAt &&
    now.getTime() < rolloutAt + SESSION_MS && passwordAt !== undefined &&
    passwordAt < rolloutAt && now.getTime() < passwordAt + SESSION_MS;
}
