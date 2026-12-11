import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({ currentUser: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: fixtures.currentUser }));
vi.mock("@/components/auth-shell", () => ({
  AuthShell: ({ title, description, children }: { title: string; description?: string; children: ReactNode }) => (
    <section><h1>{title}</h1><p>{description}</p>{children}</section>
  ),
}));

import RecoveryResultPage from "./page";

beforeEach(() => { vi.resetAllMocks(); fixtures.currentUser.mockResolvedValue(null); });

it("shows the used-link explanation and an explicit return action when already signed in", async () => {
  fixtures.currentUser.mockResolvedValue({ isActive: true });
  const html = renderToStaticMarkup(await RecoveryResultPage({ searchParams: Promise.resolve({ status: "invalid" }) }));
  expect(html).toContain("This password reset link is invalid or has already been used.");
  expect(html).toContain('href="/forgot-password"');
  expect(html).toContain("Return to the app");
  expect(html).not.toContain("Back to sign in");
});

it("does not treat a forged result status as successful recovery", async () => {
  const html = renderToStaticMarkup(await RecoveryResultPage({ searchParams: Promise.resolve({ status: "complete" }) }));
  expect(html).toContain("Reset link unavailable");
  expect(html).toContain("Back to sign in");
});

it("keeps unavailable recovery guidance visible when reading the session fails", async () => {
  fixtures.currentUser.mockRejectedValue(new Error("Session database unavailable"));
  const html = renderToStaticMarkup(await RecoveryResultPage({ searchParams: Promise.resolve({ status: "unavailable" }) }));
  expect(html).toContain("Password recovery is temporarily unavailable.");
  expect(html).toContain("Request a new reset link");
});
