import { describe, expect, it } from "vitest";
import {
  buildAnalyticsResponse,
  buildMonthlyTransactionSeries,
  buildPaymentCollections,
  filterCollectionsInRange,
  summarizeCollections,
  summarizeSales,
  type AnalyticsCollection,
  type SaleWithItems,
} from "./analytics-reporting";
import { MIXED_PAYMENT_METHOD } from "./sales/types";

const AUGUST_FROM = "2026-08-01";
const AUGUST_TO = "2026-08-31";
const SEPTEMBER_FROM = "2026-09-01";
const SEPTEMBER_TO = "2026-09-30";

const AUGUST_SALE_AT = new Date("2026-08-01T04:00:00.000Z");
const AUGUST_PAYMENT_AT = new Date("2026-08-01T04:05:00.000Z");
const SEPTEMBER_PAYMENT_AT = new Date("2026-09-15T04:00:00.000Z");
const JULY_SALE_AT = new Date("2026-07-15T04:00:00.000Z");

function item(
  overrides: Partial<SaleWithItems["items"][number]> = {},
): SaleWithItems["items"][number] {
  return {
    quantity: 4,
    subtotal: 100_000,
    materialId: "mat-1",
    unitTypeSnapshot: "METER",
    material: { id: "mat-1", name: "Sheet", sku: "SH-1", category: "HARDWARE" },
    ...overrides,
  };
}

function sale(overrides: Partial<SaleWithItems> = {}): SaleWithItems {
  return {
    id: "sale-1",
    invoiceNumber: "INV-20260801-1001",
    customerName: "Wesly",
    paymentMethod: "CASH",
    totalAmount: 100_000,
    createdAt: AUGUST_SALE_AT,
    payments: [{ paymentMethod: "CASH" }],
    items: [item()],
    ...overrides,
  };
}

function collection(
  overrides: Partial<AnalyticsCollection> = {},
): AnalyticsCollection {
  return {
    id: "pay-1",
    saleId: "sale-1",
    paymentMethod: "CASH",
    amountApplied: 25_000,
    paidAt: AUGUST_PAYMENT_AT,
    saleStatus: "COMPLETED",
    ...overrides,
  };
}

function analytics(options: {
  from: string;
  to: string;
  currentSales?: SaleWithItems[];
  previousSales?: SaleWithItems[];
  currentCollections?: AnalyticsCollection[];
  previousCollections?: AnalyticsCollection[];
}) {
  return buildAnalyticsResponse({
    from: options.from,
    to: options.to,
    currentSales: options.currentSales ?? [],
    previousSales: options.previousSales ?? [],
    currentCollections: options.currentCollections ?? [],
    previousCollections: options.previousCollections ?? [],
  });
}

describe("monthly transaction series", () => {
  it("counts sales in Manila calendar months and includes empty months", () => {
    const series = buildMonthlyTransactionSeries(
      [
        new Date("2026-07-31T15:59:59.000Z"),
        new Date("2026-07-31T16:00:00.000Z"),
        new Date("2026-09-01T00:00:00.000Z"),
      ],
      "2026-07-01",
      "2026-09-23",
    );

    expect(series.map(({ key, transactionCount }) => [key, transactionCount])).toEqual([
      ["2026-07", 1],
      ["2026-08", 1],
      ["2026-09", 1],
    ]);
    expect(buildMonthlyTransactionSeries([], "2026-07-01", "2026-09-23").map(
      ({ transactionCount }) => transactionCount,
    )).toEqual([0, 0, 0]);
  });
});

describe("sales totals versus payment collections", () => {
  it("keeps sales total on the invoice amount while collections use applied amounts", () => {
    const currentSale = sale({
      payments: [{ paymentMethod: "CASH" }, { paymentMethod: "GCASH" }],
    });
    const previousSale = sale({
      id: "sale-0",
      invoiceNumber: "INV-20260715-0900",
      totalAmount: 50_000,
      createdAt: JULY_SALE_AT,
      payments: [{ paymentMethod: "BANK_TRANSFER" }],
      items: [
        item({
          quantity: 1,
          subtotal: 50_000,
        }),
      ],
    });

    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [currentSale],
      previousSales: [previousSale],
      currentCollections: [collection()],
      previousCollections: [
        collection({
          id: "pay-0",
          saleId: "sale-0",
          paymentMethod: "BANK_TRANSFER",
          amountApplied: 50_000,
          paidAt: JULY_SALE_AT,
        }),
      ],
    });

    expect(result.current.revenue).toBe(100_000);
    expect(result.current.collected).toBe(25_000);
    expect(result.previous.revenue).toBe(50_000);
    expect(result.previous.collected).toBe(50_000);
    expect(result.deltas.revenue).toBe(100);
    expect(result.deltas.collected).toBe(-50);
    expect(result.revenueSeries.find((point) => point.revenue > 0)?.revenue).toBe(
      100_000,
    );
    expect(result.current).not.toHaveProperty("unitsSold");
    expect(result.current).not.toHaveProperty("approvedQuotationsCreated");
  });

  it("splits one invoice paid with multiple methods across collection buckets", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [
        sale({
          paymentMethod: "CASH",
          payments: [{ paymentMethod: "CASH" }, { paymentMethod: "GCASH" }],
        }),
      ],
      currentCollections: [
        collection({ amountApplied: 25_000, paymentMethod: "CASH" }),
        collection({
          id: "pay-2",
          paymentMethod: "GCASH",
          amountApplied: 75_000,
          paidAt: new Date("2026-08-01T05:00:00.000Z"),
        }),
      ],
    });

    expect(result.current.revenue).toBe(100_000);
    expect(result.current.collected).toBe(100_000);
    expect(result.paymentMethods).toEqual([
      {
        paymentMethod: "GCASH",
        collected: 75_000,
        paymentCount: 1,
        share: 0.75,
      },
      {
        paymentMethod: "CASH",
        collected: 25_000,
        paymentCount: 1,
        share: 0.25,
      },
    ]);
    expect(result.recentTransactions[0]?.paymentMethod).toBe(MIXED_PAYMENT_METHOD);
  });

  it("places later installments in the reporting period they were paid", () => {
    const invoice = sale({
      payments: [{ paymentMethod: "CASH" }, { paymentMethod: "GCASH" }],
    });
    const deposit = collection({ paymentMethod: "CASH", amountApplied: 25_000 });
    const balance = collection({
      id: "pay-2",
      paymentMethod: "GCASH",
      amountApplied: 75_000,
      paidAt: SEPTEMBER_PAYMENT_AT,
    });

    const august = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [invoice],
      currentCollections: [deposit],
    });
    const september = analytics({
      from: SEPTEMBER_FROM,
      to: SEPTEMBER_TO,
      currentCollections: [balance],
    });

    expect(august.current.revenue).toBe(100_000);
    expect(august.current.collected).toBe(25_000);
    expect(august.paymentMethods.map((method) => method.paymentMethod)).toEqual([
      "CASH",
    ]);
    expect(
      august.collectionsSeries.find((point) => point.collected > 0),
    ).toMatchObject({
      collected: 25_000,
      paymentCount: 1,
    });
    expect(september.current.revenue).toBe(0);
    expect(september.current.transactionCount).toBe(0);
    expect(september.current.collected).toBe(75_000);
    expect(september.paymentMethods).toEqual([
      {
        paymentMethod: "GCASH",
        collected: 75_000,
        paymentCount: 1,
        share: 1,
      },
    ]);
    expect(september.revenueSeries.every((point) => point.revenue === 0)).toBe(
      true,
    );
    expect(
      september.collectionsSeries.find((point) => point.collected > 0),
    ).toMatchObject({
      collected: 75_000,
      paymentCount: 1,
    });
  });

  it("excludes voided invoices from sales totals and collection reporting", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [],
      currentCollections: [
        collection({
          saleStatus: "VOIDED",
          amountApplied: 40_000,
        }),
        collection({
          id: "pay-live",
          saleId: "sale-live",
          amountApplied: 10_000,
          saleStatus: "COMPLETED",
        }),
      ],
    });

    expect(result.current.revenue).toBe(0);
    expect(result.current.collected).toBe(10_000);
    expect(result.paymentMethods).toEqual([
      {
        paymentMethod: "CASH",
        collected: 10_000,
        paymentCount: 1,
        share: 1,
      },
    ]);
    expect(
      result.collectionsSeries.reduce((sum, point) => sum + point.collected, 0),
    ).toBe(10_000);
  });
});

describe("comparative series", () => {
  it("builds index-aligned previous sales and collection series", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [sale()],
      previousSales: [
        sale({
          id: "sale-0",
          createdAt: JULY_SALE_AT,
          totalAmount: 50_000,
          items: [item({ quantity: 1, subtotal: 50_000 })],
        }),
      ],
      currentCollections: [collection()],
      previousCollections: [
        collection({
          id: "pay-0",
          amountApplied: 50_000,
          paidAt: JULY_SALE_AT,
        }),
      ],
    });

    expect(result.previousRevenueSeries).toHaveLength(result.revenueSeries.length);
    expect(result.previousCollectionsSeries).toHaveLength(
      result.collectionsSeries.length,
    );
    expect(result.revenueSeries.find((point) => point.revenue > 0)?.label).toBe(
      "Aug 1",
    );
    expect(
      result.previousRevenueSeries.find((point) => point.revenue > 0),
    ).toMatchObject({
      label: "Jul 15",
      revenue: 50_000,
    });
    expect(
      result.previousCollectionsSeries.find((point) => point.collected > 0),
    ).toMatchObject({
      label: "Jul 15",
      collected: 50_000,
    });
  });

  it("returns empty product and series values when the period has no activity", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
    });

    expect(result.current).toEqual({
      revenue: 0,
      collected: 0,
      transactionCount: 0,
      averageOrderValue: 0,
    });
    expect(result.bestSellers).toEqual([]);
    expect(result.paymentMethods).toEqual([]);
    expect(result.revenueSeries.every((point) => point.revenue === 0)).toBe(true);
    expect(
      result.collectionsSeries.every((point) => point.collected === 0),
    ).toBe(true);
  });
});

describe("product performance", () => {
  it("ranks complete category sales by item value and excludes delivery fees", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [
        sale({
          totalAmount: 1_800,
          items: [
            item({ subtotal: 1_000 }),
            item({
              materialId: "sheet",
              subtotal: 500,
              material: {
                id: "sheet",
                name: "Roofing sheet",
                sku: "RF-1",
                category: "ROOFING",
              },
            }),
            item({
              materialId: "insulation",
              subtotal: 250,
              material: {
                id: "insulation",
                name: "Insulation",
                sku: "IN-1",
                category: "INSULATION",
              },
            }),
          ],
        }),
      ],
    });

    expect(result.categorySales).toEqual([
      { category: "HARDWARE", revenue: 1_000, share: 4 / 7 },
      { category: "ROOFING", revenue: 500, share: 2 / 7 },
      { category: "INSULATION", revenue: 250, share: 1 / 7 },
    ]);
  });

  it("returns no category slices when the period has no product sales", () => {
    expect(analytics({ from: AUGUST_FROM, to: AUGUST_TO }).categorySales).toEqual([]);
  });

  it("rounds category totals and sorts equal sales by category name", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [
        sale({
          items: [
            item({ subtotal: 1.004 }),
            item({ subtotal: 1.004 }),
            item({
              materialId: "roofing",
              subtotal: 2.01,
              material: {
                id: "roofing",
                name: "Roofing sheet",
                sku: "RF-1",
                category: "ROOFING",
              },
            }),
            item({
              materialId: "spandrel",
              subtotal: 0,
              material: {
                id: "spandrel",
                name: "Spandrel",
                sku: "SP-1",
                category: "SPANDREL",
              },
            }),
          ],
        }),
      ],
    });

    expect(result.categorySales).toEqual([
      { category: "HARDWARE", revenue: 2.01, share: 0.5 },
      { category: "ROOFING", revenue: 2.01, share: 0.5 },
    ]);
  });

  it("shows a single category as all product sales", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [sale({ items: [item({ subtotal: 120 })] })],
    });

    expect(result.categorySales).toEqual([
      { category: "HARDWARE", revenue: 120, share: 1 },
    ]);
  });

  it("ranks products by sales value rather than quantity", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [
        sale({
          items: [
            item({
              materialId: "screws",
              quantity: 500,
              subtotal: 10_000,
              unitTypeSnapshot: "PIECE",
              material: {
                id: "screws",
                name: "Tek screw",
                sku: "TS-1",
                category: "HARDWARE",
              },
            }),
            item({
              materialId: "sheet",
              quantity: 12,
              subtotal: 80_000,
              unitTypeSnapshot: "METER",
              material: {
                id: "sheet",
                name: "Rib-type sheet",
                sku: "RB-1",
                category: "ROOFING",
              },
            }),
          ],
        }),
      ],
    });

    expect(result.bestSellers.map((row) => row.materialId)).toEqual([
      "sheet",
      "screws",
    ]);
    expect(result.bestSellers[0]).toMatchObject({
      name: "Rib-type sheet",
      revenue: 80_000,
      quantities: [{ unitType: "METER", quantitySold: 12 }],
    });
  });

  it("keeps mixed unit quantities separate for the same material", () => {
    const result = analytics({
      from: AUGUST_FROM,
      to: AUGUST_TO,
      currentSales: [
        sale({
          items: [
            item({
              quantity: 18,
              subtotal: 40_000,
              unitTypeSnapshot: "METER",
            }),
            item({
              quantity: 2,
              subtotal: 15_000,
              unitTypeSnapshot: "BOX",
            }),
          ],
        }),
      ],
    });

    expect(result.bestSellers).toEqual([
      {
        materialId: "mat-1",
        name: "Sheet",
        sku: "SH-1",
        revenue: 55_000,
        quantities: [
          { unitType: "METER", quantitySold: 18 },
          { unitType: "BOX", quantitySold: 2 },
        ],
      },
    ]);
  });
});

describe("collection helpers", () => {
  it("filters collections by payment date rather than sale date", () => {
    const rows = [
      collection({ id: "aug", paidAt: AUGUST_PAYMENT_AT }),
      collection({ id: "sep", paidAt: SEPTEMBER_PAYMENT_AT }),
    ];

    expect(
      filterCollectionsInRange(rows, AUGUST_FROM, AUGUST_TO).map((row) => row.id),
    ).toEqual(["aug"]);
    expect(
      filterCollectionsInRange(rows, SEPTEMBER_FROM, SEPTEMBER_TO).map(
        (row) => row.id,
      ),
    ).toEqual(["sep"]);
  });

  it("ignores voided payments when totaling collections", () => {
    expect(
      summarizeCollections([
        collection({ amountApplied: 25_000 }),
        collection({
          id: "voided",
          amountApplied: 75_000,
          saleStatus: "VOIDED",
        }),
      ]),
    ).toBe(25_000);
    expect(
      buildPaymentCollections([
        collection({ amountApplied: 25_000, paymentMethod: "CASH" }),
        collection({
          id: "voided",
          amountApplied: 75_000,
          paymentMethod: "GCASH",
          saleStatus: "VOIDED",
        }),
      ]),
    ).toEqual([
      {
        paymentMethod: "CASH",
        collected: 25_000,
        paymentCount: 1,
        share: 1,
      },
    ]);
  });

  it("summarizes sales totals from invoice amounts, not tenders", () => {
    expect(
      summarizeSales([
        sale({ totalAmount: 83_835 }),
        sale({ id: "sale-2", totalAmount: 500, createdAt: AUGUST_SALE_AT }),
      ]),
    ).toEqual({
      revenue: 84_335,
      transactionCount: 2,
      averageOrderValue: 42_167.5,
    });
  });
});
