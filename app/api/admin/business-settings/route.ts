import { isAuthError, requireApiUser } from "@/lib/auth";
import { authJson, requireSameOrigin } from "@/lib/auth/http";
import { requireSecurityActor } from "@/lib/auth/security-audit";
import { BusinessSettingsError, parseBusinessSettings } from "@/lib/business-settings/input";
import { readBusinessSettings, saveBusinessSettings } from "@/lib/business-settings/server";

export async function GET() {
  const user = await requireApiUser("ADMIN");
  if (isAuthError(user)) return user;
  try { return authJson({ settings: await readBusinessSettings() }); }
  catch { return authJson({ error: "Business settings are temporarily unavailable." }, { status: 503 }); }
}

export async function PUT(request: Request) {
  const originDenied = requireSameOrigin(request);
  if (originDenied) return originDenied;
  const user = await requireSecurityActor("ADMIN", "MANAGE_BUSINESS_SETTINGS", request);
  if (isAuthError(user)) return user;
  try {
    // Bounded even when Content-Length is missing or untrusted.
    const reader = request.body?.getReader();
    if (!reader) throw new BusinessSettingsError("Use a JSON settings object.");
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 350_000) { await reader.cancel(); throw new BusinessSettingsError("The settings request is too large.", 413); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new BusinessSettingsError("Use a valid JSON settings object."); }
    const { values, expectedVersion } = parseBusinessSettings(body);
    const settings = await saveBusinessSettings(user.id, values, expectedVersion);
    return authJson({ settings });
  } catch (error) {
    if (error instanceof BusinessSettingsError) return authJson({ error: error.message, field: error.field }, { status: error.status });
    console.error("[settings] Business settings could not be saved.");
    return authJson({ error: "Unable to save business settings. Please try again." }, { status: 503 });
  }
}
