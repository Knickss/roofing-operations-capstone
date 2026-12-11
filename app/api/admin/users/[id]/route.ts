import { requireSameOrigin } from "@/lib/auth/http";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAuthError } from "@/lib/auth";
import { accountActor, accountAuditContext, accountDeniedResponse, recordAccountDenied, requireAccountActor, verifyAccountPassword } from "@/lib/auth/account-audit";
import { auditActorFromProfile } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import { randomUUID } from "node:crypto";
import { canManageTarget, type Role } from "@/lib/auth/policy";
import {
  loadManagedTarget,
  lockUserManagement,
  sensitiveActionConfirmed,
  validRecord,
} from "@/lib/auth/user-management";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const actor = await requireAccountActor("ADMIN", "MANAGE_ACCOUNT");
  if (isAuthError(actor)) return actor;

  const { id } = await params;
  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: "User profile not found." }, { status: 404 });
  }

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) {
    return NextResponse.json({ error: "Invalid user details." }, { status: 400 });
  }
  const allowedFields = new Set([
    "displayName",
    "role",
    "expectedUpdatedAt",
    "currentPassword",
    "confirmed",
  ]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return NextResponse.json(
      { error: "Unsupported user fields were supplied." },
      { status: 400 },
    );
  }

  const hasDisplayName = Object.hasOwn(rawBody, "displayName");
  const hasRole = Object.hasOwn(rawBody, "role");
  if (!hasDisplayName && !hasRole) {
    return NextResponse.json({ error: "No user changes were supplied." }, { status: 400 });
  }

  let displayName: string | null | undefined;
  if (hasDisplayName) {
    if (typeof rawBody.displayName !== "string") {
      return NextResponse.json({ error: "Enter a valid display name." }, { status: 400 });
    }
    const normalizedName = rawBody.displayName.trim();
    if (normalizedName.length === 1 || normalizedName.length > 100 || /[\u0000-\u001f\u007f]/u.test(normalizedName)) {
      return NextResponse.json(
        { error: "Name must be empty or between 2 and 100 characters." },
        { status: 400 },
      );
    }
    displayName = normalizedName || null;
  }

  let nextRole: Role | undefined;
  if (hasRole) {
    if (rawBody.role !== "ADMIN" && rawBody.role !== "EMPLOYEE") {
      if (rawBody.role === "OWNER") {
        return accountDeniedResponse(accountActor(actor), "MANAGE_ACCOUNT", "Ordinary user updates cannot assign this role.", 400);
      }
      return NextResponse.json(
        { error: "Ordinary user updates cannot assign this role." },
        { status: 400 },
      );
    }
    nextRole = rawBody.role;
  }

  const expectedUpdatedAt =
    typeof rawBody.expectedUpdatedAt === "string"
      ? new Date(rawBody.expectedUpdatedAt)
      : null;
  if (!expectedUpdatedAt || Number.isNaN(expectedUpdatedAt.getTime())) {
    return NextResponse.json(
      { error: "Reload this account before saving your changes." },
      { status: 400 },
    );
  }

  const initialTarget = await prisma.userProfile.findUnique({ where: { userId: id } });
  if (!initialTarget) {
    return NextResponse.json({ error: "User profile not found." }, { status: 404 });
  }
  if (!canManageTarget(actor.role, initialTarget.role, actor.id, id)) {
    return accountDeniedResponse(
      accountActor(actor), "MANAGE_ACCOUNT",
      actor.id === id
        ? "Manage your own account through Account settings."
        : initialTarget.role === "OWNER"
          ? "Owner access can only be changed through ownership transfer."
          : "Administrators can manage Employee accounts only.",
      actor.id === id ? 409 : 403, initialTarget,
    );
  }

  const roleChanged = nextRole !== undefined && nextRole !== initialTarget.role;
  if (roleChanged && actor.role !== "OWNER") {
    return accountDeniedResponse(accountActor(actor), "MANAGE_ACCOUNT", "Only the Owner can change an account's role.", 403, initialTarget);
  }
  if (roleChanged && !sensitiveActionConfirmed(rawBody)) {
    return NextResponse.json(
      {
        error:
          "Confirm this role change and enter your current password to continue.",
      },
      { status: 400 },
    );
  }
  if (roleChanged) {
    const rejected = await verifyAccountPassword(actor, rawBody.currentPassword as string);
    if (rejected) return rejected;
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const authorization = await loadManagedTarget(tx, actor.id, id);
      if (!authorization.ok) return authorization;
      if (
        authorization.target.updatedAt.getTime() !== expectedUpdatedAt.getTime()
      ) {
        return {
          ok: false as const,
          status: 409,
          error: "This account changed since it was opened. Reload and try again.",
        };
      }
      if (nextRole !== undefined && nextRole !== authorization.target.role) {
        if (authorization.actor.role !== "OWNER") {
          await recordAccountDenied(tx, auditActorFromProfile(authorization.actor), "MANAGE_ACCOUNT", "INSUFFICIENT_PERMISSION", authorization.target);
          return {
            ok: false as const,
            status: 403,
            error: "Only the Owner can change an account's role.",
          };
        }
      }

      const before = authorization.target;
      const nameChanged = hasDisplayName && displayName !== before.displayName;
      const roleChanged = nextRole !== undefined && nextRole !== before.role;
      const profile = !nameChanged && !roleChanged ? before : await tx.userProfile.update({
        where: { userId: id },
        data: {
          ...(hasDisplayName ? { displayName } : {}),
          ...(nextRole !== undefined ? { role: nextRole } : {}),
        },
      });

      const context = { ...accountAuditContext(auditActorFromProfile(authorization.actor), before), correlationId: randomUUID(), outcome: "SUCCESS" as const };
      if (roleChanged) {
        await writeAuditEvent(tx, {
          ...context, action: "ROLE_CHANGED",
          details: { before: { role: before.role }, after: { role: profile.role } },
        });
      }
      if (nameChanged) {
        await writeAuditEvent(tx, {
          ...context, action: "DISPLAY_NAME_CHANGED",
          details: { before: { displayName: before.displayName }, after: { displayName: profile.displayName } },
        });
      }

      return {
        ok: true as const,
        profile: {
          userId: profile.userId,
          displayName: profile.displayName,
          role: profile.role,
          isActive: profile.isActive,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
        },
      };
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ profile: result.profile });
  } catch {
    console.error("[audit] Managed account update failed.");
    return NextResponse.json(
      { error: "The account could not be updated. Reload and try again." },
      { status: 500 },
    );
  }
}
