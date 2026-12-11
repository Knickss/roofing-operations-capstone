// Existing .mjs commands are a Node 24 boundary; native type stripping shares
// the same secret-free response classifier/deadline with the TypeScript journal.
import { observeProviderRequest, PROVIDER_OPERATION_DIAGNOSTICS } from "../lib/auth/provider-request.ts";

export async function runCliProviderOperation(pool, actor, profile, invoke, timeoutMs) {
  // These root-pool queries each COMMIT before HTTP. Database triggers validate
  // the closed contract and one-use dispatch; no transaction holds profile locks.
  const { rows } = await pool.query(`INSERT INTO public."ProviderOperation"
    (action, "actorType", "actorId", "actorName", "actorRole", "subjectId", "subjectName", "subjectRole", source, context)
    VALUES ('PASSWORD_RESET', $1, $2, $3, $4, $5, $6, $7, 'CLI', '{}'::jsonb) RETURNING id`,
  [actor.type, actor.id, actor.name, actor.role, profile.userId, profile.displayName, profile.role]);
  const operationId = rows[0].id;
  await pool.query(`INSERT INTO public."ProviderOperationObservation" ("operationId", kind) VALUES ($1, 'DISPATCH_STARTED')`, [operationId]);
  const observation = await observeProviderRequest(invoke, timeoutMs);
  if (observation.kind === "OUTCOME_UNKNOWN") console.error(PROVIDER_OPERATION_DIAGNOSTICS.uncertain);
  let journalRecorded = true;
  try {
    await pool.query(`INSERT INTO public."ProviderOperationObservation" ("operationId", kind, "reasonCode") VALUES ($1, $2, $3)`,
      [operationId, observation.kind, observation.reasonCode]);
  } catch {
    journalRecorded = false;
    console.error(PROVIDER_OPERATION_DIAGNOSTICS.resultNotRecorded);
  }
  return { operationId, providerOutcome: observation.kind, journalRecorded };
}
