import { describe, expect, it } from "vitest";
import type { Quotation } from "@/lib/quotation-types";
import {
  buildInstallmentPaymentPayload,
  buildSaleCheckoutPayload,
  canCollectInstallment,
  cartLineKey,
  formatCartItemName,
  getCartLineSubtotal,
  getCartQuantityError,
  getCartStockError,
  getQuotationCheckoutBlocker,
  outstandingSaleMatchesQuery,
  posQuotationCheckoutHref,
  posQuotationCollectionHref,
  posQuotationSalesHref,
  posSaleHistoryHref,
  previewInstallmentPayment,
  previewQuotationInitialPayment,
  quotationHasQuotedPrices,
  quotationToCartItems,
  resolveCheckoutAmountPaid,
  resolvePosQuotationSalesTab,
  type CartItem,
  toPaymentReceiptFromCompletedSale,
  toPaymentReceiptFromRecordedPayment,
} from "./cart";

function quotation(overrides: Partial<Quotation> = {}): Quotation {
  return {
    id: "q-1",
    clientName: "Wesly",
    totalAmount: 44280,
    status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
    roofLength: 0,
    roofWidth: 0,
    pitchDegrees: 15,
    gutterRun: 0,
    createdAt: "2026-08-27T00:00:00.000Z",
    updatedAt: "2026-08-27T00:00:00.000Z",
    items: [
      {
        id: "i-1",
        materialId: "roof-1",
        quantity: 108,
        subtotal: 44280,
        unitPriceSnapshot: 410,
        unitTypeSnapshot: "METER",
        selectedColor: "Traffic Red",
        material: {
          id: "roof-1",
          name: "Metal Roof Rib-Type",
          pricePerMeter: 999,
          unitType: "METER",
          category: "ROOFING",
          stockQuantity: 40,
          sku: "RIB-1",
          fulfillmentMode: "MADE_TO_ORDER",
          allowedColors: ["Traffic Red"],
        },
      },
    ],
    ...overrides,
  };
}

describe("pos quotation cart helpers", () => {
  it("uses frozen quoted subtotals while direct lines keep current quantity pricing", () => {
    const saved = quotation({ totalAmount: 60.18, items: [{ ...quotation().items[0], quantity: 0.75,
      unitPriceSnapshot: 80.25, subtotal: 60.18 }] });
    const [item] = quotationToCartItems(saved);
    expect(getCartLineSubtotal(item)).toBe(60.18);
    expect(getCartLineSubtotal({ ...item, quotationItemId: undefined })).toBe(60.19);
  });

  it.each([NaN, Infinity, -1, 60.181])("blocks malformed saved subtotals before basket loading: %s", (subtotal) => {
    expect(getQuotationCheckoutBlocker(quotation({ items: [{ ...quotation().items[0], subtotal }] })))
      .toMatch(/invalid subtotal/);
  });

  it("blocks an unreconciled quotation total before basket loading", () => {
    expect(getQuotationCheckoutBlocker(quotation({ totalAmount: 44280.01 }))).toMatch(/do not match/);
  });
  it("builds the quotation-sales checkout URL", () => {
    expect(posQuotationCheckoutHref("quote 1")).toBe(
      "/pos/quotations?quotationId=quote%201",
    );
  });

  it("builds outstanding collection URLs and resolves the active tab", () => {
    expect(posQuotationCollectionHref("sale 1")).toBe(
      "/pos/quotations?tab=outstanding&saleId=sale+1",
    );
    expect(posSaleHistoryHref("sale 1")).toBe("/pos/history?saleId=sale%201");
    expect(posQuotationSalesHref({ tab: "outstanding" })).toBe(
      "/pos/quotations?tab=outstanding",
    );
    expect(
      resolvePosQuotationSalesTab({
        tab: "outstanding",
        quotationId: "q-1",
        saleId: null,
      }),
    ).toBe("approved");
    expect(
      resolvePosQuotationSalesTab({
        tab: null,
        quotationId: null,
        saleId: "sale-1",
      }),
    ).toBe("outstanding");
  });

  it("matches outstanding invoices by customer or invoice reference", () => {
    const sale = {
      customerName: "Wesly",
      invoiceNumber: "INV-20260917-1234",
      quotation: { id: "q-1", clientName: "Janis Roofing" },
    };
    expect(outstandingSaleMatchesQuery(sale, "wes")).toBe(true);
    expect(outstandingSaleMatchesQuery(sale, "inv-2026")).toBe(true);
    expect(outstandingSaleMatchesQuery(sale, "janis")).toBe(true);
    expect(outstandingSaleMatchesQuery(sale, "missing")).toBe(false);
  });
  it("uses the configured default while preserving explicit tabs and checkout/collection links", () => {
    const input = { tab: null, quotationId: null, saleId: null, defaultTab: "outstanding" as const };
    expect(resolvePosQuotationSalesTab(input)).toBe("outstanding");
    expect(resolvePosQuotationSalesTab({ ...input, tab: "invalid" })).toBe("outstanding");
    expect(resolvePosQuotationSalesTab({ ...input, tab: "approved" })).toBe("approved");
    expect(resolvePosQuotationSalesTab({ ...input, quotationId: "quote" })).toBe("approved");
    expect(resolvePosQuotationSalesTab({ ...input, saleId: "sale", tab: "approved" })).toBe("outstanding");
    expect(posQuotationSalesHref({ tab: "approved" })).toBe("/pos/quotations?tab=approved");
    expect(posQuotationSalesHref()).toBe("/pos/quotations");
  });

  it("keeps overdue invoices collectible until they are paid or voided", () => {
    expect(
      canCollectInstallment({
        status: "COMPLETED",
        remainingBalance: 75_000,
      }),
    ).toBe(true);
    expect(
      canCollectInstallment({
        status: "VOIDED",
        remainingBalance: 75_000,
      }),
    ).toBe(false);
    expect(
      canCollectInstallment({
        status: "COMPLETED",
        remainingBalance: 0,
      }),
    ).toBe(false);
  });

  it("keys basket lines by material and color", () => {
    expect(cartLineKey("roof-1", "Traffic Red")).toBe("roof-1::Traffic Red");
    expect(formatCartItemName("Metal Roof Rib-Type", "Traffic Red")).toBe(
      "Metal Roof Rib-Type (Traffic Red)",
    );
  });

  it("maps quoted snapshot prices into locked basket lines", () => {
    const items = quotationToCartItems(quotation());
    expect(items).toEqual([
      {
        quotationItemId: "i-1",
        quotedSubtotal: 44280,
        panelRequirementSnapshot: null,
        commercialSourceSnapshot: null,
        panelDetailsMissing: false,
        material: {
          id: "roof-1",
          name: "Metal Roof Rib-Type",
          pricePerMeter: 410,
          unitType: "METER",
          category: "ROOFING",
          stockQuantity: 40,
          sku: "RIB-1",
          fulfillmentMode: "MADE_TO_ORDER",
          allowedColors: ["Traffic Red"],
          availability: undefined,
        },
        quantity: 108,
        customPrice: 410,
        roofSheetRequirement: { snapshot: null, evidence: "MISSING" },
        selectedColor: "Traffic Red",
      },
    ]);
  });

  it("blocks pending, converted, and unpriced quotations", () => {
    expect(getQuotationCheckoutBlocker(quotation())).toBeNull();
    expect(
      getQuotationCheckoutBlocker(quotation({ status: "Pending" })),
    ).toMatch(/accepted quotations/i);
    expect(
      getQuotationCheckoutBlocker(
        quotation({
          status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
          archivedAt: "2026-09-15T00:00:00.000Z",
        }),
      ),
    ).toMatch(/archived quotations/i);
    expect(
      getQuotationCheckoutBlocker(
        quotation({
          sale: {
            id: "sale-1",
            invoiceNumber: "INV-20260903-839",
            createdAt: "2026-09-03T00:00:00.000Z",
            status: "COMPLETED",
            totalAmount: 83835,
            amountPaid: 83835,
            remainingBalance: 0,
            paymentDueAt: null,
            collectionState: "PAID",
          },
        }),
      ),
    ).toContain("INV-20260903-839");
    expect(
      getQuotationCheckoutBlocker(
        quotation({
          items: [
            {
              id: "i-1",
              materialId: "roof-1",
              quantity: 1,
              subtotal: 0,
              unitPriceSnapshot: null,
              material: {
                id: "roof-1",
                name: "Metal Roof Rib-Type",
                pricePerMeter: 999,
              },
            },
          ],
        }),
      ),
    ).toMatch(/missing a quoted unit price/);
    expect(
      getQuotationCheckoutBlocker(
        quotation({
          items: [
            {
              id: "i-1",
              materialId: "roof-1",
              quantity: 108,
              subtotal: 44280,
              unitPriceSnapshot: 410,
              unitTypeSnapshot: "METER",
              selectedColor: "Traffic Red",
              material: {
                id: "roof-1",
                name: "Metal Roof Rib-Type",
                pricePerMeter: 410,
                unitType: "METER",
                availability: "UNAVAILABLE",
              },
            },
          ],
        }),
      ),
    ).toMatch(/archived and cannot be sold/);
    expect(
      quotationHasQuotedPrices(
        quotation({
          items: [
            {
              id: "i-1",
              materialId: "roof-1",
              quantity: 1,
              subtotal: 0,
              unitPriceSnapshot: null,
              material: {
                id: "roof-1",
                name: "Metal Roof Rib-Type",
                pricePerMeter: 999,
              },
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it("posts quotation checkout without a client item list", () => {
    expect(
      buildSaleCheckoutPayload({
        quotationCheckoutActive: true,
        quotationId: "q-1",
        paymentMethod: "CASH",
        amountPaid: 85000,
        fulfillment: "PICKUP",
        deliveryFee: "",
        customerName: "Wesly",
        cart: quotationToCartItems(quotation()),
      }),
    ).toEqual({
      quotationId: "q-1",
      paymentOption: "FULL",
      paymentMethod: "CASH",
      amountPaid: 85000,
      fulfillment: "PICKUP",
      deliveryFee: 0,
    });
  });

  it("posts an explicit quotation amount for every payment method", () => {
    expect(
      buildSaleCheckoutPayload({
        quotationCheckoutActive: true,
        quotationId: "q-1",
        paymentMethod: "GCASH",
        amountPaid: 25000,
        fulfillment: "DELIVERY",
        deliveryFee: 500,
        customerName: "Wesly",
        customerPhone: "09123456789",
        paymentOption: "DEPOSIT",
        cart: quotationToCartItems(quotation()),
        idempotencyKey: "pay-quote-1",
      }),
    ).toEqual({
      quotationId: "q-1",
      customerPhone: "09123456789",
      paymentOption: "DEPOSIT",
      paymentMethod: "GCASH",
      amountPaid: 25000,
      fulfillment: "DELIVERY",
      deliveryFee: 500,
      idempotencyKey: "pay-quote-1",
    });
  });

  it("posts direct checkout with basket items", () => {
    expect(
      buildSaleCheckoutPayload({
        quotationCheckoutActive: false,
        quotationId: null,
        paymentMethod: "GCASH",
        amountPaid: "",
        fulfillment: "DELIVERY",
        deliveryFee: 150,
        customerName: "Walk-in Customer",
        cart: [
          {
            material: {
              id: "hw-1",
              name: "Tek Screw",
              unitType: "BOX",
              pricePerMeter: 250,
            },
            quantity: 2,
            customPrice: 250,
            selectedColor: null,
          },
        ],
      }),
    ).toEqual({
      customerName: "Walk-in Customer",
      customerPhone: undefined,
      paymentOption: "FULL",
      paymentMethod: "GCASH",
      amountPaid: undefined,
      fulfillment: "DELIVERY",
      deliveryFee: 150,
      items: [
        { materialId: "hw-1", expectedUnitType: "BOX", expectedUnitPrice: 250, quantity: 2, selectedColor: null },
      ],
    });
  });
});

describe("basket quantity validation", () => {
  const screw: CartItem = {
    material: { id: "screw", name: "Woodscrew", pricePerMeter: 2, unitType: "PIECE", stockQuantity: 4900, fulfillmentMode: "STOCKED" },
    quantity: 1, customPrice: 2, selectedColor: null,
  };
  const lineKey = cartLineKey("screw");
  it("checks total stock across normal and roofing lines and colors", () => {
    expect(getCartStockError([{ ...screw, quantity: 3000, selectedColor: "Red" }, { ...screw, quantity: 2000, selectedColor: "Blue" }])).toContain("4900");
    expect(getCartStockError([{ ...screw, quantity: 4900 }])).toBeNull();
    expect(getCartStockError([{ ...screw, quantity: 5000, material: { ...screw.material, fulfillmentMode: "MADE_TO_ORDER" } }])).toBeNull();
  });

  it("accepts bulk quantities up to the available stock", () => {
    expect(getCartQuantityError([screw], lineKey, 500)).toBeNull();
    expect(getCartQuantityError([screw], lineKey, 4900)).toBeNull();
    expect(getCartQuantityError([screw], lineKey, 4901)).toContain("Only 4900 pieces available");
  });

  it.each([0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid quantity %s", (quantity) => {
    expect(getCartQuantityError([screw], lineKey, quantity)).toContain("positive quantity");
  });

  it.each(["PIECE", "BOX"])("rejects fractions for %s", (unitType) => {
    expect(getCartQuantityError([{ ...screw, material: { ...screw.material, unitType } }], lineKey, 1.5)).toContain("whole number");
  });

  it("shares available stock across colors without counting the current line twice", () => {
    const blue = { ...screw, selectedColor: "Blue", quantity: 4000 };
    const red = { ...screw, selectedColor: "Red", quantity: 500 };
    expect(getCartQuantityError([blue, red], cartLineKey("screw", "Blue"), 4400)).toBeNull();
    expect(getCartQuantityError([blue, red], cartLineKey("screw", "Blue"), 4401)).toContain("Only 4400 pieces available after other basket items");
  });

  it("allows supplier orders beyond warehouse stock and fractional linear meters", () => {
    const supplier = { ...screw, material: { ...screw.material, stockQuantity: 0, fulfillmentMode: "MADE_TO_ORDER" } };
    expect(getCartQuantityError([supplier], lineKey, 500)).toBeNull();
    const linear = { ...supplier, material: { ...supplier.material, unitType: "METER" } };
    expect(getCartQuantityError([linear], lineKey, 2.5)).toBeNull();
    expect(getCartQuantityError([supplier], lineKey, 2.5)).toContain("whole number");
  });
});

describe("checkout payment amount", () => {
  it("blocks positive sub-cent payments that would round to zero", () => {
    expect(previewInstallmentPayment({ remainingBalance: 100, paymentMethod: "GCASH", amount: 0.001 }).invalidAmount).toBe(true);
    expect(previewQuotationInitialPayment({ invoiceTotal: 100, paymentMethod: "CASH", amountPaid: 0.001 }).invalidAmount).toBe(true);
  });
  it.each(["GCASH", "BANK_TRANSFER"])("previews and posts the full total including delivery for %s", (paymentMethod) => {
    const cart = quotationToCartItems(quotation());
    const invoiceTotal = 44_280 + 500;
    for (const amountPaid of ["", 25_000, 85_000] as const) {
      const resolvedAmount = resolveCheckoutAmountPaid({ invoiceTotal, paymentMethod, paymentOption: "FULL", amountPaid });
      expect(previewQuotationInitialPayment({
        invoiceTotal, paymentMethod, paymentOption: "FULL", amountPaid: resolvedAmount,
      })).toMatchObject({ amountApplied: invoiceTotal, remainingBalance: 0, missingAmount: false, belowMinimum: false, exceedsBalance: false });
      expect(buildSaleCheckoutPayload({
        quotationCheckoutActive: true, quotationId: "q-1", paymentMethod, paymentOption: "FULL",
        amountPaid: resolvedAmount, fulfillment: "DELIVERY", deliveryFee: 500, customerName: "Wesly", cart,
      })).toMatchObject({ amountPaid: invoiceTotal, deliveryFee: 500 });
    }
    expect(resolveCheckoutAmountPaid({ invoiceTotal: 44_280.125, paymentMethod, paymentOption: "FULL", amountPaid: "" })).toBe(44_280.13);
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"])("preserves entered and missing downpayments for %s", (paymentMethod) => {
    for (const amountPaid of ["", 25_000] as const) {
      expect(resolveCheckoutAmountPaid({ invoiceTotal: 100_000, paymentMethod, paymentOption: "DEPOSIT", amountPaid })).toBe(amountPaid);
    }
  });

  it("preserves full cash tender for change calculation", () => {
    const amountPaid = resolveCheckoutAmountPaid({ invoiceTotal: 100_000, paymentMethod: "CASH", paymentOption: "FULL", amountPaid: 110_000 });
    expect(previewQuotationInitialPayment({ invoiceTotal: 100_000, paymentMethod: "CASH", paymentOption: "FULL", amountPaid })).toMatchObject({ amountApplied: 100_000, changeDue: 10_000 });
    expect(resolveCheckoutAmountPaid({ invoiceTotal: 100_000, paymentMethod: "CASH", paymentOption: "FULL", amountPaid: "" })).toBe("");
  });
});

describe("quotation initial payment preview", () => {
  const paidAt = new Date("2026-09-17T08:18:00.000Z");

  it.each(["CASH", "GCASH", "BANK_TRANSFER"])("requires the invoice total when paying in full via %s", (paymentMethod) => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_500,
      paymentMethod,
      amountPaid: 25_125,
      paymentOption: "FULL",
      now: paidAt,
    });

    expect(preview.minimumInitialPayment).toBe(100_500);
    expect(preview.belowMinimum).toBe(true);
    expect(previewQuotationInitialPayment({
      invoiceTotal: 100_500,
      paymentMethod,
      amountPaid: 100_500,
      paymentOption: "FULL",
      now: paidAt,
    })).toMatchObject({ belowMinimum: false, remainingBalance: 0 });
  });

  it("uses the quotation's payment terms when downpayment is selected", () => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_500,
      paymentMethod: "CASH",
      amountPaid: 40_200,
      paymentOption: "DEPOSIT",
      paymentTerms: { initialPaymentPercent: 40, balanceDueDays: 15 },
      now: paidAt,
    });

    expect(preview).toMatchObject({ minimumInitialPayment: 40_200, belowMinimum: false, remainingBalance: 60_300 });
    expect(preview.paymentDueAt.toISOString()).toBe("2026-10-02T08:18:00.000Z");
  });

  it("requires 25% of the invoice total including delivery", () => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_000,
      paymentMethod: "GCASH",
      amountPaid: 24_999.99,
      now: paidAt,
    });

    expect(preview.minimumInitialPayment).toBe(25_000);
    expect(preview.belowMinimum).toBe(true);
    expect(preview.exceedsBalance).toBe(false);
    expect(preview.paymentDueAt.toISOString()).toBe("2026-10-17T08:18:00.000Z");
  });

  it("accepts exactly 25% and previews the remaining balance", () => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_500,
      paymentMethod: "BANK_TRANSFER",
      amountPaid: 25_125,
      now: paidAt,
    });

    expect(preview.minimumInitialPayment).toBe(25_125);
    expect(preview.belowMinimum).toBe(false);
    expect(preview.amountApplied).toBe(25_125);
    expect(preview.remainingBalance).toBe(75_375);
  });

  it("applies cash over-tender as change instead of overpaying", () => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_000,
      paymentMethod: "CASH",
      amountPaid: 110_000,
      now: paidAt,
    });

    expect(preview.amountApplied).toBe(100_000);
    expect(preview.changeDue).toBe(10_000);
    expect(preview.remainingBalance).toBe(0);
    expect(preview.belowMinimum).toBe(false);
    expect(preview.exceedsBalance).toBe(false);
  });

  it("rejects non-cash amounts above the invoice total", () => {
    const preview = previewQuotationInitialPayment({
      invoiceTotal: 100_000,
      paymentMethod: "GCASH",
      amountPaid: 100_000.01,
      now: paidAt,
    });

    expect(preview.exceedsBalance).toBe(true);
    expect(preview.amountApplied).toBe(0);
  });
});

describe("payment receipt mapping", () => {
  it("maps checkout JSON into a payment receipt", () => {
    const paidAt = "2026-09-17T08:18:00.000Z";
    const receipt = toPaymentReceiptFromCompletedSale(
      {
        invoiceNumber: "INV-20260917-1234",
        createdAt: paidAt,
        customerName: "Acme",
        paymentMethod: "CASH",
        totalAmount: 100_000,
        amountPaid: 25_000,
        changeDue: 0,
        paymentDueAt: "2026-10-17T08:18:00.000Z",
        status: "COMPLETED",
        createdBy: { userId: "user-1", displayName: "Alex" },
        payments: [
          {
            id: "pay-1",
            paymentNumber: "PAY-INV-20260917-1234-01",
            sequence: 1,
            paymentMethod: "CASH",
            amountApplied: 25_000,
            amountTendered: 30_000,
            changeDue: 5_000,
            paidAt,
            recordedBy: { userId: "user-1", displayName: "Alex" },
          },
        ],
        items: [],
      },
      new Date(paidAt),
    );

    expect(receipt).toMatchObject({
      invoiceNumber: "INV-20260917-1234",
      paymentNumber: "PAY-INV-20260917-1234-01",
      paidAt,
      staffName: "Alex",
      paymentMethod: "CASH",
      amountApplied: 25_000,
      amountTendered: 30_000,
      changeDue: 5_000,
      cumulativePaid: 25_000,
      remainingBalance: 75_000,
      totalAmount: 100_000,
      paymentDueAt: "2026-10-17T08:18:00.000Z",
      collectionState: "PARTIALLY_PAID",
      customerName: "Acme",
    });
  });
});

describe("installment payment preview", () => {
  it.each(["GCASH", "BANK_TRANSFER"])("uses the remaining balance for full %s payments and preserves partial amounts", (paymentMethod) => {
    for (const paymentOption of ["FULL", "PARTIAL"] as const) {
      const amount = resolveCheckoutAmountPaid({ invoiceTotal: 47_452.53, paymentMethod, paymentOption, amountPaid: 10_000 });
      expect(previewInstallmentPayment({ remainingBalance: 47_452.53, paymentMethod, paymentOption, amount })).toMatchObject({
        amountApplied: paymentOption === "FULL" ? 47_452.53 : 10_000,
        nextRemainingBalance: paymentOption === "FULL" ? 0 : 37_452.53,
        belowMinimum: false,
      });
    }
  });

  it("requires the full cash balance only when full settlement is selected", () => {
    expect(previewInstallmentPayment({ remainingBalance: 1000, paymentMethod: "CASH", paymentOption: "FULL", amount: 250 })).toMatchObject({ belowMinimum: true, nextRemainingBalance: 750 });
    expect(previewInstallmentPayment({ remainingBalance: 1000, paymentMethod: "CASH", paymentOption: "PARTIAL", amount: 250 })).toMatchObject({ belowMinimum: false, nextRemainingBalance: 750 });
  });

  it("applies cash over-tender as change against the remaining balance", () => {
    const preview = previewInstallmentPayment({
      remainingBalance: 75_000,
      paymentMethod: "CASH",
      amount: 80_000,
    });

    expect(preview.amountApplied).toBe(75_000);
    expect(preview.changeDue).toBe(5_000);
    expect(preview.nextRemainingBalance).toBe(0);
    expect(preview.exceedsBalance).toBe(false);
  });

  it("rejects non-cash amounts above the remaining balance", () => {
    const preview = previewInstallmentPayment({
      remainingBalance: 75_000,
      paymentMethod: "GCASH",
      amount: 75_000.01,
    });

    expect(preview.exceedsBalance).toBe(true);
    expect(preview.amountApplied).toBe(0);
  });

  it("previews paying the exact remaining balance", () => {
    const preview = previewInstallmentPayment({
      remainingBalance: 75_375,
      paymentMethod: "BANK_TRANSFER",
      amount: 75_375,
    });

    expect(preview.amountApplied).toBe(75_375);
    expect(preview.nextRemainingBalance).toBe(0);
    expect(preview.exceedsBalance).toBe(false);
  });
});

describe("installment receipt mapping", () => {
  it("maps the recorded installment method instead of the original sale method", () => {
    const paidAt = "2026-09-18T08:18:00.000Z";
    const receipt = toPaymentReceiptFromRecordedPayment(
      {
        id: "pay-2",
        paymentNumber: "PAY-INV-20260917-1234-02",
        sequence: 2,
        paymentMethod: "GCASH",
        amountApplied: 40_000,
        amountTendered: 40_000,
        changeDue: 0,
        paidAt,
        recordedBy: { userId: "user-2", displayName: "Sam" },
      },
      {
        invoiceNumber: "INV-20260917-1234",
        customerName: "Acme",
        totalAmount: 100_000,
        amountPaid: 65_000,
        remainingBalance: 35_000,
        paymentDueAt: "2026-10-17T08:18:00.000Z",
        collectionState: "PARTIALLY_PAID",
        status: "COMPLETED",
      },
    );

    expect(receipt).toMatchObject({
      invoiceNumber: "INV-20260917-1234",
      paymentNumber: "PAY-INV-20260917-1234-02",
      paidAt,
      staffName: "Sam",
      paymentMethod: "GCASH",
      amountApplied: 40_000,
      cumulativePaid: 65_000,
      remainingBalance: 35_000,
      collectionState: "PARTIALLY_PAID",
    });
    expect(buildInstallmentPaymentPayload({
      paymentMethod: "GCASH",
      amount: 40_000,
      idempotencyKey: "pay-2",
    })).toEqual({
      paymentMethod: "GCASH",
      amount: 40_000,
      idempotencyKey: "pay-2",
    });
  });
});


it("never substitutes a later payment when the initial receipt row is unavailable", () => {
  const later = { id: "later", paymentNumber: "PAY-02", sequence: 2, paymentMethod: "GCASH", amountApplied: 100,
    amountTendered: 100, changeDue: 0, paidAt: "2026-10-06T00:00:00Z", recordedBy: null };
  const sale = { invoiceNumber: "INV-RECOVERY", customerName: "Buyer", createdAt: "2026-10-01T00:00:00Z",
    totalAmount: 200, amountPaid: 150, changeDue: 0, paymentMethod: "CASH", items: [], payments: [later] };
  expect(toPaymentReceiptFromCompletedSale(sale)).toBeNull();
  const initial = { ...later, id: "initial", paymentNumber: "PAY-01", sequence: 1, paymentMethod: "CASH",
    amountApplied: 50, amountTendered: 70, changeDue: 20, paidAt: sale.createdAt, recordedBy: { userId: "cashier", displayName: "Original cashier" } };
  expect(toPaymentReceiptFromCompletedSale({ ...sale, payments: [later, initial] })).toMatchObject({
    paymentNumber: "PAY-01", staffName: "Original cashier", paidAt: sale.createdAt, paymentMethod: "CASH",
    amountApplied: 50, amountTendered: 70, changeDue: 20, cumulativePaid: 150, remainingBalance: 50 });
});
