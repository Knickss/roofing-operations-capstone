"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useScreenLoader } from "@/components/screen-refresh";
import { useRouter } from "next/navigation";
import { KeyRound, Mail, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PasswordInput } from "@/components/password-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getApiErrorMessage } from "@/lib/fetch-json";
import { isStrongPassword, type Role } from "@/lib/auth/policy";

type CurrentUser = {
  email: string;
  displayName: string | null;
  role: Role;
  updatedAt: string;
};

function roleLabel(role: Role) {
  if (role === "OWNER") return "Owner";
  return role === "ADMIN" ? "Administrator" : "Employee";
}

export default function AccountPage() {
  const router = useRouter();
  const emailFormRef = useRef<HTMLFormElement>(null);
  const passwordFormRef = useRef<HTMLFormElement>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [displayName, setDisplayName] = useState("");
  const displayNameEdited = useRef(false);
  const [email, setEmail] = useState("");
  const [emailConfirmation, setEmailConfirmation] = useState("");
  const [emailCurrentPassword, setEmailCurrentPassword] = useState("");
  const [confirmEmailChange, setConfirmEmailChange] = useState(false);
  const [passwordCurrentPassword, setPasswordCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    function clearCredentialForms() {
      setEmail("");
      setEmailConfirmation("");
      setEmailCurrentPassword("");
      setConfirmEmailChange(false);
      setPasswordCurrentPassword("");
      setPassword("");
      setConfirmation("");
      emailFormRef.current?.reset();
      passwordFormRef.current?.reset();
    }

    function clearRestoredCredentials(event: PageTransitionEvent) {
      if (event.persisted) clearCredentialForms();
    }

    emailFormRef.current?.reset();
    passwordFormRef.current?.reset();
    window.addEventListener("pagehide", clearCredentialForms);
    window.addEventListener("pageshow", clearRestoredCredentials);
    return () => {
      window.removeEventListener("pagehide", clearCredentialForms);
      window.removeEventListener("pageshow", clearRestoredCredentials);
    };
  }, []);

  const loadAccount = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal });
      const data = await response.json();
      if (signal.aborted) return;
      if (!response.ok) {
        toast.error(getApiErrorMessage(data, "Unable to load account details."));
        return;
      }
      if (data?.user) {
        setUser(data.user);
        if (!displayNameEdited.current) setDisplayName(data.user.displayName ?? "");
      }
    } catch {
      if (!signal.aborted) toast.error("Unable to load account details.");
    }
  }, []);
  useScreenLoader(loadAccount);

  async function changeDisplayName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      const response = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(getApiErrorMessage(data, "Unable to update your display name."));
        return;
      }
      setUser((current) =>
        current ? { ...current, ...data.profile } : current,
      );
      toast.success("Display name updated.");
      displayNameEdited.current = false;
    } catch {
      toast.error("Unable to update your display name.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changeEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingEmail) return;
    if (email.trim().toLowerCase() !== emailConfirmation.trim().toLowerCase()) {
      toast.error("Type the new email address again to confirm this change.");
      return;
    }
    if (!confirmEmailChange || !emailCurrentPassword) {
      toast.error("Confirm the email change and enter your current password.");
      return;
    }

    setSavingEmail(true);
    try {
      const response = await fetch("/api/auth/email", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          confirmationEmail: emailConfirmation,
          currentPassword: emailCurrentPassword,
          confirmed: confirmEmailChange,
          expectedUpdatedAt: user?.updatedAt,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(getApiErrorMessage(data, "Unable to request an email change."));
        return;
      }
      setEmail("");
      setEmailCurrentPassword("");
      setEmailConfirmation("");
      setConfirmEmailChange(false);
      setUser((current) =>
        current && data.profile?.updatedAt
          ? { ...current, updatedAt: data.profile.updatedAt }
          : current,
      );
      toast.success(data.message ?? "Email confirmation requested.");
    } catch {
      toast.error("The email request result could not be confirmed. Check your new email inbox and spam folder before requesting another change.");
    } finally {
      setSavingEmail(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingPassword) return;
    if (!isStrongPassword(password)) {
      toast.error("Use at least 8 characters with a letter, number, and symbol.");
      return;
    }
    if (password !== confirmation) {
      toast.error("The passwords do not match.");
      return;
    }
    if (!passwordCurrentPassword) {
      toast.error("Enter your current password.");
      return;
    }

    setSavingPassword(true);
    try {
      const response = await fetch("/api/auth/password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: passwordCurrentPassword,
          password,
          confirmPassword: confirmation,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        toast.error(getApiErrorMessage(data, "Unable to update your password."));
        return;
      }
      setPasswordCurrentPassword("");
      setPassword("");
      setConfirmation("");
      toast.success("Password updated. Sign in with your new password.");
      router.replace("/login");
      router.refresh();
    } catch {
      toast.error("The password update result could not be confirmed. Try signing in with your new password, or request a new recovery email.");
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Account settings</h1>
        <p className="mt-2 text-muted-foreground">
          Manage your profile, sign-in email, and password.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-0 shadow-sm ring-1 ring-line">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-5 text-brand-text" /> Profile
            </CardTitle>
            <CardDescription>Update your display name and view your account role.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={changeDisplayName} autoComplete="off" className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="displayName">Display name</Label>
                <Input
                  id="displayName"
                  autoComplete="off"
                  value={displayName}
                  minLength={2}
                  maxLength={100}
                  required
                  onChange={(event) => { displayNameEdited.current = true; setDisplayName(event.target.value); }}
                />
              </div>
              <Button type="submit" size="sm" disabled={savingProfile}>
                {savingProfile ? "Saving…" : "Save display name"}
              </Button>
            </form>
            <div>
              <p className="mb-1 text-sm text-ink-muted">Role</p>
              <Badge variant="default">
                {user ? roleLabel(user.role) : "Loading…"}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm ring-1 ring-line">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="size-5 text-brand-text" /> Email address
            </CardTitle>
            <CardDescription>
              Confirm the link sent to your new email address in this browser. The link expires in 15 minutes. Your current password is required to request the change.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form ref={emailFormRef} onSubmit={changeEmail} autoComplete="off" className="space-y-4">
              <p className="text-sm text-ink-muted">Current address: {user?.email ?? "Loading…"}</p>
              <div className="space-y-2">
                <Label htmlFor="account-new-email">New email</Label>
                <Input
                  id="account-new-email"
                  type="email"
                  autoComplete="off"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email-confirmation">Type the new email again</Label>
                <Input
                  id="email-confirmation"
                  type="email"
                  autoComplete="off"
                  required
                  value={emailConfirmation}
                  onChange={(event) => setEmailConfirmation(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email-current-password">Current password</Label>
                <PasswordInput
                  id="email-current-password"
                  autoComplete="new-password"
                  required
                  value={emailCurrentPassword}
                  onChange={(event) => setEmailCurrentPassword(event.target.value)}
                />
              </div>
              <label className="flex items-start gap-2 text-sm text-ink-body">
                <input
                  type="checkbox"
                  checked={confirmEmailChange}
                  onChange={(event) => setConfirmEmailChange(event.target.checked)}
                  className="mt-1"
                />
                I confirm that I want to change my sign-in email.
              </label>
              <Button type="submit" disabled={savingEmail || !confirmEmailChange}>
                {savingEmail ? "Requesting…" : "Request email change"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="border-0 shadow-sm ring-1 ring-line lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-5 text-brand-text" /> Change password
            </CardTitle>
            <CardDescription>
              Verify your current password first. Use at least 8 characters with a letter, number, and symbol.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form ref={passwordFormRef} onSubmit={changePassword} autoComplete="off" className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="current-password">Current password</Label>
                <PasswordInput
                  id="current-password"
                  autoComplete="new-password"
                  required
                  value={passwordCurrentPassword}
                  onChange={(event) => setPasswordCurrentPassword(event.target.value)}
                />
              </div>
              <div className="space-y-2 sm:col-start-1">
                <Label htmlFor="password">New password</Label>
                <PasswordInput
                  id="password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirmation">Confirm new password</Label>
                <PasswordInput
                  id="confirmation"
                  autoComplete="new-password"
                  required
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </div>
              <Button type="submit" disabled={savingPassword} className="sm:col-span-2 sm:w-fit">
                {savingPassword ? "Saving…" : "Update password"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
