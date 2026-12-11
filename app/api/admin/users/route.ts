import { requireSameOrigin } from "@/lib/auth/http";
import { NextResponse } from "next/server";
import { canViewLastSignInAt } from "@/lib/audit/visibility";
import { prisma } from "@/lib/prisma";
import { isAuthError, requireApiUser } from "@/lib/auth";
import { accountActor, accountAuditContext, accountDeniedResponse, recordAccountDenied, requireAccountActor } from "@/lib/auth/account-audit";
import { auditActorFromProfile } from "@/lib/audit/contract";
import { writeAuditEvent } from "@/lib/audit/write";
import {
  canCreateRole,
  canManageTarget,
  normalizeCreateUser,
} from "@/lib/auth/policy";
import {
  listManagedProfiles,
  USER_MANAGEMENT_MIGRATION_MESSAGE,
} from "@/lib/auth/managed-profiles";
import {
  loadActiveAdmin,
  lockUserManagement,
  validRecord,
} from "@/lib/auth/user-management";
import {
  createAdminClient,
  findAuthIdentityByEmail,
  listAuthIdentities,
} from "@/lib/supabase/admin";

const ROLE_ORDER = { OWNER: 0, ADMIN: 1, EMPLOYEE: 2 } as const;

export async function GET() {
  const actor = await requireApiUser("ADMIN");
  if (isAuthError(actor)) return actor;

  try {
    const [identities, { profiles, managementAvailable }] = await Promise.all([
      listAuthIdentities(),
      listManagedProfiles(),
    ]);

    const profilesById = new Map(
      profiles.map((profile) => [profile.userId, profile]),
    );
    const users = identities
      .map((identity) => {
        const profile = profilesById.get(identity.id);
        if (!profile) return null;

        const isSelf = identity.id === actor.id;
        const canManage =
          managementAvailable &&
          canManageTarget(actor.role, profile.role, actor.id, identity.id);
        const protectionReason = isSelf
          ? "Manage your own account through Account settings."
          : profile.role === "OWNER"
            ? "Owner access is restricted. The Owner has the highest authority."
            : !managementAvailable
              ? "Account changes are unavailable until database migrations are applied."
            : !canManage
              ? "Administrators can manage Employee accounts only."
              : null;

        return {
          id: identity.id,
          email: identity.email ?? "",
          displayName: profile.displayName,
          role: profile.role,
          isActive: profile.isActive,
          authSyncPending: profile.authSyncPending,
          lastSignInAt: canViewLastSignInAt(actor, { id: identity.id, role: profile.role })
            ? identity.lastSignInAt : null,
          createdAt: profile.createdAt,
          updatedAt: profile.updatedAt,
          permissions: {
            canEdit: canManage,
            canChangeRole: actor.role === "OWNER" && canManage,
            canChangeEmail: false,
            canChangeStatus: canManage,
            isSelf,
            protectionReason,
          },
        };
      })
      .filter((user) => user !== null)
      .sort((a, b) => {
        const roleOrder = ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
        if (roleOrder !== 0) return roleOrder;
        const nameOrder = (a.displayName ?? "").localeCompare(
          b.displayName ?? "",
          undefined,
          { sensitivity: "base" },
        );
        return nameOrder || a.email.localeCompare(b.email, undefined, {
          sensitivity: "base",
        });
      });

    return NextResponse.json({
      users,
      counts: {
        total: users.length,
        enabled: users.filter((user) => user.isActive).length,
        deactivated: users.filter((user) => !user.isActive).length,
        owners: users.filter((user) => user.role === "OWNER").length,
        administrators: users.filter((user) => user.role === "ADMIN").length,
        employees: users.filter((user) => user.role === "EMPLOYEE").length,
      },
      actor: { id: actor.id, role: actor.role },
      management: {
        available: managementAvailable,
        message: managementAvailable ? null : USER_MANAGEMENT_MIGRATION_MESSAGE,
      },
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("Missing SUPABASE_SECRET_KEY")
    ) {
      return NextResponse.json(
        {
          error:
            "User listing requires SUPABASE_SECRET_KEY in the server environment.",
        },
        { status: 503 },
      );
    }

    console.error("Failed to list managed accounts:", error);
    return NextResponse.json(
      { error: "Could not load user accounts." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const denied = requireSameOrigin(request);
  if (denied) return denied;
  const actor = await requireAccountActor("ADMIN", "MANAGE_ACCOUNT");
  if (isAuthError(actor)) return actor;

  const rawBody: unknown = await request.json().catch(() => null);
  if (!validRecord(rawBody)) {
    return NextResponse.json({ error: "Invalid account details." }, { status: 400 });
  }

  const allowedFields = new Set([
    "email",
    "displayName",
    "password",
    "confirmPassword",
    "role",
  ]);
  if (Object.keys(rawBody).some((field) => !allowedFields.has(field))) {
    return NextResponse.json(
      { error: "Unsupported account fields were supplied." },
      { status: 400 },
    );
  }

  const { email, displayName, password, role, emailValid, passwordValid, roleValid, displayNameValid } =
    normalizeCreateUser(rawBody);
  if (!emailValid) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (!displayNameValid || /[\u0000-\u001f\u007f]/u.test(displayName)) {
    return NextResponse.json(
      { error: "Name must be text with 100 characters or fewer." },
      { status: 400 },
    );
  }
  if (!passwordValid) {
    return NextResponse.json(
      { error: "Use at least 8 characters with a letter, number, and symbol." },
      { status: 400 },
    );
  }
  if (rawBody.confirmPassword !== password) {
    return NextResponse.json({ error: "The passwords do not match." }, { status: 400 });
  }
  if (!roleValid || !role) {
    return NextResponse.json({ error: "Choose a supported account role." }, { status: 400 });
  }
  if (!canCreateRole(actor.role, role)) {
    return accountDeniedResponse(accountActor(actor), "MANAGE_ACCOUNT", "Your role cannot create this account type.");
  }

  // Do not create an Auth identity if its application profile cannot be saved.
  try {
    const { managementAvailable } = await listManagedProfiles();
    if (!managementAvailable) {
      return NextResponse.json(
        { error: USER_MANAGEMENT_MIGRATION_MESSAGE },
        { status: 503 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Account creation is unavailable. Reload and try again." },
      { status: 503 },
    );
  }

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return NextResponse.json(
      { error: "Account creation requires SUPABASE_SECRET_KEY on the server." },
      { status: 503 },
    );
  }

  try {
    if (await findAuthIdentityByEmail(email)) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 },
      );
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName || null },
    });
    if (error || !data.user) {
      const duplicateEmail =
        error?.code === "email_exists" || error?.code === "user_already_exists";
      return NextResponse.json(
        {
          error: duplicateEmail
            ? "An account with this email already exists."
            : "Could not create the authentication account.",
        },
        { status: duplicateEmail ? 409 : 400 },
      );
    }

    const userId = data.user.id;
    try {
      const result = await prisma.$transaction(async (tx) => {
        await lockUserManagement(tx);
        const currentActor = await loadActiveAdmin(tx, actor.id);
        if (!currentActor.ok) return currentActor;
        if (!canCreateRole(currentActor.actor.role, role)) {
          await recordAccountDenied(tx, auditActorFromProfile(currentActor.actor), "MANAGE_ACCOUNT", "INSUFFICIENT_PERMISSION");
          return {
            ok: false as const,
            status: 403,
            error: "Your role can no longer create this account type.",
          };
        }

        const profile = await tx.userProfile.create({
          data: {
            userId,
            displayName: displayName || null,
            role,
          },
        });
        await writeAuditEvent(tx, {
          ...accountAuditContext(auditActorFromProfile(currentActor.actor), profile),
          action: "ACCOUNT_CREATED", outcome: "SUCCESS",
          details: { profile: { displayName: profile.displayName, role: profile.role, isActive: profile.isActive } },
        });
        return { ok: true as const };
      });

      if (!result.ok) {
        let cleanupFailed = false;
        try {
          const { error: cleanupError } = await admin.auth.admin.deleteUser(userId);
          cleanupFailed = Boolean(cleanupError);
        } catch {
          cleanupFailed = true;
        }
        if (cleanupFailed) {
          console.error("Failed to clean up incomplete auth account.");
          return NextResponse.json(
            {
              error:
                "The application profile could not be saved, and Supabase could not remove the incomplete sign-in account. Contact your system administrator before retrying.",
            },
            { status: 502 },
          );
        }
        return NextResponse.json(
          { error: result.error },
          { status: result.status },
        );
      }
    } catch {
      let cleanupFailed = false;
      try {
        const { error: cleanupError } = await admin.auth.admin.deleteUser(userId);
        cleanupFailed = Boolean(cleanupError);
      } catch {
        cleanupFailed = true;
      }
      console.error("[audit] New application account could not be completed.");
      if (cleanupFailed) {
        console.error("Failed to clean up incomplete auth account.");
        return NextResponse.json(
          {
            error:
              "The application profile could not be saved, and Supabase could not remove the incomplete sign-in account. Contact your system administrator before retrying.",
          },
          { status: 502 },
        );
      }
      return NextResponse.json(
        { error: "The account could not be completed. No account was retained." },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        user: {
          id: userId,
          email,
          displayName: displayName || null,
          role,
          isActive: true,
        },
      },
      { status: 201 },
    );
  } catch {
    console.error("[audit] Managed account creation failed.");
    return NextResponse.json(
      { error: "This account could not be created." },
      { status: 500 },
    );
  }
}
