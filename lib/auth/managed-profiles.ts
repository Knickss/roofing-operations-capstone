import "server-only";

import { prisma } from "@/lib/prisma";
import type { MutableUserProfile } from "@/lib/auth/user-management";

export const USER_MANAGEMENT_MIGRATION_MESSAGE =
  "Accounts are read-only until the Owner access database migrations are applied. Contact your system administrator to complete the rollout.";

const legacySelect = {
  userId: true,
  displayName: true,
  role: true,
  createdAt: true,
  updatedAt: true,
} as const;

function isMissingActivationColumn(error: unknown, column: "isActive" | "authSyncPending") {
  return error instanceof Error &&
    error.name === "PrismaClientKnownRequestError" &&
    "code" in error && error.code === "P2022" &&
    error.message.includes(`The column \`UserProfile.${column}\` does not exist`);
}

export async function listManagedProfiles(): Promise<{
  profiles: MutableUserProfile[];
  managementAvailable: boolean;
}> {
  try {
    const profiles = await prisma.userProfile.findMany({
      select: { ...legacySelect, isActive: true, authSyncPending: true },
    });
    try {
      await prisma.accountChangeLog.findFirst({ select: { id: true } });
    } catch (error) {
      if (
        error instanceof Error && error.name === "PrismaClientKnownRequestError" &&
        "code" in error && error.code === "P2021" &&
        error.message.includes("AccountChangeLog")
      ) {
        return { profiles, managementAvailable: false };
      }
      throw error;
    }
    return { profiles, managementAvailable: true };
  } catch (error) {
    if (isMissingActivationColumn(error, "authSyncPending")) {
      // Preserve stored activation state during a partially applied rollout.
      // Never assume that an existing deactivated account is enabled.
      try {
        const profiles = await prisma.userProfile.findMany({
          select: { ...legacySelect, isActive: true },
        });
        return {
          profiles: profiles.map((profile) => ({ ...profile, authSyncPending: false })),
          managementAvailable: false,
        };
      } catch (activationError) {
        if (!isMissingActivationColumn(activationError, "isActive")) throw activationError;
      }
    } else if (!isMissingActivationColumn(error, "isActive")) {
      throw error;
    }

    // Before activation exists, all legacy accounts are enabled. This fallback
    // only serves the list; mutations still require the migrated schema.
    const profiles = await prisma.userProfile.findMany({ select: legacySelect });
    return {
      profiles: profiles.map((profile) => ({ ...profile, isActive: true, authSyncPending: false })),
      managementAvailable: false,
    };
  }
}
