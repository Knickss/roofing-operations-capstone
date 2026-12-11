import { describe, expect, it } from "vitest";
import {
  attachMaterialUsageCounts,
  describeArchiveConfirmation,
  describeMaterialDeletionBlock,
  isMaterialDeletionBlocked,
  shouldWarnApprovedQuotationsOnArchive,
  tallyApprovedUnconvertedQuotations,
} from "./material-usage";

describe("isMaterialDeletionBlocked", () => {
  it("allows deletion when there are no quotation or sale references", () => {
    expect(
      isMaterialDeletionBlocked({
        quotationItemCount: 0,
        saleItemCount: 0,
        approvedUnconvertedQuotationCount: 3,
      }),
    ).toBe(false);
  });

  it("blocks deletion for quotation-only references", () => {
    expect(
      isMaterialDeletionBlocked({ quotationItemCount: 2, saleItemCount: 0 }),
    ).toBe(true);
  });

  it("blocks deletion for sale-only references", () => {
    expect(
      isMaterialDeletionBlocked({ quotationItemCount: 0, saleItemCount: 1 }),
    ).toBe(true);
  });

  it("blocks deletion when both quotations and sales reference the product", () => {
    expect(
      isMaterialDeletionBlocked({ quotationItemCount: 1, saleItemCount: 4 }),
    ).toBe(true);
  });
});

describe("describeMaterialDeletionBlock", () => {
  it("returns null when deletion is allowed", () => {
    expect(describeMaterialDeletionBlock({ quotationItemCount: 0, saleItemCount: 0 })).toBeNull();
  });

  it("explains quotation-only usage", () => {
    expect(
      describeMaterialDeletionBlock({ quotationItemCount: 1, saleItemCount: 0 }),
    ).toBe(
      "This product is used in 1 quotation. Archive it instead to keep those records intact.",
    );
  });

  it("explains sale-only usage", () => {
    expect(
      describeMaterialDeletionBlock({ quotationItemCount: 0, saleItemCount: 5 }),
    ).toBe(
      "This product is used in 5 sales records. Archive it instead to keep those records intact.",
    );
  });

  it("explains combined quotation and sale usage", () => {
    expect(
      describeMaterialDeletionBlock({ quotationItemCount: 2, saleItemCount: 5 }),
    ).toBe(
      "This product is used in 2 quotations and 5 sales records. Archive it instead to keep those records intact.",
    );
  });
});

describe("approved quotation archive warning", () => {
  it("does not warn when no approved unconverted quotations exist", () => {
    expect(
      shouldWarnApprovedQuotationsOnArchive({
        approvedUnconvertedQuotationCount: 0,
      }),
    ).toBe(false);
    expect(
      describeArchiveConfirmation("Rib-Type 0.50mm", {
        approvedUnconvertedQuotationCount: 0,
      }),
    ).toBe(
      "Rib-Type 0.50mm will be hidden from inventory, the estimator, and sales until restored.",
    );
  });

  it("warns for a single approved unconverted quotation", () => {
    expect(
      shouldWarnApprovedQuotationsOnArchive({
        approvedUnconvertedQuotationCount: 1,
      }),
    ).toBe(true);
    expect(
      describeArchiveConfirmation("Rib-Type 0.50mm", {
        approvedUnconvertedQuotationCount: 1,
      }),
    ).toBe(
      "Rib-Type 0.50mm will be hidden from inventory, the estimator, and sales until restored. This product is included in 1 approved quotation. Archiving it will prevent that quotation from being checked out until you restore the product.",
    );
  });

  it("warns for multiple approved unconverted quotations", () => {
    expect(
      describeArchiveConfirmation("Rib-Type 0.50mm", {
        approvedUnconvertedQuotationCount: 3,
      }),
    ).toBe(
      "Rib-Type 0.50mm will be hidden from inventory, the estimator, and sales until restored. This product is included in 3 approved quotations. Archiving it will prevent those quotations from being checked out until you restore the product.",
    );
  });
});

describe("usage aggregation helpers", () => {
  it("tallies distinct approved quotation pairs per material", () => {
    expect(
      tallyApprovedUnconvertedQuotations([
        { materialId: "mat-1" },
        { materialId: "mat-1" },
        { materialId: "mat-2" },
      ]),
    ).toEqual({ "mat-1": 2, "mat-2": 1 });
  });

  it("attaches line-item counts and approved quotation totals", () => {
    expect(
      attachMaterialUsageCounts(
        [
          {
            id: "mat-1",
            name: "Sheet",
            _count: { quotationItems: 2, saleItems: 1 },
          },
          {
            id: "mat-2",
            name: "Screw",
            _count: { quotationItems: 0, saleItems: 0 },
          },
        ],
        { "mat-1": 1 },
      ),
    ).toEqual([
      {
        id: "mat-1",
        name: "Sheet",
        quotationItemCount: 2,
        saleItemCount: 1,
        approvedUnconvertedQuotationCount: 1,
      },
      {
        id: "mat-2",
        name: "Screw",
        quotationItemCount: 0,
        saleItemCount: 0,
        approvedUnconvertedQuotationCount: 0,
      },
    ]);
  });
});
