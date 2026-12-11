import { describe, expect, it } from "vitest";
import { QUOTATION_STATUS } from "@/lib/quotation-types";
import { calculateEstimate } from "@/lib/estimator/calculate-estimate";
import { deckingMaterial, deckingTakeoff } from "@/lib/estimator/test-fixtures";
import {
  issuedQuotationViewWhere,
  serializeIssuedQuotation,
  serializeQuotationSaleRef,
} from "./query";

const createdAt = new Date("2026-09-17T08:18:00.000Z");
const dueAt = new Date("2026-10-17T08:18:00.000Z");

describe("serializeQuotationSaleRef", () => {
  it("derives paid, partial, overdue, and voided collection summaries", () => {
    expect(
      serializeQuotationSaleRef(
        {
          id: "sale-1",
          invoiceNumber: "INV-1",
          createdAt,
          status: "COMPLETED",
          totalAmount: 100_000,
          amountPaid: 100_000,
          paymentDueAt: dueAt,
        },
        createdAt,
      ),
    ).toMatchObject({
      invoiceNumber: "INV-1",
      createdAt: createdAt.toISOString(),
      status: "COMPLETED",
      amountPaid: 100_000,
      remainingBalance: 0,
      collectionState: "PAID",
    });

    expect(
      serializeQuotationSaleRef(
        {
          id: "sale-2",
          invoiceNumber: "INV-2",
          createdAt,
          status: "COMPLETED",
          totalAmount: 100_000,
          amountPaid: 25_000,
          paymentDueAt: dueAt,
        },
        dueAt,
      ),
    ).toMatchObject({
      remainingBalance: 75_000,
      collectionState: "PARTIALLY_PAID",
      paymentDueAt: dueAt.toISOString(),
    });

    expect(
      serializeQuotationSaleRef(
        {
          id: "sale-3",
          invoiceNumber: "INV-3",
          createdAt,
          status: "COMPLETED",
          totalAmount: 100_000,
          amountPaid: 25_000,
          paymentDueAt: dueAt,
        },
        new Date(dueAt.getTime() + 1),
      )?.collectionState,
    ).toBe("OVERDUE");

    expect(
      serializeQuotationSaleRef(
        {
          id: "sale-4",
          invoiceNumber: "INV-4",
          createdAt,
          status: "VOIDED",
          totalAmount: 100_000,
          amountPaid: 25_000,
          paymentDueAt: dueAt,
        },
        new Date("2026-11-01T00:00:00.000Z"),
      )?.collectionState,
    ).toBe("VOIDED");
  });

  it("returns null when no sale is linked", () => {
    expect(serializeQuotationSaleRef(null)).toBeNull();
  });
});

describe("serializeIssuedQuotation", () => {
  it("reads only valid frozen batch/source evidence and leaves legacy items without inferred requirements", () => {
    const line = calculateEstimate({ materials: [deckingMaterial()], deckingTakeoffs: [deckingTakeoff()] }).commercialLines[0];
    const item = { ...line, unitTypeSnapshot: "METER", material: { unitType: "BOX" } };
    const read = (candidate: typeof item) => serializeIssuedQuotation({ sale: null, items: [candidate] }).items[0];
    expect(read(item)).toMatchObject({ panelRequirementSnapshot: line.panelRequirementSnapshot, commercialSourceSnapshot: line.commercialSourceSnapshot });
    expect(read({ ...item, panelRequirementSnapshot: undefined, commercialSourceSnapshot: undefined })).toMatchObject({ panelRequirementSnapshot: null, commercialSourceSnapshot: null });
    expect(read({ ...item, quantity: 61 }).panelRequirementSnapshot).toBeNull();
    expect(read({ ...item, materialId: "wrong" })).toMatchObject({ panelRequirementSnapshot: null, commercialSourceSnapshot: null });
    expect(read({ ...item, unitTypeSnapshot: "PIECE" }).panelRequirementSnapshot).toBeNull();
  });
  it("replaces the linked sale with a payment summary without changing quotation status", () => {
    const serialized = serializeIssuedQuotation(
      {
        id: "q-1",
        status: "Converted to Sale",
        sale: {
          id: "sale-1",
          invoiceNumber: "INV-1",
          createdAt,
          status: "COMPLETED",
          totalAmount: 84_335,
          amountPaid: 21_083.75,
          paymentDueAt: dueAt,
        },
      },
      createdAt,
    );

    expect(serialized.status).toBe("Converted to Sale");
    expect(serialized.sale).toMatchObject({
      invoiceNumber: "INV-1",
      collectionState: "PARTIALLY_PAID",
      remainingBalance: 63_251.25,
    });
  });
});

describe("issuedQuotationViewWhere", () => {
  it("keeps sold and rejected mutually exclusive", () => {
    expect(issuedQuotationViewWhere("sold")).toEqual({
      archivedAt: null,
      OR: [
        {
          status: {
            equals: QUOTATION_STATUS.CONVERTED,
            mode: "insensitive",
          },
        },
        { sale: { isNot: null } },
      ],
    });
    expect(issuedQuotationViewWhere("rejected")).toEqual({
      archivedAt: null,
      sale: { is: null },
      status: { equals: QUOTATION_STATUS.REJECTED, mode: "insensitive" },
    });
  });
});
