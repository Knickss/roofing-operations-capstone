import { afterEach, describe, expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import { CODE_LENGTH } from "@/lib/auth/session-policy";
import { configurationDifferences, configureLoginEmail, emailChangeConfiguration, loginEmailConfiguration, recoveryEmailConfiguration } from "./configure-login-email.mjs";

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:fs/promises")>(),
  mkdtemp: vi.fn().mockResolvedValue("/temporary-login-email-backup"),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  process.exitCode = 0;
});

const projectRef = "abcdefghijklmnopqrst";
const environment = {
  NEXT_PUBLIC_SUPABASE_URL: `https://${projectRef}.supabase.co`,
  SUPABASE_ACCESS_TOKEN: "test-management-token",
};

describe("hosted login email configuration", () => {
  it("backs up and applies both email change templates and enables the old-address notice without changing Auth policy or SMTP", async () => {
    const expected = await emailChangeConfiguration();
    const previous = { ...expected, mailer_notifications_email_changed_enabled: false, mailer_templates_email_change_content: "Old confirmation", mailer_templates_email_changed_notification_content: "Old notice" };
    const policy = { mailer_otp_exp: 900, mailer_secure_email_change_enabled: false, smtp_sender_name: "Existing sender" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...previous, ...policy }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json({ ...expected, ...policy }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await configureLoginEmail([`--project-ref=${projectRef}`, "--email-change-only", "--apply"], environment);
    expect(writeFile).toHaveBeenLastCalledWith(expect.stringContaining(`${projectRef}.json`), JSON.stringify(previous, null, 2), { mode: 0o600 });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(expected);
    expect(expected.mailer_templates_email_change_content).toContain('href="{{ .ConfirmationURL }}"');
    expect(expected.mailer_templates_email_change_content).toContain("{{ .NewEmail }}");
    expect(expected.mailer_templates_email_changed_notification_content).toContain("{{ .OldEmail }}");
    expect(expected.mailer_templates_email_changed_notification_content).toContain("{{ .Email }}");
    expect(expected.mailer_templates_email_changed_notification_content).not.toMatch(/ConfirmationURL|NewEmail|<a\b/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    { mailer_otp_exp: 3600, mailer_secure_email_change_enabled: false },
    { mailer_otp_exp: 900, mailer_secure_email_change_enabled: true },
  ])("refuses email change wording that contradicts the hosted confirmation policy: %j", async (policy) => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(policy));
    vi.stubGlobal("fetch", fetchMock);
    await expect(configureLoginEmail([`--project-ref=${projectRef}`, "--email-change-only", "--apply"], environment))
      .rejects.toThrow("Review the hosted Auth policy before applying.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects conflicting template modes before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(configureLoginEmail([`--project-ref=${projectRef}`, "--email-change-only", "--recovery-only", "--apply"], environment))
      .rejects.toThrow("Usage:");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks the project even when the environment file has a leading BOM", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(configureLoginEmail(["--project-ref=zzzzzzzzzzzzzzzzzzzz", "--apply"], {
      "\uFEFFNEXT_PUBLIC_SUPABASE_URL": environment.NEXT_PUBLIC_SUPABASE_URL,
      SUPABASE_ACCESS_TOKEN: environment.SUPABASE_ACCESS_TOKEN,
    })).rejects.toThrow("Project reference does not match NEXT_PUBLIC_SUPABASE_URL.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("backs up and applies recovery email settings and the shared 15-minute expiry while preserving the PKCE link", async () => {
    const expected = await recoveryEmailConfiguration();
    expect(expected.mailer_templates_recovery_content).toContain('href="{{ .ConfirmationURL }}"');
    expect(expected.mailer_templates_recovery_content).toContain("This link expires in 15 minutes and can only be used once.");
    expect(expected.mailer_otp_exp).toBe(900);
    const previous = { mailer_subjects_recovery: "Reset password", mailer_templates_recovery_content: "Old email", mailer_otp_exp: 3600 };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ ...previous, mailer_otp_length: 6, smtp_sender_name: "Existing sender" }))
      .mockResolvedValueOnce(Response.json(expected))
      .mockResolvedValueOnce(Response.json(expected));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await configureLoginEmail([`--project-ref=${projectRef}`, "--recovery-only", "--apply"], environment);
    expect(writeFile).toHaveBeenLastCalledWith(expect.stringContaining(`${projectRef}.json`), JSON.stringify(previous, null, 2), { mode: 0o600 });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("uses a code-only template with validation matching the project's six-digit OTP", async () => {
    const expected = await loginEmailConfiguration();
    expect(expected.mailer_otp_length).toBe(CODE_LENGTH);
    expect(CODE_LENGTH).toBe(6);
    expect(expected.mailer_templates_magic_link_content).toContain(`Enter this ${CODE_LENGTH}-digit verification code`);
    expect(expected.mailer_templates_magic_link_content).not.toContain("8-digit");
    expect(expected.mailer_templates_magic_link_content).toContain("{{ .Token }}");
    expect(expected.mailer_templates_magic_link_content).not.toMatch(/ConfirmationURL|TokenHash|<a\b/i);
  });

  it("detects the old hosted link template and length mismatch before release", async () => {
    const expected = await loginEmailConfiguration();
    expect(configurationDifferences({
      mailer_subjects_magic_link: "Your sign-in link",
      mailer_templates_magic_link_content: '<a href="{{ .ConfirmationURL }}">Sign in</a>',
      mailer_otp_length: 8,
    }, expected)).toEqual(["mailer_subjects_magic_link", "mailer_templates_magic_link_content", "mailer_otp_length"]);
    expect(configurationDifferences(expected, expected)).toEqual([]);
  });

  it("backs up the old length and applies only the code email settings, then verifies them", async () => {
    const expected = await loginEmailConfiguration();
    const previous = { ...expected, mailer_otp_length: 8 };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(previous))
      .mockResolvedValueOnce(Response.json(expected))
      .mockResolvedValueOnce(Response.json(expected));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await configureLoginEmail([`--project-ref=${projectRef}`, "--apply"], environment);
    expect(writeFile).toHaveBeenLastCalledWith(
      expect.stringContaining(`${projectRef}.json`), JSON.stringify(previous, null, 2), { mode: 0o600 },
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [endpoint, options] = fetchMock.mock.calls[1];
    expect(endpoint).toBe(`https://api.supabase.com/v1/projects/${projectRef}/config/auth`);
    expect(options.method).toBe("PATCH");
    expect(JSON.parse(options.body)).toEqual(expected);
  });

  it("keeps a configuration check read-only and reports a length mismatch", async () => {
    const expected = await loginEmailConfiguration();
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ...expected, mailer_otp_length: 8 }));
    vi.stubGlobal("fetch", fetchMock);
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await configureLoginEmail([`--project-ref=${projectRef}`], environment);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(process.exitCode).toBe(1);
    expect(diagnostic).toHaveBeenCalledWith("Auth configuration mismatch: mailer_otp_length.");
  });

  it("rejects a target different from the application's Supabase project before any request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(configureLoginEmail(["--project-ref=zzzzzzzzzzzzzzzzzzzz", "--apply"], environment))
      .rejects.toThrow("Project reference does not match NEXT_PUBLIC_SUPABASE_URL.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a hosted setting that did not take effect after applying", async () => {
    const expected = await loginEmailConfiguration();
    const previous = { ...expected, mailer_otp_length: 8 };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(previous))
      .mockResolvedValueOnce(Response.json(expected))
      .mockResolvedValueOnce(Response.json(previous));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    await expect(configureLoginEmail([`--project-ref=${projectRef}`, "--apply"], environment))
      .rejects.toThrow("Auth settings did not match after the update.");
  });
});
