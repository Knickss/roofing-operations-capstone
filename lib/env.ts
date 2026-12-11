const REQUIRED_PUBLIC_ENV = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
] as const;

export function getMissingEnvVars(vars: readonly string[]) {
  return vars.filter((name) => !process.env[name]?.trim());
}

export function assertPublicEnv() {
  const missing = getMissingEnvVars(REQUIRED_PUBLIC_ENV);

  if (missing.length === 0) {
    return;
  }

  throw new Error(
    `Missing required environment variables: ${missing.join(", ")}. Copy .env.example to .env for local development, or add them in Vercel project settings.`,
  );
}
