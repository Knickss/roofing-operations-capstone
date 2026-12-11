"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { isStrongPassword } from "@/lib/auth/policy";
import { PasswordInput } from "@/components/password-input";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<{ message: string; requestNewLink: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError(null);

    if (!isStrongPassword(password)) {
      setError({ message: "Use at least 8 characters with a letter, number, and symbol.", requestNewLink: false });
      return;
    }
    if (password !== confirmation) {
      setError({ message: "The passwords do not match.", requestNewLink: false });
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, confirmPassword: confirmation }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError({ message: result.error ?? "Unable to update your password. Please try again.", requestNewLink: result.requestNewLink === true });
        return;
      }
      router.replace("/login?status=password-reset");
      router.refresh();
    } catch {
      setError({ message: "The password update result could not be confirmed. Try signing in with your new password, or request a new recovery email.", requestNewLink: true });
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Choose a new password"
      description="Use at least 8 characters with a letter, number, and symbol."
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="password">New password</Label>
          <div className="relative">
            <LockKeyhole aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-ink-faint" />
            <PasswordInput
              id="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="pl-9"
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirmation">Confirm new password</Label>
          <div className="relative">
            <LockKeyhole aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-ink-faint" />
            <PasswordInput
              id="confirmation"
              autoComplete="new-password"
              required
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              className="pl-9"
            />
          </div>
        </div>
        {error ? (
          <div role="alert" className="space-y-2 rounded-md bg-brand-soft p-3 text-sm text-brand-text">
            <p>{error.message}</p>
            {error.requestNewLink ? <Link href="/forgot-password" className="font-medium underline underline-offset-4">Request a new reset link</Link> : null}
          </div>
        ) : null}
        <Button
          type="submit"
          disabled={loading}
          variant="brand" className="w-full"
        >
          {loading ? "Saving..." : "Save password"}
        </Button>
      </form>
    </AuthShell>
  );
}
