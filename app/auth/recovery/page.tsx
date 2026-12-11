import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { RECOVERY_INVALID_MESSAGE } from "@/lib/auth/recovery-messages";

export default async function RecoveryResultPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const unavailable = status === "unavailable";
  // Session/database outages must not hide the recovery explanation.
  const user = await getCurrentUser().catch(() => null);
  const signedIn = Boolean(user?.isActive);

  return (
    <AuthShell
      title={unavailable ? "Password recovery unavailable" : "Reset link unavailable"}
      description={unavailable
        ? "Password recovery is temporarily unavailable."
        : RECOVERY_INVALID_MESSAGE}
    >
      <div className="space-y-5">
        <p role="alert" className="text-sm leading-relaxed text-ink-body">
          {unavailable
            ? "Try opening the link again in a moment, or request a new reset link."
            : "Reset links expire after 15 minutes. Request a new link and open it in the browser you used to request it."}
        </p>
        <Button asChild variant="brand" className="w-full">
          <Link href="/forgot-password">Request a new reset link</Link>
        </Button>
        <Button asChild variant="ghost" className="w-full">
          <Link href={signedIn ? "/" : "/login"}>{signedIn ? "Return to the app" : "Back to sign in"}</Link>
        </Button>
      </div>
    </AuthShell>
  );
}
