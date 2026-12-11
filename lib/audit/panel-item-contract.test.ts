import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { AUDIT_ACTIONS } from "./registry";
import { validateAuditValue } from "./schema";
import { calculateEstimate } from "../estimator/calculate-estimate";
import { spandrelMaterial, spandrelTakeoff } from "../estimator/test-fixtures";
import { itemMetadataAuditPreview } from "../estimator/item-audit";
import { quotationItemsDigest } from "../quotations/audit";
import { boundAuditPreview } from "./bounded-preview";

describe("panel item audit contracts", () => {
  it("preserves the historical migration that only extends draft/quotation/sale contracts", () => {
    const sql = readFileSync(new URL("../../prisma/migrations/20261012141000_add_panel_quotation_audit_contract/migration.sql", import.meta.url), "utf8");
    const next = JSON.parse(sql.split("$audit_json$")[1]);
    expect(sql).not.toMatch(/DROP\s|DELETE\s|UPDATE\s+public/i);
    const previous = JSON.parse(readFileSync(new URL("../../prisma/migrations/20261012080000_add_steel_decking_inventory_export_contract/migration.sql", import.meta.url), "utf8").split("$audit_json$")[1]);
    expect(next.envelope).toEqual(previous.envelope);
    expect(next.legacyActions).toEqual(previous.legacyActions);
    for (const [action, contract] of Object.entries(previous.actions)) {
      if (!action.startsWith("QUOTATION_") && !["SALE_CHECKED_OUT", "SALE_VOIDED"].includes(action)) expect(next.actions[action]).toEqual(contract);
    }
  });

  it("bounds previews while fingerprinting every batch and source ID", () => {
    const line = calculateEstimate({ materials: [spandrelMaterial()], spandrelTakeoffs: Array.from({ length: 8 }, (_, index) =>
      spandrelTakeoff({ id: `takeoff-${index}`, label: `Takeoff ${index}`, widthM: 1, panelLengthM: index + 1 })) }).commercialLines[0];
    const item = { ...line, unitTypeSnapshot: line.unitType };
    const preview = itemMetadataAuditPreview(item);
    expect(preview.panels?.batchCount).toBe(8);
    expect(preview.panels?.batchesPreview).toHaveLength(3);
    expect(preview.commercialSource?.takeoffIdsPreview).toHaveLength(3);
    const changed = { ...item, panelRequirementSnapshot: { ...line.panelRequirementSnapshot!, batches:
      line.panelRequirementSnapshot!.batches.map((batch, index) => index === 7 ? { ...batch, sourceTakeoffLabel: "Changed last" } : batch) } };
    expect(itemMetadataAuditPreview(changed)).toEqual(preview);
    expect(quotationItemsDigest([changed])).not.toBe(quotationItemsDigest([item]));
    const base = { materialId: line.materialId, materialName: null, sku: null, quantity: line.quantity, subtotal: line.subtotal,
      unitPrice: line.unitPrice, unitType: "METER", selectedColor: null };
    const schema = AUDIT_ACTIONS.QUOTATION_ISSUED.details.properties.after.properties.itemsPreview.items;
    expect(() => validateAuditValue(base, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...base, ...preview }, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...base, panels: { ...preview.panels, batchesPreview: Array(4).fill(preview.panels!.batchesPreview[0]) } }, schema)).toThrow();
    const saleBase = { materialId: line.materialId, name: "Original panel", sku: null, unitType: "METER", quantity: line.quantity,
      priceSold: line.unitPrice, subtotal: line.subtotal, selectedColor: null };
    const saleSchema = AUDIT_ACTIONS.SALE_VOIDED.details.properties.before.properties.itemsPreview.items;
    expect(() => validateAuditValue(saleBase, saleSchema)).not.toThrow();
    expect(() => validateAuditValue({ ...saleBase, ...preview }, saleSchema)).not.toThrow();
  });

  it("keeps before/after previews within the 16 KiB audit envelope for maximum Unicode labels", () => {
    const color = "🟣".repeat(50);
    const result = calculateEstimate({ materials: Array.from({ length: 3 }, (_, index) => spandrelMaterial({
      id: `panel-${index}`, allowedColors: [color],
    })), spandrelTakeoffs: Array.from({ length: 30 }, (_, index) => spandrelTakeoff({
      id: "🟣".repeat(126) + String(index).padStart(4, "0"), label: "🟣".repeat(256), materialId: `panel-${index % 3}`,
      selectedColor: color, widthM: 1, panelLengthM: 1,
    })) });
    const previews = result.commercialLines.map((line) => ({ materialId: line.materialId, materialName: "🟣".repeat(100),
      sku: "🟣".repeat(64), quantity: line.quantity, subtotal: line.subtotal, unitPrice: line.unitPrice, unitType: "METER",
      selectedColor: color, ...itemMetadataAuditPreview({ ...line, unitTypeSnapshot: line.unitType }) }));
    const state = { id: "quotation", reference: "QT-1", clientName: "🟣".repeat(100), status: "Pending", totalAmount: result.totals.totalAmount,
      itemCount: 3, itemsDigest: "a".repeat(64), calculationDigest: "b".repeat(64), roofLength: 0, roofWidth: 0, pitchDegrees: 15,
      gutterRun: 0, roofLengthMode: null, archive: null, itemsPreview: previews };
    const bounded = boundAuditPreview(state, "itemsPreview");
    expect(Buffer.byteLength(JSON.stringify({ before: bounded, after: bounded }), "utf8")).toBeLessThan(16_000);
    expect(bounded.itemsPreview.length).toBeLessThan(previews.length);
    expect(bounded.itemCount).toBe(3);
    expect(bounded.itemsDigest).toBe(state.itemsDigest);
    expect(() => validateAuditValue(bounded, AUDIT_ACTIONS.QUOTATION_ISSUED.details.properties.after)).not.toThrow();
  });
});
