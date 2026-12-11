import { authJson as json, authMutation } from "@/lib/auth/http";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { lockUserManagement, validRecord } from "@/lib/auth/user-management";
import { accountAuditContext, recordAccountDenied, requireAccountActor } from "@/lib/auth/account-audit";
import { auditActorFromProfile, unauthenticatedAuditActor } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";

export async function PATCH(request: Request) {
  return authMutation(request, () => changeProfile(request));
}

async function changeProfile(request: Request) {
  const user = await requireAccountActor(undefined, "MANAGE_ACCOUNT");
  if (isAuthError(user)) return user;

  const body: unknown = await request.json().catch(() => null);
  if (!validRecord(body) || Object.keys(body).some((field) => field !== "displayName")) {
    return json(
      { error: "Only a display name can be changed here." },
      { status: 400 },
    );
  }
  const displayName =
    typeof body?.displayName === "string" ? body.displayName.trim() : "";

  if (displayName.length < 2 || displayName.length > 100 || /[\u0000-\u001f\u007f]/u.test(displayName)) {
    return json(
      { error: "Display name must be between 2 and 100 characters." },
      { status: 400 },
    );
  }

  const profile = await prisma.$transaction(async (tx) => {
    await lockUserManagement(tx);
    const current = await tx.userProfile.findUnique({ where: { userId: user.id } });
    if (!current || !current.isActive || current.authSyncPending) {
      await recordAccountDenied(
        tx, current ? auditActorFromProfile(current) : unauthenticatedAuditActor(), "MANAGE_ACCOUNT",
        current && !current.isActive ? "ACCOUNT_DISABLED" : "INSUFFICIENT_PERMISSION", current,
      );
      return null;
    }
    if (current.displayName === displayName) return { displayName, updatedAt: current.updatedAt };
    const updated = await tx.userProfile.update({
      where: { userId: user.id },
      data: { displayName },
      select: { displayName: true, updatedAt: true },
    });
    await writeAuditEvent(tx, {
      ...accountAuditContext(auditActorFromProfile(current), current),
      action: "DISPLAY_NAME_CHANGED", outcome: "SUCCESS",
      details: { before: { displayName: current.displayName }, after: { displayName } },
    });
    return updated;
  });

  if (!profile) {
    return json(
      { error: "This account is deactivated. Contact your administrator." },
      { status: 403 },
    );
  }

  return json({ profile });
}
