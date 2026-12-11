export const RECOVERY_REQUEST_MESSAGE =
  "If an account is associated with this email address, you'll receive a password reset link. Check your inbox and spam folder.";

export const RECOVERY_BROWSER_MESSAGE =
  "Open the newest link in the browser you used to request it.";

export const RECOVERY_INVALID_MESSAGE =
  "This password reset link is invalid or has already been used.";

export type AuthLinkFeedback = {
  message: string;
  recovery: boolean;
  success: boolean;
};

// URL values select fixed guidance only; provider descriptions are untrusted.
export function authLinkFeedback(params: URLSearchParams): AuthLinkFeedback | null {
  if (params.get("recovery") === "unavailable") {
    return { message: "Password recovery is temporarily unavailable. Try again, or request a new reset link.", recovery: true, success: false };
  }
  if (params.get("recovery") === "invalid" || params.get("error_code") === "otp_expired") {
    return { message: RECOVERY_INVALID_MESSAGE, recovery: true, success: false };
  }
  if (params.has("error") || params.has("error_code")) {
    const passwordRequired = params.get("error") === "Sign in with your password, then enter the verification code in the same browser.";
    return { message: passwordRequired
      ? "Sign in with your password, then enter the verification code in the same browser."
      : "This link is invalid or has expired. Try signing in, or request a new password reset link.", recovery: !passwordRequired, success: false };
  }
  if (params.get("status") === "password-reset") {
    return { message: "Your password has been updated. Sign in with your new password.", recovery: false, success: true };
  }
  return null;
}
