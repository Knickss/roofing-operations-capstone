import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";

const results = {
  complete: {
    title: "Email changed successfully",
    description: "You’ve successfully changed your email.",
    guidance: "Use your new email address with your existing password the next time you sign in.",
  },
  pending: {
    title: "Email confirmation is still pending",
    description: "Your sign-in address has not been confirmed as changed.",
    guidance: "Open the latest confirmation link from your new email inbox in the browser where you requested the change. Your sign-in email changes only after confirmation is complete.",
  },
  invalid: {
    title: "Confirmation link unavailable",
    description: "This link is invalid, has expired, or has already been used.",
    guidance: "Use the latest confirmation email. If your email has already changed, sign in with your new address. Otherwise, return to Account settings to request another confirmation email.",
  },
  "session-error": {
    title: "Continue your email change",
    description: "We couldn’t restore your sign-in session from this link.",
    guidance: "Open the latest link in the same browser where you requested the change. If your email has already changed, sign in with your new address and existing password.",
  },
} as const;

export default async function EmailChangePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const result = typeof status === "string" && Object.hasOwn(results, status)
    ? results[status as keyof typeof results]
    : results.invalid;
  const user = await getCurrentUser();

  return (
    <AuthShell title={result.title} description={result.description}>
      <div className="space-y-5">
        <p role="status" className="text-sm leading-relaxed text-ink-body">
          {result.guidance}
        </p>
        <Button asChild variant="outline" className="w-full">
          <Link href={user ? "/account" : "/login"}>
            {user ? "Back to account settings" : "Continue to sign in"}
          </Link>
        </Button>
      </div>
    </AuthShell>
  );
}
