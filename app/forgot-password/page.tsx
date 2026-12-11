"use client";

import Link from "next/link";
import { useState } from "react";
import { Mail } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RECOVERY_BROWSER_MESSAGE, RECOVERY_REQUEST_MESSAGE } from "@/lib/auth/recovery-messages";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!response.ok) { setError("The recovery request could not be submitted. Check the address and try again."); return; }
      setSubmitted(true);
    } catch { setError("The request result could not be confirmed. Check your inbox before submitting again."); }
    finally { setLoading(false); }
  }

  return (
    <AuthShell
      title={submitted ? "Check your email" : "Reset your password"}
      description={submitted ? undefined : "Enter your account email address to request a password reset link."}
    >
      {submitted ? (
        <div className="space-y-5">
          <p role="status" className="rounded-md bg-success-soft p-4 text-sm text-success-strong">
            {RECOVERY_REQUEST_MESSAGE}
          </p>
          <p className="text-sm text-ink-muted">{RECOVERY_BROWSER_MESSAGE}</p>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Return to sign in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="email">Email address</Label>
            <div className="relative">
              <Mail aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="pl-9"
              />
            </div>
          </div>
          {error ? <p role="alert" className="text-sm text-brand-text">{error}</p> : null}
          <Button
            type="submit"
            disabled={loading}
            variant="brand" className="w-full"
          >
            {loading ? "Sending..." : "Send reset link"}
          </Button>
          <Button asChild variant="ghost" className="w-full">
            <Link href="/login">Back to sign in</Link>
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
