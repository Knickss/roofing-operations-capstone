"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LockKeyhole, Mail } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useRouter } from "next/navigation";
import { authLinkFeedback, type AuthLinkFeedback } from "@/lib/auth/recovery-messages";
import { cooldownSeconds, cooldownTime } from "@/lib/auth/cooldown-display";

function subscribeToAuthFragment(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

function authFragment() { return window.location.hash; }
function serverAuthFragment() { return ""; }

const DISABLED_ACCOUNT_MESSAGE =
  "This account is deactivated. Contact your administrator for access.";

export default function LoginForm({
  initiallyDisabled,
  initialFeedback,
}: {
  initiallyDisabled: boolean;
  initialFeedback: AuthLinkFeedback | null;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState(
    initiallyDisabled ? DISABLED_ACCOUNT_MESSAGE : "",
  );
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState<{ email: string; retryAt: number; offset: number } | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);
  const remaining = cooldown && cooldown.email === email.trim().toLowerCase() ?
    cooldownSeconds(cooldown.retryAt, now + cooldown.offset) : 0;
  // Provider errors may arrive in a URL fragment, which the server cannot read.
  const fragment = useSyncExternalStore(subscribeToAuthFragment, authFragment, serverAuthFragment);
  const feedback = initialFeedback ?? authLinkFeedback(new URLSearchParams(fragment.slice(1)));

  useEffect(() => {
    function clearCredentials() {
      setEmail("");
      setPassword("");
      setRememberMe(false);
      formRef.current?.reset();
    }

    function clearRestoredCredentials(event: PageTransitionEvent) {
      if (event.persisted) clearCredentials();
    }

    formRef.current?.reset();
    window.addEventListener("pagehide", clearCredentials);
    window.addEventListener("pageshow", clearRestoredCredentials);
    return () => {
      window.removeEventListener("pagehide", clearCredentials);
      window.removeEventListener("pageshow", clearRestoredCredentials);
    };
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || remaining > 0) return;
    setLoading(true);
    setError("");
    setCooldown(null);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, rememberMe, next: new URLSearchParams(window.location.search).get("next") }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (["PASSWORD_COOLDOWN", "ATTEMPT_LIMIT"].includes(result.code) && typeof result.retryAt === "number") {
          const observedAt = Date.now();
          setNow(observedAt);
          setCooldown({ email: email.trim().toLowerCase(), retryAt: result.retryAt,
            offset: typeof result.serverNow === "number" ? result.serverNow - observedAt : 0 });
        }
        setError(result.error ?? "Unable to sign in. Please try again.");
        return;
      }
      setEmail("");
      setPassword("");
      setRememberMe(false);
      formRef.current?.reset();
      router.replace(result.destination);
      router.refresh();
    } catch {
      setError("Unable to sign in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      description="Use the account provided by your administrator."
    >
      {feedback ? (
        <div role={feedback.success ? "status" : "alert"} className={`mb-5 space-y-2 rounded-md p-3 text-sm ${feedback.success ? "bg-success-soft text-success-strong" : "bg-brand-soft text-brand-text"}`}>
          <p>{feedback.message}</p>
          {feedback.recovery ? <Link href="/forgot-password" className="font-medium underline underline-offset-4">Request a new reset link</Link> : null}
        </div>
      ) : null}
      <form ref={formRef} onSubmit={handleSubmit} autoComplete="off" className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="email">Email address</Label>
          <div className="relative">
            <Mail className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
            <Input
              id="email"
              type="email"
              autoComplete="off"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="pl-9"
            />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-sm font-medium text-brand-text hover:text-brand-emphasis"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-ink-label" />
            {/* Request no saved-password prefill; password managers may override this hint. */}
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
        <div className="flex items-start gap-3">
          <Checkbox id="remember-me" checked={rememberMe} onCheckedChange={(checked) => setRememberMe(checked === true)} />
          <div className="space-y-1">
            <Label htmlFor="remember-me">Remember me</Label>
            <p className="text-xs text-ink-faint">Stay signed in on this browser for up to 30 days.</p>
          </div>
        </div>
        {remaining > 0 ? <p role="status" className="rounded-md bg-brand-soft p-3 text-sm text-brand-text">
          Too many unsuccessful sign-in attempts. Try again in {cooldownTime(remaining)}.
        </p> : error && !cooldown ? (
          <p role="alert" className="rounded-md bg-brand-soft p-3 text-sm text-brand-text">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={loading || remaining > 0} variant="brand" className="w-full">
          {loading ? "Signing in…" : remaining > 0 ? `Try again in ${cooldownTime(remaining)}` : "Sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}
