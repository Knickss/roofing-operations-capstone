import { describe, expect, it, vi } from "vitest";
import { configureAuthAudit } from "./configure-auth-audit.mjs";

const project = "abcdefghijklmnopqrst";
const args = [`--project-ref=${project}`];
const environment = { SUPABASE_ACCESS_TOKEN: "private-management-token", NEXT_PUBLIC_SUPABASE_URL: `https://${project}.supabase.co` };
const setting = (disabled: unknown) => Response.json({ audit_log_disable_postgres: disabled,
  jwt_secret: "never-output-this", mailer_templates_recovery_content: "private-template" });

describe("native Auth database audit configuration", () => {
  it("only reads by default and reports the exact required change without exposing config or credentials", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(setting(true));
    const result = await configureAuthAudit(args, environment, request);
    expect(result).toMatchObject({ projectRef: project, databaseStorageEnabled: false, changed: false,
      requiredConfiguration: { audit_log_disable_postgres: false } });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    expect(request.mock.calls[0][1]?.method).toBeUndefined();
    expect(JSON.stringify(result)).not.toMatch(/private-|never-output|jwt_secret|recovery_content/);
  });

  it("applies only the audit storage setting and reads back the actual result", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(setting(true))
      .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(setting(false));
    expect(await configureAuthAudit([...args, "--apply"], environment, request))
      .toMatchObject({ databaseStorageEnabled: true, changed: true });
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[1][1]).toMatchObject({ method: "PATCH", redirect: "error",
      body: '{"audit_log_disable_postgres":false}' });
  });

  it("avoids writes when database storage is already enabled", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(setting(false));
    expect(await configureAuthAudit([...args, "--apply"], environment, request))
      .toMatchObject({ databaseStorageEnabled: true, changed: false });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([{}, { audit_log_disable_postgres: null }, { audit_log_disable_postgres: "false" }])(
    "does not infer enabled storage from an unavailable setting: %j", async (body) => {
      const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body));
      await expect(configureAuthAudit([...args, "--apply"], environment, request)).rejects.toThrow("boolean");
      expect(request).toHaveBeenCalledTimes(1);
    });

  it("rejects a different project before any request", async () => {
    const request = vi.fn<typeof fetch>();
    await expect(configureAuthAudit(args, { ...environment, NEXT_PUBLIC_SUPABASE_URL: "https://different.supabase.co" }, request))
      .rejects.toThrow("does not match");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([[...args, "--apply", "--apply"], [...args, args[0]], [...args, "--unknown"], ["--project-ref=invalid"]])(
    "rejects ambiguous or invalid arguments: %j", async (...invalidArgs: string[]) => {
      const request = vi.fn<typeof fetch>();
      await expect(configureAuthAudit(invalidArgs, environment, request)).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
    });

  it("keeps the release check failed when the provider does not persist the requested setting", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(setting(true))
      .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(setting(true));
    await expect(configureAuthAudit([...args, "--apply"], environment, request)).rejects.toThrow("remains disabled");
  });

  it("does not print provider error bodies or retry an uncertain configuration change", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(setting(true))
      .mockResolvedValueOnce(new Response("private-provider-body", { status: 500 }));
    await expect(configureAuthAudit([...args, "--apply"], environment, request)).rejects.toThrow("HTTP 500");
    expect(request).toHaveBeenCalledTimes(2);
  });
});
