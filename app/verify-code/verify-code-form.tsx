"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { AuthShell } from "@/components/auth-shell";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { CODE_LENGTH, MAX_CODE_FAILURES } from "@/lib/auth/session-policy";
import { cooldownSeconds, cooldownTime } from "@/lib/auth/cooldown-display";

type Challenge = { recipient: string; expiresAt: number; retryAt: number; deliveryFailed: boolean;
  sendsRemaining: number; remainingAttempts: number; serverNow: number };

export default function VerifyCodeForm() {
  const router = useRouter();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState<"verify" | "resend" | "cancel" | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [ended, setEnded] = useState(false);
  const [verificationRetryAt, setVerificationRetryAt] = useState(0);
  const [clockOffset, setClockOffset] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch("/api/auth/verify-code", { cache: "no-store" });
        const result = await response.json();
        if (!active) return;
        setNow(Date.now());
        if (typeof result.serverNow === "number") setClockOffset(result.serverNow - Date.now());
        if (result.code === "ATTEMPT_LIMIT") setVerificationRetryAt(result.retryAt ?? 0);
        if (result.destination) { router.replace(result.destination); router.refresh(); return; }
        if (!response.ok) {
          setError(result.error);
          setEnded(["CHALLENGE_EXPIRED", "ATTEMPT_LIMIT", "LOGIN_REQUIRED"].includes(result.code));
          return;
        }
        setChallenge(result);
        setNow(Date.now());
        if (result.deliveryFailed) setError("We could not send your code. Try Resend when the countdown ends.");
      } catch { if (active) setError("Unable to load verification. Reload and try again."); }
    }
    void load();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [router]);

  const remaining = challenge && now ? cooldownSeconds(challenge.retryAt, now + clockOffset) : 0;
  const verificationRemaining = verificationRetryAt && now ? cooldownSeconds(verificationRetryAt, now + clockOffset) : 0;
  const expired = ended || Boolean(challenge && now && challenge.expiresAt <= now + clockOffset);

  async function act(action: "verify" | "resend" | "cancel") {
    if (busy || (action !== "cancel" && expired) || (action === "resend" && (remaining > 0 || challenge?.sendsRemaining === 0))) return;
    setBusy(action); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/auth/${action === "verify" ? "verify-code" : action === "resend" ? "resend-code" : "cancel-login"}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        ...(action === "verify" ? { body: JSON.stringify({ code }) } : {}),
      });
      const result = await response.json();
      setNow(Date.now());
      if (typeof result.serverNow === "number") setClockOffset(result.serverNow - Date.now());
      if (result.code === "ATTEMPT_LIMIT") setVerificationRetryAt(result.retryAt ?? 0);
      setChallenge((current) => current ? { ...current,
        ...(action === "resend" && typeof result.retryAt === "number" ? { retryAt: result.retryAt, deliveryFailed: !result.delivered } : {}),
        ...(typeof result.sendsRemaining === "number" ? { sendsRemaining: result.sendsRemaining } : {}),
        ...(typeof result.remainingAttempts === "number" ? { remainingAttempts: result.remainingAttempts } : {}) } : current);
      if (!response.ok) {
        setError(result.error ?? "Verification failed. Please try again.");
        setEnded(["CHALLENGE_EXPIRED", "ATTEMPT_LIMIT", "LOGIN_REQUIRED"].includes(result.code));
        return;
      }
      if (action === "cancel" || result.destination) {
        router.replace(action === "cancel" ? "/login" : result.destination); router.refresh(); return;
      }
      setMessage("A new code was sent. Check your inbox and spam or junk folder.");
    } catch { setError("Unable to connect. Please try again."); }
    finally { setBusy(null); }
  }

  return (
    <AuthShell title="Verify your sign-in" description={challenge ? `Enter the code sent to ${challenge.recipient}.` : "Confirm your email to finish signing in."}>
      <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void act("verify"); }}>
        <p className="rounded-md bg-brand-soft p-4 text-sm leading-relaxed text-brand-text">
          {ended ? "This sign-in verification has ended. Return to sign in to continue." : "We sent a verification code to your email address. Check your inbox and spam or junk folder for the code."}
        </p>
        <div className="space-y-2">
          <Label htmlFor="verification-code">Verification code</Label>
          <InputOTP id="verification-code" inputMode="numeric" autoComplete="one-time-code"
            autoFocus required pattern={REGEXP_ONLY_DIGITS} minLength={CODE_LENGTH} maxLength={CODE_LENGTH}
            value={code} onChange={setCode} pasteTransformer={(pasted) => pasted.replace(/\s/g, "")}
            disabled={expired || !challenge || Boolean(busy)} aria-describedby="code-help"
            containerClassName="justify-center">
            <InputOTPGroup>
              {Array.from({ length: CODE_LENGTH }, (_, index) => (
                <InputOTPSlot key={index} index={index} className="h-10 w-7 sm:w-10" />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <p id="code-help" className="text-xs text-ink-faint">Paste the {CODE_LENGTH}-digit code. It expires 10 minutes after sign-in.</p>
        </div>
        <div aria-live="polite" aria-atomic="true" className="space-y-2">
          {verificationRemaining > 0 ? <p role="status" className="text-sm text-brand-text">Too many incorrect codes. Sign in again in {cooldownTime(verificationRemaining)}.</p> : error ? <p role="alert" className="text-sm text-brand-text">{error}</p> : null}
          {expired && verificationRemaining === 0 ? <p className="text-sm text-brand-text">Sign in again to start a new verification.</p> : null}
          {!expired && challenge && challenge.remainingAttempts < MAX_CODE_FAILURES ? <p className="text-sm text-ink-faint">{challenge.remainingAttempts} {challenge.remainingAttempts === 1 ? "attempt" : "attempts"} remaining.</p> : null}
          {!expired && challenge?.sendsRemaining === 0 ? <p className="text-sm text-ink-faint">No resends remaining. Use the latest code, or return to sign in.</p> : null}
          {message ? <p role="status" className="text-sm text-success-strong">{message}</p> : null}
        </div>
        <Button type="submit" variant="brand" className="w-full" disabled={Boolean(busy) || expired || !challenge || code.length !== CODE_LENGTH}>
          {busy === "verify" ? "Verifying…" : "Verify"}
        </Button>
        <Button type="button" variant="outline" className="w-full" disabled={Boolean(busy) || expired || !challenge || remaining > 0 || challenge.sendsRemaining === 0}
          onClick={() => void act("resend")}>
          {busy === "resend" ? "Sending…" : challenge?.sendsRemaining === 0 ? "No resends remaining" : remaining > 0 ? `Resend in ${cooldownTime(remaining)}` : "Resend code"}
        </Button>
        <Button type="button" variant="ghost" className="w-full" disabled={Boolean(busy)} onClick={() => void act("cancel")}>
          {busy === "cancel" ? "Returning…" : "Back to sign in"}
        </Button>
      </form>
    </AuthShell>
  );
}
