import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { calculateEstimate } from "../estimator/calculate-estimate";
import { estimatorMaterial } from "../estimator/test-fixtures";
import { roofSheetAuditPreview } from "../roof-sheet-requirements";
import { auditActorFromProfile, validateAuditEvent } from "./contract";
import { auditActorProfile, legacyAuditRecord } from "./test-fixtures";
import { AUDIT_ACTIONS } from "./registry";
import { validateAuditValue } from "./schema";
import { presentAuditDetails } from "./presentation";
import { readAuditEvent } from "./read";
import { quotationItemsDigest } from "../quotations/audit";

const estimate = () => calculateEstimate({ materials: [estimatorMaterial({ id: "roof", unitType: "METER", category: "ROOFING",
  effectiveCoverage: 1, ffdEligible: false })], roofTakeoffs: Array.from({ length: 8 }, (_, i) => ({
  id: `roof-${i}`, label: `Roof ${i}`, materialId: "roof", widthM: 1, lengthM: i + 1, pitchDegrees: 0, lengthMode: "SLOPE_LENGTH",
})) });

describe("roof sheets in append-only audit contracts", () => {
  it("preserves the Phase 2 category-only migration contract", () => {
    const sql = readFileSync(new URL("../../prisma/migrations/20261012080000_add_steel_decking_inventory_export_contract/migration.sql", import.meta.url), "utf8");
    expect(sql).not.toMatch(/DROP\s|DELETE\s|UPDATE\s+public/i);
    const previousSql = readFileSync(new URL("../../prisma/migrations/20261009081000_add_quotation_csv_export_audit_contract/migration.sql", import.meta.url), "utf8");
    const next = JSON.parse(sql.split("$audit_json$")[1]);
    const categories = next.actions.INVENTORY_CSV_GENERATED.details.properties.filters.properties.category.inner.values as string[];
    expect(categories).toContain("STEEL_DECKING");
    next.actions.INVENTORY_CSV_GENERATED.details.properties.filters.properties.category.inner.values = categories.filter((category) => category !== "STEEL_DECKING");
    expect(next).toEqual(JSON.parse(previousSql.split("$audit_json$")[1]));
  });

  it("accepts recorded quotation mobile numbers and historical events without them", () => {
    const saved = { id: "quote", reference: "QT-1", clientName: "Jamie", status: "Approved", totalAmount: 100,
      itemCount: 0, itemsDigest: "a".repeat(64), calculationDigest: null, roofLength: 0, roofWidth: 0,
      pitchDegrees: 15, gutterRun: 0, roofLengthMode: null, archive: null, itemsPreview: [] };
    const schema = AUDIT_ACTIONS.QUOTATION_ISSUED.details.properties.after;
    expect(() => validateAuditValue(saved, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...saved, clientPhone: "09123456789" }, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...saved, clientPhone: null }, schema)).not.toThrow();
    expect(() => validateAuditValue({ ...saved, clientPhone: "091234567890" }, schema)).toThrow();
  });

  it("accepts both new roof previews and historical item previews without optional metadata", () => {
    const result = estimate();
    const line = result.commercialLines[0];
    const saved = { id: "sale", reference: "INV-1", customerName: "Customer", totalAmount: 18000, amountPaid: 18000,
      remainingBalance: 0, status: "COMPLETED", fulfillment: "PICKUP", deliveryFee: 0, paymentDueAt: null,
      paymentCount: 1, itemCount: 1, itemsDigest: "a".repeat(64), itemsPreview: [{ materialId: "roof", name: "Ribtype",
        sku: null, unitType: "METER", quantity: 36, priceSold: 500, subtotal: 18000, selectedColor: null,
        ...roofSheetAuditPreview(line.roofSheetSnapshot) }] };
    const event = { action: "SALE_CHECKED_OUT", actor: auditActorFromProfile(auditActorProfile),
      target: { type: "SALE", id: "sale", name: "Customer", reference: "INV-1" }, outcome: "SUCCESS", source: "APP", eventKey: "sale:checkout:sale",
      details: { sale: saved, quotation: null, stockEffects: [], initialPayment: { id: "payment", reference: "PAY-1", sequence: 1,
        method: "CASH", amountApplied: 18000, amountTendered: 18000, changeDue: 0, paidAt: "2026-10-04T00:00:00Z" } } };
    expect(() => validateAuditEvent(event)).not.toThrow();
    const { roofSheets, ...historical } = saved.itemsPreview[0];
    expect(roofSheets?.batchCount).toBe(8);
    expect(() => validateAuditEvent({ ...event, details: { ...event.details, sale: { ...saved, itemsPreview: [historical] } } })).not.toThrow();
    expect(() => validateAuditValue({ ...saved, arbitrary: true }, AUDIT_ACTIONS.SALE_VOIDED.details.properties.before)).toThrow();
  });

  it("renders nested lengths and coverage using only the recorded payload", () => {
    const snapshot = estimate().commercialLines[0].roofSheetSnapshot!;
    const preview = { materialName: "Original Ribtype", quantity: 36, unitPrice: 500, ...roofSheetAuditPreview(snapshot) };
    const event = { ...readAuditEvent(legacyAuditRecord()), action: "QUOTATION_ISSUED", isLegacy: false, details: { after: { itemsPreview: [preview] } } };
    const sections = presentAuditDetails(event);
    expect(sections.filter((section) => section.title.includes("length batch"))).toHaveLength(3);
    const output = JSON.stringify(sections);
    for (const label of ["Roof sheets", "Sheet quantity", "Sheet length (m)", "Total linear meters billed", "3 of 8", "Rate / linear meter"]) expect(output).toContain(label);
    expect(output).not.toContain("Roof 7");
    const historical = { ...preview, roofSheets: undefined };
    expect(JSON.stringify(presentAuditDetails({ ...event, details: { after: { itemsPreview: [historical] } } }))).not.toContain("Roof sheets");
  });

  it("fingerprints changes in unpreviewed batches", () => {
    const snapshot = estimate().commercialLines[0].roofSheetSnapshot!;
    const changed = { ...snapshot, batches: snapshot.batches.map((batch, i) => i === 7 ? { ...batch, sourceRoofLabel: "Renamed last roof" } : batch) };
    expect(roofSheetAuditPreview(snapshot)).toEqual(roofSheetAuditPreview(changed));
    expect(quotationItemsDigest([{ roofSheetSnapshot: snapshot }])).not.toBe(quotationItemsDigest([{ roofSheetSnapshot: changed }]));
  });
});
