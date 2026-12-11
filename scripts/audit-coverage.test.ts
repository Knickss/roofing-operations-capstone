import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "../lib/audit/registry";
import { AUDIT_COVERAGE, AUDIT_EXCLUSIONS, COMPATIBILITY_ONLY_ACTIONS } from "./audit-coverage";

const root = path.resolve(import.meta.dirname, "..");
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    return entry.isDirectory() ? files(name) : [name];
  });
}

describe("reviewed audit coverage inventory", () => {
  it("requires review of every mutation route and credential/export GET entrypoint", () => {
    const found: string[] = [];
    for (const file of files(path.join(root, "app")).filter((file) => file.endsWith(`${path.sep}route.ts`))) {
      const url = "/" + path.relative(path.join(root, "app"), path.dirname(file)).split(path.sep).join("/");
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      for (const statement of source.statements) {
        if (!ts.isFunctionDeclaration(statement) || !statement.name ||
            !statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
        const method = statement.name.text;
        if (["POST", "PUT", "PATCH", "DELETE"].includes(method) ||
            method === "GET" && (url.endsWith("/export") || ["/auth/callback", "/auth/disabled"].includes(url))) found.push(`${method} ${url}`);
      }
    }
    const covered = AUDIT_COVERAGE.flatMap((group) => [...group.routes]);
    expect(new Set(covered).size).toBe(covered.length);
    expect(found.sort()).toEqual([...covered, ...Object.keys(AUDIT_EXCLUSIONS)].sort());
  });
  it("requires every registry action to have reviewed production or compatibility coverage", () => {
    expect([...new Set([...AUDIT_COVERAGE.flatMap((group) => [...group.actions]), ...COMPATIBILITY_ONLY_ACTIONS])].sort())
      .toEqual(Object.keys(AUDIT_ACTIONS).sort());
  });
  it("keeps coverage evidence tied to existing writers and real PostgreSQL suites", () => {
    for (const group of AUDIT_COVERAGE) {
      for (const file of [...group.writers, ...group.tests, ...("scripts" in group ? group.scripts : [])]) expect(existsSync(path.join(root, file)), file).toBe(true);
      expect(group.tests.some((file) => file.endsWith(".integration.test.ts"))).toBe(true);
      expect(group.note.length).toBeGreaterThan(40);
    }
  });
});
