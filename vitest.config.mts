import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { requireAuditTestDatabases } from "./scripts/audit-test-environment.mjs";

requireAuditTestDatabases(process.env);

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
    },
  },
});
