import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { auditSqlContract } from "./sql-contract";

const sql = readFileSync(new URL("../../prisma/migrations/20261014020000_add_configurable_moulding_length/migration.sql", import.meta.url), "utf8");

describe("configurable moulding length audit contract", () => {
  it("only adds the optional usable length to the eight material snapshots", () => {
    const previousSql = readFileSync(new URL("../../prisma/migrations/20261012141000_add_panel_quotation_audit_contract/migration.sql", import.meta.url), "utf8");
    const expected = JSON.parse(previousSql.split("$audit_json$")[1]) as ReturnType<typeof auditSqlContract>;
    let snapshots = 0;
    for (const action of ["MATERIAL_CREATED", "MATERIAL_UPDATED", "MATERIAL_DELETED", "MATERIAL_ARCHIVED", "MATERIAL_RESTORED"] as const) {
      for (const state of Object.values(expected.actions[action].details.properties)) {
        if (state.type !== "object") continue;
        expect(state.properties).not.toHaveProperty("mouldingUsableLengthMm");
        Object.assign(state.properties, {
          mouldingUsableLengthMm: { type: "optional", inner: { type: "nullable", inner: {
            type: "number", integer: true, minimum: 1, maximum: 100000,
          } } },
        });
        snapshots++;
      }
    }
    expect(snapshots).toBe(8);
    expect(JSON.parse(sql.split("$audit_json$")[1])).toEqual(expected);
  });
});
