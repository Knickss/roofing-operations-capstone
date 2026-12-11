import pg from "pg";
import { applyPanelCatalog, assertPanelCatalogTargetUrl, previewPanelCatalog } from "./panel-catalog-setup";

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply" && !/^--preview=[a-f0-9]{64}$/.test(arg) && !/^--target-project=[a-z0-9]{20}$/.test(arg)) ||
    args.filter((arg) => arg === "--apply").length > 1 || args.filter((arg) => arg.startsWith("--preview=")).length > 1 ||
    args.filter((arg) => arg.startsWith("--target-project=")).length > 1) {
    throw new Error("Preview with an optional --target-project=<confirmed Supabase ref>; apply with --apply --preview=<fingerprint> and the same target.");
  }
  const apply = args.includes("--apply");
  const fingerprint = args.find((arg) => arg.startsWith("--preview="))?.slice("--preview=".length);
  if (apply !== Boolean(fingerprint)) throw new Error("Applying requires the fingerprint from a prior read-only preview.");
  const connectionString = process.env.PANEL_CATALOG_DATABASE_URL;
  const ref = args.find((arg) => arg.startsWith("--target-project="))?.slice("--target-project=".length);
  const target = ref ? { supabaseProjectRef: ref } : undefined;
  assertPanelCatalogTargetUrl(connectionString, target);
  const pool = new pg.Pool({ connectionString });
  try {
    if (apply && fingerprint) console.log(JSON.stringify(await applyPanelCatalog(pool, fingerprint, target), null, 2));
    else {
      const plan = await previewPanelCatalog(pool, target);
      console.log(JSON.stringify({ ...(ref ? { targetProject: ref } : {}), fingerprint: plan.fingerprint,
        entries: plan.entries.map(({ sku, action, changes, reason }) => ({ sku, action, changes, reason })) }, null, 2));
    }
  } finally { await pool.end(); }
}

main().catch((error: unknown) => {
  // Database exceptions may contain connection details. Only setup errors are
  // useful here; inspect conflicts through the credential-free preview output.
  console.error(error instanceof Error && !('code' in error) ? error.message : "Panel catalog setup failed; changes and audit events were rolled back.");
  process.exitCode = 1;
});
