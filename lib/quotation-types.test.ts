import { describe, expect, it } from "vitest";
import type { Quotation, QuotationSaleRef } from "./quotation-types";
import { createCommercialSourceSnapshot } from "./estimator/commercial-source";
import {
  canCollectQuotationBalance,
  canEditQuotation,
  canProcessQuotationSale,
  canonicalizeEditableQuotationStatus,
  isApprovedQuotationStatus,
  isConvertedQuotationStatus,
  isQuotationArchived,
  isQuotationLocked,
  isQuotationSalePaid,
  normalizeIssuedQuotationStatus,
  parseQuotationLifecycleView,
  quotationMatchesIssuedView,
  quotationStaffLabel,
  splitQuotationItems,
} from "./quotation-types";
import {
  ESTIMATOR_ALGORITHM,
  ESTIMATOR_ALGORITHM_VERSION,
  ESTIMATOR_SNAPSHOT_VERSION,
} from "./estimator/types";

function saleRef(overrides: Partial<QuotationSaleRef> = {}): QuotationSaleRef {
  return {
    id: "sale-1",
    invoiceNumber: "INV-1",
    createdAt: "2026-08-28T00:00:00.000Z",
    status: "COMPLETED",
    totalAmount: 100,
    amountPaid: 100,
    remainingBalance: 0,
    paymentDueAt: null,
    collectionState: "PAID",
    ...overrides,
  };
}

function quotation(overrides: Partial<Quotation> = {}): Quotation {
  return {
    id: "q-1",
    clientName: "Acme",
    totalAmount: 100,
    status: "Pending",
    roofLength: 0,
    roofWidth: 0,
    pitchDegrees: 15,
    gutterRun: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    items: [],
    ...overrides,
  };
}

describe("splitQuotationItems", () => {
  it("uses frozen sources when generated and manual mouldings share a material/color", () => {
    const item = { id: "generated", materialId: "moulding", selectedColor: "Red", quantity: 65, subtotal: 6500,
      unitTypeSnapshot: "PIECE", material: { id: "moulding", name: "Renamed product", category: "HARDWARE", pricePerMeter: 999 } };
    const generated = { ...item, commercialSourceSnapshot: createCommercialSourceSnapshot("SPANDREL_MOULDING", "moulding", "Red", ["ceiling-1"]) };
    const manual = { ...item, id: "manual", quantity: 2, subtotal: 200,
      commercialSourceSnapshot: createCommercialSourceSnapshot("MANUAL_ADD_ON", "moulding", "Red", []) };
    expect(splitQuotationItems(quotation({ items: [generated, manual] }))).toEqual({ calculatedItems: [generated], addOnItems: [manual] });
    const legacySnapshot = {
      snapshotVersion: ESTIMATOR_SNAPSHOT_VERSION, algorithm: { name: ESTIMATOR_ALGORITHM, version: ESTIMATOR_ALGORITHM_VERSION },
      materials: [], roofTakeoffs: [], fixedRuns: [], contingencies: [], roofResults: [], groupPlans: [], warnings: [],
      commercialLines: [{ key: "manual", materialId: "moulding", materialName: "Original", sku: null, selectedColor: "Red",
        source: "MANUAL_ADD_ON" as const, unitType: "PIECE", quantity: 2, unitPrice: 100, subtotal: 200 }],
      totals: { roofSubtotal: 0, fixedRunSubtotal: 0, totalAmount: 6700 },
    };
    expect(splitQuotationItems(quotation({ items: [generated, manual], calculationSnapshot: legacySnapshot }))).toEqual({ calculatedItems: [generated], addOnItems: [manual] });
    // Unrelated/corrupt metadata cannot override the matching legacy source.
    const invalid = { ...manual, commercialSourceSnapshot: { ...generated.commercialSourceSnapshot, materialId: "other" } };
    expect(splitQuotationItems(quotation({ items: [invalid], calculationSnapshot: legacySnapshot })).addOnItems).toEqual([invalid]);
  });

  it("keeps all items calculated when no snapshot add-on lines exist", () => {
    const items = [
      {
        id: "i-1",
        materialId: "roof-1",
        quantity: 10,
        subtotal: 1000,
        material: { id: "roof-1", name: "RIBTYPE", pricePerMeter: 100 },
      },
    ];
    expect(splitQuotationItems(quotation({ items }))).toEqual({
      calculatedItems: items,
      addOnItems: [],
    });
  });

  it("separates saved manual add-on lines from calculated take-off", () => {
    const calculated = {
      id: "i-1",
      materialId: "roof-1",
      quantity: 10,
      subtotal: 1000,
      material: { id: "roof-1", name: "RIBTYPE", pricePerMeter: 100 },
    };
    const addOn = {
      id: "i-2",
      materialId: "hw-1",
      quantity: 2,
      subtotal: 500,
      selectedColor: "Black",
      material: { id: "hw-1", name: "Tek Screw", pricePerMeter: 250 },
    };

    const result = splitQuotationItems(
      quotation({
        items: [calculated, addOn],
        calculationSnapshot: {
          snapshotVersion: ESTIMATOR_SNAPSHOT_VERSION,
          algorithm: {
            name: ESTIMATOR_ALGORITHM,
            version: ESTIMATOR_ALGORITHM_VERSION,
          },
          materials: [],
          roofTakeoffs: [],
          fixedRuns: [],
          contingencies: [],
          manualAddOns: [
            {
              id: "addon-1",
              materialId: "hw-1",
              quantity: 2,
              selectedColor: "Black",
            },
          ],
          roofResults: [],
          groupPlans: [],
          commercialLines: [
            {
              key: "roof-1::",
              materialId: "roof-1",
              materialName: "RIBTYPE",
              sku: null,
              source: "ROOF_TAKEOFF",
              unitType: "METER",
              quantity: 10,
              unitPrice: 100,
              subtotal: 1000,
            },
            {
              key: "addon::hw-1::Black",
              materialId: "hw-1",
              materialName: "Tek Screw",
              sku: null,
              selectedColor: "Black",
              source: "MANUAL_ADD_ON",
              unitType: "BOX",
              quantity: 2,
              unitPrice: 250,
              subtotal: 500,
            },
          ],
          warnings: [],
          totals: {
            roofSubtotal: 1000,
            fixedRunSubtotal: 0,
            manualAddOnSubtotal: 500,
            totalAmount: 1500,
          },
        },
      }),
    );

    expect(result.calculatedItems).toEqual([calculated]);
    expect(result.addOnItems).toEqual([addOn]);
  });
});

describe("quotation sale lifecycle helpers", () => {
  it("only lets approved, unconverted quotations enter POS checkout", () => {
    expect(isApprovedQuotationStatus("Approved")).toBe(true);
    expect(isConvertedQuotationStatus("Converted to Sale")).toBe(true);
    expect(canonicalizeEditableQuotationStatus("approved")).toBe("Approved");
    expect(canonicalizeEditableQuotationStatus("draft")).toBe(null);
    expect(canonicalizeEditableQuotationStatus("Converted to Sale")).toBe(null);
    expect(
      canProcessQuotationSale(quotation({ status: "Approved", effectiveAcceptanceId: "acceptance-fixture" })),
    ).toBe(true);
    expect(
      canProcessQuotationSale(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          sale: saleRef(),
        }),
      ),
    ).toBe(false);
    expect(
      isQuotationLocked(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          sale: saleRef({
            totalAmount: 100_000,
            amountPaid: 25_000,
            remainingBalance: 75_000,
            paymentDueAt: "2026-10-17T08:18:00.000Z",
            collectionState: "PARTIALLY_PAID",
          }),
        }),
      ),
    ).toBe(true);
    expect(
      canCollectQuotationBalance(
        quotation({
          status: "Converted to Sale",
          sale: saleRef({
            totalAmount: 100_000,
            amountPaid: 25_000,
            remainingBalance: 75_000,
            collectionState: "OVERDUE",
          }),
        }),
      ),
    ).toBe(true);
    expect(
      canCollectQuotationBalance(
        quotation({
          status: "Converted to Sale",
          sale: saleRef({ collectionState: "PAID" }),
        }),
      ),
    ).toBe(false);
    expect(
      canCollectQuotationBalance(
        quotation({
          status: "Converted to Sale",
          sale: saleRef({
            status: "VOIDED",
            collectionState: "VOIDED",
            remainingBalance: 75_000,
          }),
        }),
      ),
    ).toBe(false);
    expect(
      isQuotationSalePaid(
        quotation({
          status: "Converted to Sale",
          sale: saleRef(),
        }),
      ),
    ).toBe(true);
    expect(
      isQuotationSalePaid(
        quotation({
          status: "Converted to Sale",
          sale: saleRef({
            status: "VOIDED",
            collectionState: "VOIDED",
          }),
        }),
      ),
    ).toBe(false);
  });

  it("treats legacy Draft issued rows as Pending and blocks archived checkout", () => {
    expect(normalizeIssuedQuotationStatus("Draft")).toBe("Pending");
    expect(
      quotationMatchesIssuedView(quotation({ status: "Draft" }), "active"),
    ).toBe(true);
    expect(
      canProcessQuotationSale(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          archivedAt: "2026-09-15T00:00:00.000Z",
        }),
      ),
    ).toBe(false);
    expect(
      isQuotationArchived(
        quotation({ archivedAt: "2026-09-15T00:00:00.000Z" }),
      ),
    ).toBe(true);
    expect(
      canEditQuotation(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          archivedAt: "2026-09-15T00:00:00.000Z",
        }),
      ),
    ).toBe(false);
    expect(
      canEditQuotation(quotation({ status: "Converted to Sale" })),
    ).toBe(false);
  });

  it("splits issued quotations into Active, Sold, Rejected, and Archived views", () => {
    expect(
      quotationMatchesIssuedView(quotation({ status: "Approved", effectiveAcceptanceId: "acceptance-fixture" }), "active"),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(quotation({ status: "Rejected" }), "rejected"),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(quotation({ status: "Rejected" }), "sold"),
    ).toBe(false);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          sale: saleRef(),
        }),
        "sold",
      ),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Converted to Sale",
          sale: saleRef(),
        }),
        "sold",
      ),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(
        quotation({ status: "Converted to Sale" }),
        "sold",
      ),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Rejected",
          sale: saleRef(),
        }),
        "sold",
      ),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Rejected",
          sale: saleRef(),
        }),
        "rejected",
      ),
    ).toBe(false);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Pending",
          archivedAt: "2026-09-15T00:00:00.000Z",
        }),
        "archived",
      ),
    ).toBe(true);
    expect(
      quotationMatchesIssuedView(
        quotation({
          status: "Pending",
          archivedAt: "2026-09-15T00:00:00.000Z",
        }),
        "active",
      ),
    ).toBe(false);
    expect(parseQuotationLifecycleView("history")).toBe("sold");
    expect(parseQuotationLifecycleView("sold")).toBe("sold");
    expect(parseQuotationLifecycleView("rejected")).toBe("rejected");
  });
});

describe("quotationStaffLabel", () => {
  it("uses the trimmed display name when present", () => {
    expect(quotationStaffLabel({ displayName: "  Demo Operator  " })).toBe("Demo Operator");
  });

  it("falls back when the actor or name is missing", () => {
    expect(quotationStaffLabel(null)).toBe("Unknown staff member");
    expect(quotationStaffLabel({ displayName: "   " })).toBe(
      "Unknown staff member",
    );
  });
});
