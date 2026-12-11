import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// A checked-in template does not configure a hosted Supabase project by itself.
export async function loginEmailConfiguration() {
  const template = await readFile(new URL("../supabase/templates/magic-link.html", import.meta.url), "utf8");
  const policy = await readFile(new URL("../lib/auth/session-policy.ts", import.meta.url), "utf8");
  const length = Number(policy.match(/export const CODE_LENGTH = (\d+);/)?.[1]);
  if (!Number.isInteger(length) || length < 6 || length > 10 ||
      !/\{\{\s*\.Token\s*\}\}/.test(template) ||
      /\.(?:ConfirmationURL|TokenHash|SiteURL|RedirectTo)\b|<a\b/i.test(template)) {
    throw new Error("The login email must contain a code and no sign-in links, with a valid CODE_LENGTH.");
  }
  return {
    mailer_subjects_magic_link: "Your Roofing Operations verification code",
    mailer_templates_magic_link_content: template,
    mailer_otp_length: length,
  };
}

export async function recoveryEmailConfiguration() {
  const template = await readFile(new URL("../supabase/templates/recovery.html", import.meta.url), "utf8");
  // Keep Supabase's generated verification URL, including the requested PKCE callback.
  if (!/href="\{\{\s*\.ConfirmationURL\s*\}\}"/.test(template) ||
      /\.(?:TokenHash|SiteURL|RedirectTo)\b/.test(template) ||
      !template.includes("This link expires in 15 minutes and can only be used once.")) {
    throw new Error("The recovery email must use the generated ConfirmationURL and state the 15-minute expiry.");
  }
  return {
    mailer_subjects_recovery: "Reset your Roofing Operations password",
    mailer_templates_recovery_content: template,
    // Supabase shares this expiry across email OTPs and authentication links.
    mailer_otp_exp: 15 * 60,
  };
}

export async function emailChangeConfiguration() {
  const confirmation = await readFile(new URL("../supabase/templates/email-change.html", import.meta.url), "utf8");
  const notification = await readFile(new URL("../supabase/templates/email-changed-notification.html", import.meta.url), "utf8");
  if (!/href="\{\{\s*\.ConfirmationURL\s*\}\}"/.test(confirmation) ||
      !confirmation.includes("{{ .NewEmail }}") ||
      !confirmation.includes("This link expires in 15 minutes and can only be used once.") ||
      !notification.includes("{{ .OldEmail }}") || !notification.includes("{{ .Email }}") ||
      /\.(?:ConfirmationURL|Token|TokenHash|NewEmail)\b|<a\b/i.test(notification)) {
    throw new Error("Email change templates must use the generated confirmation link and correct addresses, with no action link in the security notice.");
  }
  return {
    mailer_subjects_email_change: "Confirm your new Roofing Operations email address",
    mailer_templates_email_change_content: confirmation,
    mailer_notifications_email_changed_enabled: true,
    mailer_subjects_email_changed_notification: "Your Roofing Operations sign-in email has changed",
    mailer_templates_email_changed_notification_content: notification,
  };
}

/** @param {Record<string, unknown>} actual @param {Record<string, unknown>} expected */
export function configurationDifferences(actual, expected) {
  return Object.entries(expected).filter(([key, value]) => actual[key] !== value).map(([key]) => key);
}

/** @param {string[]} args @param {Record<string, string | undefined>} environment */
export async function configureLoginEmail(args = process.argv.slice(2), environment = process.env) {
  const projectArg = args.find((arg) => arg.startsWith("--project-ref="));
  if (!projectArg || args.some((arg) => arg !== projectArg && arg !== "--apply" && arg !== "--recovery-only" && arg !== "--email-change-only") ||
      (args.includes("--recovery-only") && args.includes("--email-change-only"))) {
    throw new Error("Usage: node scripts/configure-login-email.mjs --project-ref=<project-ref> [--recovery-only | --email-change-only] [--apply]");
  }
  const projectRef = projectArg.slice("--project-ref=".length);
  if (!/^[a-z]{20}$/.test(projectRef)) throw new Error("Invalid Supabase project reference.");
  const configuredUrl = environment.NEXT_PUBLIC_SUPABASE_URL ?? environment["\uFEFFNEXT_PUBLIC_SUPABASE_URL"];
  if (configuredUrl && new URL(configuredUrl).hostname !== `${projectRef}.supabase.co`) {
    throw new Error("Project reference does not match NEXT_PUBLIC_SUPABASE_URL.");
  }
  const token = environment.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is required (a Management API token, not an Auth secret key).");
  const endpoint = `https://api.supabase.com/v1/projects/${projectRef}/config/auth`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  async function readConfig() {
    const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Could not read Auth settings (HTTP ${response.status}).`);
    return response.json();
  }
  const recoveryOnly = args.includes("--recovery-only");
  const emailChangeOnly = args.includes("--email-change-only");
  const expected = emailChangeOnly ? await emailChangeConfiguration() : recoveryOnly ? await recoveryEmailConfiguration() : await loginEmailConfiguration();
  const description = emailChangeOnly ? "Email change confirmation and security notice" : recoveryOnly ? "Password reset email" : "Code email";
  const actual = await readConfig();
  // Wording promises one confirmation in the new inbox and a 15-minute link.
  // Refuse inconsistent settings rather than changing the project's Auth policy.
  if (emailChangeOnly && (actual.mailer_otp_exp !== 900 || actual.mailer_secure_email_change_enabled !== false)) {
    throw new Error("Email change templates require a 900-second expiry and confirmation only in the new inbox. Review the hosted Auth policy before applying.");
  }
  const differences = configurationDifferences(actual, expected);
  if (!differences.length) {
    console.log(`${description} matches the repository.`);
    return;
  }
  if (!args.includes("--apply")) {
    console.error(`Auth configuration mismatch: ${differences.join(", ")}.`);
    process.exitCode = 1;
    return;
  }
  const directory = await mkdtemp(join(tmpdir(), "roofing-login-email-"));
  const backupPath = join(directory, `${projectRef}.json`);
  await writeFile(backupPath, JSON.stringify(Object.fromEntries(
    Object.keys(expected).map((key) => [key, actual[key]]),
  ), null, 2), { mode: 0o600 });
  console.log(`Previous ${description.toLowerCase()} settings saved to ${backupPath}`);
  const response = await fetch(endpoint, {
    method: "PATCH", headers, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify(expected),
  });
  if (!response.ok) throw new Error(`Could not update the ${description.toLowerCase()} template (HTTP ${response.status}).`);
  if (configurationDifferences(await readConfig(), expected).length) {
    throw new Error("Auth settings did not match after the update. Inspect the hosted configuration before retrying.");
  }
  console.log(`${description} settings applied and verified.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  configureLoginEmail().catch((error) => {
    // Do not print request objects, tokens, or provider error bodies.
    console.error(error instanceof Error ? error.message : "Could not configure the code email.");
    process.exitCode = 1;
  });
}
