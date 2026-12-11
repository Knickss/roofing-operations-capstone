import "dotenv/config";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { appendCliAccountAudit } from "./account-audit.mjs";

const usage = "Usage: npm run promote:owner -- --email=EMAIL --project-ref=PROJECT_REF [--dry-run|--apply]";
let options;
try {
  ({ values: options } = parseArgs({
    options: {
      email: { type: "string" },
      "project-ref": { type: "string" },
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
    },
  }));
} catch {
  console.error(usage);
  process.exit(1);
}

const targetEmail = options.email?.trim().toLowerCase();
const expectedProjectRef = options["project-ref"]?.trim();
const apply = options.apply === true;
if (!targetEmail || !/^[^\s@]+@[^\s@]+$/.test(targetEmail) ||
    !expectedProjectRef || !/^[a-z0-9]{20}$/.test(expectedProjectRef) ||
    (apply && options["dry-run"])) {
  console.error(usage);
  process.exit(1);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const databaseUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!supabaseUrl || !secretKey || !databaseUrl) {
  console.error(
    "NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, and DIRECT_URL or DATABASE_URL are required.",
  );
  process.exit(1);
}

let projectUrl;
let directDatabase;
let databaseUser;
try {
  projectUrl = new URL(supabaseUrl);
  directDatabase = new URL(databaseUrl);
  databaseUser = decodeURIComponent(directDatabase.username);
} catch {
  console.error("The configured Supabase or database URL is invalid.");
  process.exit(1);
}

const directHost = "db." + expectedProjectRef + ".supabase.co";
const poolerHost = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(directDatabase.hostname);
const matchingDatabase =
  directDatabase.hostname === directHost ||
  (poolerHost && databaseUser.endsWith("." + expectedProjectRef));
if (projectUrl.origin !== "https://" + expectedProjectRef + ".supabase.co" ||
    !["postgres:", "postgresql:"].includes(directDatabase.protocol) || !matchingDatabase) {
  console.error("The Supabase API and database URLs must match the specified project.");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: databaseUrl });

async function findTargetIdentity() {
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error("Could not list Supabase identities.");
    const target = data.users.find(
      (user) => user.email?.trim().toLowerCase() === targetEmail,
    );
    if (target) return target;
    if (data.users.length < perPage) return null;
    page += 1;
  }
}

try {
  const identity = await findTargetIdentity();
  if (!identity) {
    throw new Error(`No Supabase identity exists for ${targetEmail}.`);
  }

  const profileResult = await pool.query(
    'SELECT "userId", "role", "isActive" FROM "UserProfile" WHERE "userId" = $1',
    [identity.id],
  );
  const profile = profileResult.rows[0];
  if (!profile) throw new Error("The target identity has no application profile.");

  const ownerResult = await pool.query(
    'SELECT "userId" FROM "UserProfile" WHERE "role" = \'OWNER\'',
  );
  const existingOwnerIds = ownerResult.rows.map((row) => row.userId);
  if (existingOwnerIds.some((id) => id !== identity.id)) {
    throw new Error("Another Owner profile already exists; no changes were made.");
  }
  if (profile.role === "OWNER") {
    if (!profile.isActive || existingOwnerIds.length !== 1) {
      throw new Error("The existing Owner profile is not in a valid enabled state.");
    }
    console.log(`${targetEmail} is already the enabled Owner. No changes are needed.`);
    process.exitCode = 0;
  } else {
    if (profile.role !== "ADMIN" || !profile.isActive) {
      throw new Error("The target must have an enabled Administrator profile.");
    }

    if (!apply) {
      console.log("Dry run: no changes were made.");
      console.log(`Project: ${expectedProjectRef}`);
      console.log(`Identity: ${targetEmail} (${identity.id})`);
      console.log("Profile: enabled Administrator → Owner");
      console.log("Run with --apply only after Owner-aware code is live everywhere using this database.");
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock($1, $2)", [1431520338, 1]);
        const lockedProfileResult = await client.query(
          'SELECT "userId", "displayName", "role", "isActive" FROM "UserProfile" WHERE "userId" = $1 FOR UPDATE',
          [identity.id],
        );
        const lockedProfile = lockedProfileResult.rows[0];
        const lockedOwnersResult = await client.query(
          'SELECT "userId" FROM "UserProfile" WHERE "role" = \'OWNER\' FOR UPDATE',
        );
        const lockedOwnerIds = lockedOwnersResult.rows.map((row) => row.userId);

        if (lockedOwnerIds.some((id) => id !== identity.id)) {
          throw new Error("Another Owner profile already exists; no changes were made.");
        }
        if (lockedProfile?.role === "OWNER" && lockedProfile.isActive && lockedOwnerIds.length === 1) {
          await client.query("COMMIT");
          console.log(`${targetEmail} is already the enabled Owner. No changes were needed.`);
        } else if (
          lockedProfile?.role !== "ADMIN" ||
          !lockedProfile.isActive ||
          lockedOwnerIds.length !== 0
        ) {
          throw new Error("The target is no longer an enabled Administrator; no changes were made.");
        } else {
          await client.query(
            'UPDATE "UserProfile" SET "role" = \'OWNER\', "updatedAt" = NOW() WHERE "userId" = $1',
            [identity.id],
          );
          await appendCliAccountAudit(client, {
            actor: { type: "SYSTEM", id: "system:promote-owner", name: "System / Owner promotion", role: null },
            profile: lockedProfile, action: "OWNER_PROMOTED", correlationId: randomUUID(),
            details: { before: { role: "ADMIN" }, after: { role: "OWNER" } },
          });
          await client.query("COMMIT");
          console.log(`${targetEmail} was promoted to Owner in project ${expectedProjectRef}.`);
          console.log("No Supabase credentials or historical relationships were changed.");
        }
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  }
} catch {
  console.error("Owner promotion failed. Check configuration and account eligibility.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
