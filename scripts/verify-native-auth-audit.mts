import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import pg from "pg";

// Deliberately fixed, isolated targets. No environment/CLI URL or key overrides.
// This runner performs fault injection and must never target a hosted project.
const authUrl = "http://127.0.0.1:55999";
const mailUrl = "http://127.0.0.1:58025";
const databaseUrl = "postgresql://postgres:local-audit-postgres-only@127.0.0.1:55445/audit_native";
const jwtSecret = "local-audit-verification-only-keep-out-of-production-20261003";
const version = "v2.197.0";
type ProviderState = { email: string; encrypted_password: string; banned_until: Date | null;
  deleted_at: Date | null; authVersion: number; live_sessions: number };
const command = process.argv[2];
assert(process.argv.length === 3 && ["--prepare", "--verify"].includes(command),
  "Usage: node scripts/verify-native-auth-audit.mts --prepare|--verify");
const db = new pg.Client({ connectionString: databaseUrl });
const checks: { scenario: string; status: "PASS"; httpStatus?: number }[] = [];
let scenario = "local fixture identity";
const pass = (name: string, httpStatus?: number) => checks.push({ scenario: name, status: "PASS", ...(httpStatus ? { httpStatus } : {}) });

function serviceToken() {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part({ role: "service_role", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${unsigned}.${createHmac("sha256", jwtSecret).update(unsigned).digest("base64url")}`;
}
async function http(path: string, method = "GET", body?: object, token?: string, expected = 200) {
  const response = await fetch(`${authUrl}${path}`, { method, redirect: "manual", signal: AbortSignal.timeout(15_000),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.equal(response.status, expected, `${scenario}: unexpected HTTP status`);
  const value: unknown = await response.json();
  assert(value && typeof value === "object", `${scenario}: expected a JSON object`);
  return value as Record<string, unknown>; // Validated provider JSON boundary; never printed.
}
function stringField(value: Record<string, unknown>, key: string) {
  assert.equal(typeof value[key], "string", `${scenario}: missing ${key}`);
  return value[key] as string;
}
const eventCount = async (id: string, action: string) => Number((await db.query(
  'SELECT count(*) FROM public."AccountChangeLog" WHERE "subjectId"=$1 AND action=$2', [id, action])).rows[0].count);
const state = async (id: string) => (await db.query<ProviderState>(`SELECT u.email, u.encrypted_password, u.banned_until,
  u.deleted_at, p."authVersion", (SELECT count(*)::int FROM public."LoginSession" s
    WHERE s."userId"=u.id AND s."revokedAt" IS NULL) AS live_sessions
  FROM auth.users u JOIN public."UserProfile" p ON p."userId"=u.id WHERE u.id=$1`, [id])).rows[0];

async function account() {
  const email = `audit-${randomUUID()}@local.invalid`;
  const password = `Local-only-${randomUUID()}!`;
  const user = await http("/admin/users", "POST", { email, password, email_confirm: true }, serviceToken());
  const id = stringField(user, "id");
  await db.query('INSERT INTO public."UserProfile" ("userId","displayName",role,"updatedAt") VALUES ($1,\'Native fixture\',\'EMPLOYEE\',now())', [id]);
  return { id, email, password };
}
async function session(id: string, purpose = "LOGIN", verified = true) {
  await db.query(`INSERT INTO public."LoginSession" (id,"userId","supabaseSessionId","tokenHash",purpose,"authVersion",role,email,"verifiedAt","expiresAt")
    SELECT $1,p."userId",$2,$3,$4::public."LoginSessionPurpose",p."authVersion",p.role,'local@local.invalid',
      CASE WHEN $5::boolean THEN now() ELSE NULL END,now()+interval '1 hour' FROM public."UserProfile" p WHERE p."userId"=$6`,
  [randomUUID(), randomUUID(), randomUUID().replaceAll("-", "").padEnd(64, "0"), purpose, verified, id]);
}
async function login(email: string, password: string) {
  return stringField(await http("/token?grant_type=password", "POST", { email, password }), "access_token");
}
async function mailLinks(recipient: string) {
  const response = await fetch(`${mailUrl}/api/v1/messages`, { signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200);
  const list = await response.json() as { messages: { ID: string; To: { Address: string }[] }[] };
  const messages = list.messages.filter((message) => message.To.some((address) => address.Address === recipient));
  const links: string[] = [];
  for (const message of messages) {
    const detail = await (await fetch(`${mailUrl}/api/v1/message/${message.ID}`)).json() as { HTML: string };
    for (const match of detail.HTML.matchAll(/href="([^"]+)"/g)) {
      const link = match[1].replaceAll("&amp;", "&");
      const parsed = new URL(link);
      if (parsed.origin === authUrl && parsed.pathname === "/verify") links.push(link);
    }
  }
  assert(links.length > 0, `${scenario}: no local confirmation link received`);
  return links;
}
async function confirm(link: string) {
  const parsed = new URL(link);
  assert.equal(parsed.origin, authUrl, "Confirmation must stay on the local Auth service");
  const response = await fetch(link, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 303, `${scenario}: confirmation redirect`);
  const location = response.headers.get("location");
  assert(location, `${scenario}: missing redirect`);
  const redirect = new URL(location);
  assert.equal(redirect.origin, authUrl);
  const fragment = new URLSearchParams(redirect.hash.slice(1));
  assert(!fragment.has("error"), `${scenario}: provider confirmation rejected`);
  return fragment.get("access_token");
}
async function fault(action: string | null) {
  await db.query("SELECT set_config('roofing.native_fault', $1, false)", [action ?? ""]);
  // Auth uses other pooled connections, so use a fixture-only guard table.
  await db.query("UPDATE auth.roofing_native_fault SET action=$1", [action]);
}
async function rejection(id: string, action: string, request: () => Promise<Response>) {
  const before = await state(id);
  const oldEvents = Number((await db.query('SELECT count(*) FROM public."AccountChangeLog"')).rows[0].count);
  const oldNative = Number((await db.query("SELECT count(*) FROM auth.audit_log_entries")).rows[0].count);
  await fault(action);
  try {
    const response = await request();
    assert.equal(response.status, 500, `${scenario}: provider must fail closed`);
    assert.deepEqual(await state(id), before, `${scenario}: provider state/session rollback`);
    assert.equal(Number((await db.query('SELECT count(*) FROM public."AccountChangeLog"')).rows[0].count), oldEvents);
    assert.equal(Number((await db.query("SELECT count(*) FROM auth.audit_log_entries")).rows[0].count), oldNative);
    pass(scenario, response.status);
  } finally { await fault(null); }
}
const request = (path: string, body: object, token?: string, method = "PUT") => fetch(`${authUrl}${path}`, {
  method, redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});

await db.connect();
try {
  assert.equal((await db.query("SELECT shobj_description(oid,'pg_database') AS marker FROM pg_database WHERE datname=current_database()")).rows[0].marker,
    "Roofing isolated native audit verification fixture", "Refusing an unmarked database");
  assert.equal(stringField(await http("/health"), "version"), version);
  if (command === "--prepare") {
    const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: databaseUrl, DIRECT_URL: databaseUrl }, encoding: "utf8", windowsHide: true, timeout: 60_000,
    });
    assert.equal(result.status, 0, "Local native fixture migration deployment failed");
    console.log("Local native Auth fixture prepared; all Prisma migrations applied.");
  } else {
    const baseline = (await db.query('SELECT id,to_jsonb(a) AS record FROM public."AccountChangeLog" a ORDER BY id')).rows;
    // Only this explicitly marked fixture installs the temporary rejection guard.
    await db.query(`CREATE TABLE auth.roofing_native_fault (action text);
      INSERT INTO auth.roofing_native_fault VALUES (NULL);
      CREATE FUNCTION public.roofing_native_fault() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
        BEGIN IF NEW.action = (SELECT action FROM auth.roofing_native_fault) THEN
          RAISE EXCEPTION 'Local native audit rejection'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER roofing_native_fault BEFORE INSERT ON public."AccountChangeLog" FOR EACH ROW EXECUTE FUNCTION public.roofing_native_fault()`);
    try {
      scenario = "native password update and same-transaction fallback suppression";
      const user = await account();
      await session(user.id); await session(user.id, "LOGIN", false); await session(user.id, "RECOVERY");
      let token = await login(user.email, user.password);
      const newPassword = `Changed-local-${randomUUID()}!`;
      await http("/user", "PUT", { password: newPassword }, token);
      assert.equal(await eventCount(user.id, "PASSWORD_CHANGED"), 1);
      assert.equal(await eventCount(user.id, "CREDENTIAL_STORAGE_CHANGED"), 0);
      assert.equal((await state(user.id)).live_sessions, 0);
      assert.equal((await state(user.id)).authVersion, 1);
      assert.equal(Number((await db.query("SELECT count(*) FROM auth.audit_log_entries WHERE payload::jsonb->>'action'='user_updated_password' AND payload::jsonb->>'actor_id'=$1", [user.id])).rows[0].count), 1);
      pass(scenario, 200);

      scenario = "external hard and soft deletion retain audit history and invalidate app sessions";
      for (const soft of [true, false]) {
        const removed = await account();
        await session(removed.id, "RECOVERY");
        await http(`/admin/users/${removed.id}`, "DELETE", { should_soft_delete: soft }, serviceToken());
        assert.equal(await eventCount(removed.id, "AUTH_ACCOUNT_DELETED"), 1);
        assert.equal(Number((await db.query('SELECT count(*) FROM public."LoginSession" WHERE "userId"=$1 AND "revokedAt" IS NULL', [removed.id])).rows[0].count), 0);
        assert.equal(Number((await db.query('SELECT count(*) FROM public."UserProfile" WHERE "userId"=$1 AND "isActive"', [removed.id])).rows[0].count), 1);
      }
      pass(scenario, 200);

      scenario = "recovery request database logging and local email delivery";
      await http("/recover", "POST", { email: user.email });
      assert.equal(await eventCount(user.id, "RECOVERY_REQUESTED"), 1);
      const recoveryLink = (await mailLinks(user.email)).find((link) => new URL(link).searchParams.get("type") === "recovery");
      assert(recoveryLink);
      token = (await confirm(recoveryLink))!;
      assert(token);
      await http("/user", "PUT", { password: user.password }, token);
      assert.equal(await eventCount(user.id, "PASSWORD_CHANGED"), 2);
      assert.equal(await eventCount(user.id, "CREDENTIAL_STORAGE_CHANGED"), 0);
      pass(scenario, 200);

      scenario = "secure email change partial and final confirmation";
      token = await login(user.email, user.password);
      await session(user.id);
      const nextEmail = `changed-${randomUUID()}@local.invalid`;
      const emailBefore = await state(user.id);
      await http("/user", "PUT", { email: nextEmail }, token);
      assert.equal(await eventCount(user.id, "EMAIL_CHANGED"), 0);
      await confirm((await mailLinks(user.email)).find((link) => new URL(link).searchParams.get("type") === "email_change")!);
      assert.equal(await eventCount(user.id, "EMAIL_CHANGED"), 0);
      assert.equal((await state(user.id)).authVersion, emailBefore.authVersion);
      await confirm((await mailLinks(nextEmail))[0]);
      assert.equal(await eventCount(user.id, "EMAIL_CHANGED"), 1);
      assert.equal((await state(user.id)).email, nextEmail);
      assert.equal((await state(user.id)).live_sessions, 0);
      pass(scenario, 303);

      scenario = "external administrative password, email, ban and unban transitions";
      const external = await account();
      await session(external.id);
      await http(`/admin/users/${external.id}`, "PUT", { password: newPassword, email: nextEmail.replace("changed-", "external-") }, serviceToken());
      assert.equal(await eventCount(external.id, "CREDENTIAL_STORAGE_CHANGED"), 1);
      assert.equal(await eventCount(external.id, "PASSWORD_CHANGED"), 0);
      assert.equal(await eventCount(external.id, "EMAIL_CHANGED"), 1);
      assert.equal((await state(external.id)).live_sessions, 0);
      await http(`/admin/users/${external.id}`, "PUT", { ban_duration: "1h" }, serviceToken());
      await http(`/admin/users/${external.id}`, "PUT", { ban_duration: "none" }, serviceToken());
      assert.equal(await eventCount(external.id, "AUTH_ACCOUNT_BAN_CHANGED"), 2);
      assert.equal((await state(external.id)).live_sessions, 0);
      pass(scenario, 200);

      for (const action of ["PASSWORD_CHANGED", "RECOVERY_REQUESTED", "EMAIL_CHANGED", "CREDENTIAL_STORAGE_CHANGED", "ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"]) {
        const failed = await account();
        const failedToken = await login(failed.email, failed.password);
        await session(failed.id);
        scenario = `HTTP rollback on ${action} audit rejection`;
        await rejection(failed.id, action, () => ["PASSWORD_CHANGED", "ACCOUNT_SESSIONS_INVALIDATED", "SESSION_REVOKED"].includes(action)
          ? request("/user", { password: newPassword }, failedToken)
          : action === "RECOVERY_REQUESTED" ? request("/recover", { email: failed.email }, undefined, "POST")
            : request(`/admin/users/${failed.id}`, action === "EMAIL_CHANGED" ? { email: `failed-${randomUUID()}@local.invalid` } : { password: newPassword }, serviceToken()));
        await http("/user", "PUT", { password: newPassword }, failedToken);
        assert.equal(await eventCount(failed.id, "PASSWORD_CHANGED"), 1);
      }

      scenario = "application revocation remains available during audit rejection";
      const revoked = await account();
      await session(revoked.id);
      await fault("SESSION_REVOKED");
      await db.query("BEGIN");
      try {
        await db.query('GRANT SELECT, UPDATE ON public."LoginSession" TO roofing_app');
        await db.query("SET LOCAL SESSION AUTHORIZATION roofing_app");
        await db.query('UPDATE public."LoginSession" SET "revokedAt"=now() WHERE "userId"=$1', [revoked.id]);
        await db.query("RESET SESSION AUTHORIZATION");
        await db.query("COMMIT");
      } catch (error) { await db.query("ROLLBACK"); throw error; }
      finally { await fault(null); }
      assert.equal((await state(revoked.id)).live_sessions, 0);
      assert.equal(await eventCount(revoked.id, "SESSION_REVOKED"), 0);
      pass(scenario);

      scenario = "no captured secrets and all pre-existing audit records preserved";
      const captured = JSON.stringify((await db.query('SELECT to_jsonb(a) AS record FROM public."AccountChangeLog" a')).rows);
      for (const privateValue of [user.password, newPassword, user.email, nextEmail, token]) assert(!captured.includes(privateValue));
      const retained = (await db.query('SELECT id,to_jsonb(a) AS record FROM public."AccountChangeLog" a WHERE id=ANY($1::text[]) ORDER BY id', [baseline.map((row) => row.id)])).rows;
      assert.deepEqual(retained, baseline);
      pass(scenario);
    } finally {
      await fault(null);
      await db.query('DROP TRIGGER roofing_native_fault ON public."AccountChangeLog"; DROP FUNCTION public.roofing_native_fault(); DROP TABLE auth.roofing_native_fault');
    }
    const report = { verifiedAt: new Date().toISOString(), environment: "isolated local Docker", authVersion: version,
      nativeDatabaseLoggingEnabled: true, externalEmailDelivery: false, checks };
    await mkdir("node_modules/.cache", { recursive: true });
    await writeFile("node_modules/.cache/audit-native-evidence.json", JSON.stringify(report, null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY,
        `## Native Auth verification evidence\n\n${checks.length} scenarios passed. Full sanitized report:\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`);
    }
    console.log(JSON.stringify(report, null, 2));
  }
} catch {
  // Provider bodies, request credentials, mail links, native rows and hashes stay private.
  console.error(`Local native audit verification failed during: ${scenario}.`);
  process.exitCode = 1;
} finally { await db.end(); }
