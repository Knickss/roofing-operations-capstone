import { requireSameOrigin } from "@/lib/auth/http";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { accountActor, accountAuditContext, accountDeniedResponse, recordAccountDenied, requireAccountActor, verifyAccountPassword } from "@/lib/auth/account-audit";
import { auditActorFromProfile, unauthenticatedAuditActor } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import {
  lockUserManagement,
  sensitiveActionConfirmed,
  validRecord,
} from "@/lib/auth/user-management";
import { getAuthIdentityById } from "@/lib/supabase/admin";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const actor = await requireAccountActor("OWNER", "TRANSFER_OWNERSHIP");
  if (isAuthError(actor)) return actor;

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) {
    return NextResponse.json({ error: "Invalid ownership transfer request." }, { status: 400 });
  }
  const allowedFields = new Set([
    "recipientUserId",
    "confirmationEmail",
    "expectedUpdatedAt",
    "currentPassword",
    "confirmed",
  ]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return NextResponse.json(
      { error: "Unsupported ownership transfer fields were supplied." },
      { status: 400 },
    );
  }

  const recipientUserId =
    typeof rawBody.recipientUserId === "string" ? rawBody.recipientUserId : "";
  const confirmationEmail =
    typeof rawBody.confirmationEmail === "string"
      ? rawBody.confirmationEmail.trim().toLowerCase()
      : "";
  const expectedUpdatedAt =
    typeof rawBody.expectedUpdatedAt === "string"
      ? new Date(rawBody.expectedUpdatedAt)
      : null;
  if (!UUID_PATTERN.test(recipientUserId)) {
    return NextResponse.json({ error: "Choose an eligible Administrator." }, { status: 400 });
  }
  if (!confirmationEmail || !expectedUpdatedAt || Number.isNaN(expectedUpdatedAt.getTime())) {
    return NextResponse.json(
      { error: "Enter the recipient email and reload the account before continuing." },
      { status: 400 },
    );
  }
  if (!sensitiveActionConfirmed(rawBody)) {
    return NextResponse.json(
      { error: "Confirm ownership transfer and enter your current password." },
      { status: 400 },
    );
  }

  const rejected = await verifyAccountPassword(actor, rawBody.currentPassword as string);
  if (rejected) return rejected;

  try {
    const initialIdentity = await getAuthIdentityById(recipientUserId);
    if (!initialIdentity?.email || !initialIdentity.lastSignInAt) {
      const recipient = await prisma.userProfile.findUnique({ where: { userId: recipientUserId } });
      return accountDeniedResponse(
        accountActor(actor), "TRANSFER_OWNERSHIP", "The recipient must be an enabled Administrator who has signed in before.", 409, recipient,
      );
    }
    if (initialIdentity.email.toLowerCase() !== confirmationEmail) {
      return NextResponse.json(
        { error: "The typed email does not match the selected recipient." },
        { status: 400 },
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const [currentOwner, recipient, ownerCount, identity] = await Promise.all([
        tx.userProfile.findUnique({ where: { userId: actor.id } }),
        tx.userProfile.findUnique({ where: { userId: recipientUserId } }),
        tx.userProfile.count({ where: { role: "OWNER" } }),
        getAuthIdentityById(recipientUserId),
      ]);

      if (!currentOwner || !currentOwner.isActive || currentOwner.authSyncPending || currentOwner.role !== "OWNER") {
        await recordAccountDenied(tx, currentOwner ? auditActorFromProfile(currentOwner) : unauthenticatedAuditActor(), "TRANSFER_OWNERSHIP", currentOwner && !currentOwner.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION", recipient);
        return {
          ok: false as const,
          status: 403,
          error: "Only the current enabled Owner can transfer ownership.",
        };
      }
      if (ownerCount !== 1) {
        return {
          ok: false as const,
          status: 409,
          error: "Ownership is not in a consistent state. Contact your system administrator.",
        };
      }
      if (
        !recipient ||
        recipient.role !== "ADMIN" ||
        !recipient.isActive ||
        recipient.authSyncPending ||
        !recipient.updatedAt ||
        recipient.updatedAt.getTime() !== expectedUpdatedAt.getTime()
      ) {
        if (recipient && (recipient.role !== "ADMIN" || !recipient.isActive || recipient.authSyncPending)) {
          await recordAccountDenied(tx, auditActorFromProfile(currentOwner), "TRANSFER_OWNERSHIP", "INSUFFICIENT_PERMISSION", recipient);
        }
        return {
          ok: false as const,
          status: 409,
          error: "The selected account is no longer an eligible Administrator. Reload and try again.",
        };
      }
      if (
        !identity?.email ||
        !identity.lastSignInAt ||
        identity.email.toLowerCase() !== confirmationEmail
      ) {
        await recordAccountDenied(tx, auditActorFromProfile(currentOwner), "TRANSFER_OWNERSHIP", "INSUFFICIENT_PERMISSION", recipient);
        return {
          ok: false as const,
          status: 409,
          error: "The recipient must be an enabled Administrator who has signed in before.",
        };
      }

      // Both snapshots precede either role write. Details hold the resulting
      // roles, so this single event describes both sides of the transfer.
      const context = accountAuditContext(auditActorFromProfile(currentOwner), recipient);
      await tx.userProfile.update({
        where: { userId: actor.id },
        data: { role: "ADMIN" },
      });
      await tx.userProfile.update({
        where: { userId: recipientUserId },
        data: { role: "OWNER" },
      });
      await writeAuditEvent(tx, {
        ...context, action: "OWNERSHIP_TRANSFERRED", outcome: "SUCCESS",
        details: {
          previousOwner: { userId: currentOwner.userId, displayName: currentOwner.displayName, role: "ADMIN" },
          newOwner: { userId: recipient.userId, displayName: recipient.displayName, role: "OWNER" },
        },
      });
      return { ok: true as const, recipientEmail: identity.email };
    }, { maxWait: 5_000, timeout: 30_000 });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({
      success: true,
      recipientEmail: result.recipientEmail,
      message: "Ownership was transferred. Your account now has Administrator access.",
    });
  } catch {
    console.error("[audit] Ownership transfer failed.");
    return NextResponse.json(
      { error: "Ownership could not be transferred. Reload and try again." },
      { status: 500 },
    );
  }
}
