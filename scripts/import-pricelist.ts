import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { parsePricelistCsv } from "../lib/catalog/pricelist";
import { importCatalog } from "./catalog-import";

const databaseUrl = process.env.DATABASE_URL;
const csvPath = join(dirname(fileURLToPath(import.meta.url)), "..", "catalog.local.csv");
if (!databaseUrl) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
async function main() {
  const variants = parsePricelistCsv(await readFile(csvPath, "utf8"));
  const result = await importCatalog(pool, variants, process.argv.includes("--unavailable-only"));
  console.log(`Catalog import ${result.correlationId} complete: ${result.selected} SKUs (${result.inserted} inserted, ${result.updated} updated, ${result.unchanged} unchanged). Stock, reorder levels, and archive status were left unchanged on existing rows. Backfilled coverage on ${result.coverageBackfilled} selected roof sheets.`);
}
main().catch(() => {
  // Database exceptions can contain connection details or business CSV values.
  console.error("[catalog] Import failed; its material changes and audit events were rolled back.");
  process.exitCode = 1;
}).finally(async () => { await pool.end(); });
