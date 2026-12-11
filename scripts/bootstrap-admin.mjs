import { randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { appendCliAccountAudit } from "./account-audit.mjs";
import { runCliProviderOperation } from "./provider-operations.mjs";

const auditActor = { type: "SYSTEM", id: "system:bootstrap-admin", name: "System / Administrator bootstrap", role: null };
const correlationId = randomUUID();

const email = process.argv[2]?.trim().toLowerCase();
const password = process.argv[3];
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const databaseUrl = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
  console.error("Usage: npm run bootstrap:admin -- admin@example.com 'SecurePass1!'");
  process.exit(1);
}
if (!url || !secretKey || !databaseUrl) {
  console.error(
    "NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, and DIRECT_URL or DATABASE_URL are required.",
  );
  process.exit(1);
}

const supabase = createClient(url, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const pool = new pg.Pool({ connectionString: databaseUrl });
let createdUserId = null;
let passwordOutcome = null;

async function findIdentityByEmail() {
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error("Could not list Supabase identities.");
    const user = data.users.find(
      (candidate) => candidate.email?.trim().toLowerCase() === email,
    );
    if (user) return user;
    if (data.users.length < perPage) return null;
    page += 1;
  }
}

const client = await pool.connect();
let transactionOpen = false;
try {
  // Preserve the Owner eligibility guard across HTTP without row/transaction
  // locks that would block the provider's synchronous capture/invalidation.
  await client.query("SELECT pg_advisory_lock($1, $2)", [1431520338, 1]);
  const existingUser = await findIdentityByEmail();

  await client.query("BEGIN");
  transactionOpen = true;
  await client.query("SELECT pg_advisory_xact_lock($1, $2)", [1431520338, 1]);

  let previousProfile = null;
  if (existingUser) {
    const profileResult = await client.query(
      'SELECT "userId", "displayName", "role", "isActive" FROM "UserProfile" WHERE "userId" = $1 FOR UPDATE',
      [existingUser.id],
    );
    previousProfile = profileResult.rows[0] ?? null;
    if (previousProfile?.role === "OWNER") {
      throw new Error("Refusing to change the password or role of the current Owner.");
    }
  }

  // End the eligibility transaction before HTTP. Phase 6's provider triggers
  // must be able to read/update this profile from their separate connection.
  await client.query("COMMIT");
  transactionOpen = false;

  let user = existingUser;
  if (!user) {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) {
      throw new Error("Supabase could not create the bootstrap account.");
    }
    user = data.user;
    createdUserId = user.id;
    console.log(`Created account for ${email}.`);
  } else {
    const result = await runCliProviderOperation(pool, auditActor,
      previousProfile ?? { userId: user.id, displayName: null, role: null },
      (signal) => {
        // Supabase's admin SDK has no per-call signal argument; the scoped
        // client applies it to its transport without retaining credentials.
        const mutation = createClient(url, secretKey, { auth: { autoRefreshToken: false, persistSession: false },
          global: { fetch: (input, init) => fetch(input, { ...init, signal }) } });
        return mutation.auth.admin.updateUserById(user.id, { password });
      });
    passwordOutcome = result.providerOutcome;
    if (passwordOutcome !== "PROVIDER_ACKNOWLEDGED" || !result.journalRecorded) {
      throw new Error("Bootstrap password request did not finish.");
    }
    console.log(`Supabase accepted the password update for ${email}.`);
  }

  await client.query("BEGIN");
  transactionOpen = true;
  await client.query("SELECT pg_advisory_xact_lock($1, $2)", [1431520338, 1]);
  // Re-read governance state after the provider boundary. A concurrent Owner
  // promotion cannot be overwritten, and role audit snapshots remain accurate.
  const currentProfile = await client.query('SELECT "userId", "displayName", "role", "isActive" FROM "UserProfile" WHERE "userId" = $1 FOR UPDATE', [user.id]);
  previousProfile = currentProfile.rows[0] ?? null;
  if (previousProfile?.role === "OWNER") throw new Error("Refusing to change the role of the current Owner.");

  const profileResult = await client.query(
    `INSERT INTO "UserProfile" ("userId", "role", "isActive", "createdAt", "updatedAt")
     VALUES ($1, 'ADMIN', true, NOW(), NOW())
     ON CONFLICT ("userId")
     DO UPDATE SET "role" = 'ADMIN', "updatedAt" = CASE WHEN "UserProfile"."role" <> 'ADMIN' THEN NOW() ELSE "UserProfile"."updatedAt" END
       WHERE "UserProfile"."role" <> 'OWNER'
     RETURNING "userId", "displayName", "role", "isActive"`,
    [user.id],
  );
  if (profileResult.rowCount !== 1) {
    throw new Error("Refusing to change the role of an Owner account.");
  }

  const roleChanged = !previousProfile || previousProfile.role !== "ADMIN";
  const profile = profileResult.rows[0];
  if (roleChanged) {
    await appendCliAccountAudit(client, {
      actor: auditActor, profile: previousProfile ?? profile, correlationId,
      action: previousProfile ? "ROLE_CHANGED" : "ACCOUNT_CREATED",
      details: previousProfile
        ? { before: { role: previousProfile.role }, after: { role: "ADMIN" } }
        : { profile: { displayName: profile.displayName, role: profile.role, isActive: profile.isActive } },
    });
  }

  await client.query("COMMIT");
  transactionOpen = false;
  console.log(`${email} is now an administrator.`);
  console.log("The user can sign in at /login with the password you provided.");
} catch {
  if (transactionOpen) await client.query("ROLLBACK");
  if (createdUserId) {
    let cleanupFailed = false;
    try {
      const { error } = await supabase.auth.admin.deleteUser(createdUserId);
      cleanupFailed = Boolean(error);
    } catch { cleanupFailed = true; }
    if (cleanupFailed) console.error("Incomplete authentication account could not be removed. Contact your system administrator before retrying.");
  }
  console.error(
    passwordOutcome === "PROVIDER_ACKNOWLEDGED"
      ? "Administrator setup failed after Supabase accepted the password update; the password may already be changed."
      : passwordOutcome === "OUTCOME_UNKNOWN"
        ? "Administrator setup could not confirm the password update; it may already be changed. Inspect the provider operation before retrying."
      : "Administrator bootstrap failed. Check configuration and account eligibility.",
  );
  process.exitCode = 1;
} finally {
  await client.query("SELECT pg_advisory_unlock($1, $2)", [1431520338, 1]);
  client.release();
  await pool.end();
}
