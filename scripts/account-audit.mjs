// Existing Node .mjs commands are a JavaScript boundary. The database's closed
// audit validator enforces the same action/envelope contract as TypeScript.
export async function appendCliAccountAudit(client, { actor, profile, action, details, correlationId }) {
  const event = {
    actor, action, details, correlationId, source: "CLI", outcome: "SUCCESS",
    subject: { id: profile.userId, name: profile.displayName, role: profile.role },
    target: { type: "ACCOUNT", id: profile.userId, reference: profile.userId, name: profile.displayName, accountUserId: profile.userId },
  };
  const { rows } = await client.query(
    "SELECT id, inserted FROM public.roofing_append_audit_event($1::jsonb)",
    [JSON.stringify(event)],
  );
  if (!rows[0]) throw new Error("CLI account audit persistence failed.");
  return rows[0];
}
