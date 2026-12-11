import { pathToFileURL } from "node:url";

export const AUTH_AUDIT_CONFIGURATION = { audit_log_disable_postgres: false } as const;

export async function configureAuthAudit(
  args: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
  request: typeof fetch = fetch,
) {
  const projectArgs = args.filter((arg) => arg.startsWith("--project-ref="));
  if (projectArgs.length !== 1 || args.filter((arg) => arg === "--apply").length > 1 ||
    args.some((arg) => arg !== projectArgs[0] && arg !== "--apply")) {
    throw new Error("Usage: node scripts/configure-auth-audit.mts --project-ref=<project-ref> [--apply]");
  }
  const projectRef = projectArgs[0].slice("--project-ref=".length);
  if (!/^[a-z]{20}$/.test(projectRef)) throw new Error("Invalid Supabase project reference.");
  if (environment.NEXT_PUBLIC_SUPABASE_URL &&
    new URL(environment.NEXT_PUBLIC_SUPABASE_URL).hostname !== `${projectRef}.supabase.co`) {
    throw new Error("Project reference does not match NEXT_PUBLIC_SUPABASE_URL.");
  }
  const token = environment.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is required (a Management API token).");
  const endpoint = `https://api.supabase.com/v1/projects/${projectRef}/config/auth`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  async function readSetting() {
    const response = await request(endpoint, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Could not read Auth audit configuration (HTTP ${response.status}).`);
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("audit_log_disable_postgres" in body) ||
      typeof body.audit_log_disable_postgres !== "boolean") {
      throw new Error("Auth audit configuration did not contain a boolean storage setting.");
    }
    return body.audit_log_disable_postgres;
  }
  const disabled = await readSetting();
  const observation = { projectRef, observedAt: new Date().toISOString(), audit_log_disable_postgres: disabled };
  if (!disabled || !args.includes("--apply")) {
    return { ...observation, databaseStorageEnabled: !disabled, changed: false,
      requiredConfiguration: AUTH_AUDIT_CONFIGURATION };
  }
  // --apply is an explicit operational step, used only after hosted approval.
  // Patch just this setting; never reset SMTP, templates, OTPs or other Auth config.
  const response = await request(endpoint, { method: "PATCH", headers, redirect: "error",
    signal: AbortSignal.timeout(15_000), body: JSON.stringify(AUTH_AUDIT_CONFIGURATION) });
  if (!response.ok) throw new Error(`Could not enable Auth audit database storage (HTTP ${response.status}).`);
  if (await readSetting()) throw new Error("Auth audit database storage remains disabled after the update.");
  return { projectRef, observedAt: new Date().toISOString(), audit_log_disable_postgres: false,
    databaseStorageEnabled: true, changed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  configureAuthAudit(process.argv.slice(2), process.env).then((result) => {
    console.log(JSON.stringify(result));
    if (!result.databaseStorageEnabled) process.exitCode = 1;
  }).catch(() => {
    // Transport/provider diagnostics can contain credentials or raw config.
    console.error("Auth audit configuration could not be verified. Check the target, access and storage setting.");
    process.exitCode = 1;
  });
}
