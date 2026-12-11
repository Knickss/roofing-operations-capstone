import { describe, expect, it } from "vitest";
import {
  generateInvoiceNumber,
  assertQuotationConvertible,
  parseSaleCheckoutRequest,
  prepareDirectSale,
  prepareQuotationSale,
  SaleCheckoutError,
  settlePayment,
  settleQuotationInitialPayment,
  isValidCustomerPhone,
  getCustomerNameError,
  type CheckoutMaterial,
} from "./checkout";

const hardware: CheckoutMaterial = {
  id: "hw-1",
  name: "Tek Screw",
  sku: "HW-TEK-001",
  pricePerMeter: 250,
  unitType: "BOX",
  category: "HARDWARE",
  stockQuantity: 10,
  fulfillmentMode: "STOCKED",
  availability: "AVAILABLE",
  allowedColors: [],
};

const roofing: CheckoutMaterial = {
  id: "roof-1",
  name: "RIBTYPE",
  sku: "RF-RIB-001",
  pricePerMeter: 999,
  unitType: "METER",
  category: "ROOFING",
  stockQuantity: 40,
  fulfillmentMode: "MADE_TO_ORDER",
  availability: "AVAILABLE",
  allowedColors: ["Traffic Red"],
};

const flashing: CheckoutMaterial = {
  id: "acc-1",
  name: "Ridge Roll",
  sku: null,
  pricePerMeter: 80,
  unitType: "PIECE",
  category: "ACCESSORIES",
  stockQuantity: 5,
  fulfillmentMode: "STOCKED",
  availability: "AVAILABLE",
  allowedColors: ["White"],
};

describe("Philippine customer mobile numbers", () => {
  it.each(["09123456789", "09999999999", " 09123456789 "])("accepts domestic mobile format %s", (customerPhone) => {
    expect(isValidCustomerPhone(customerPhone)).toBe(true);
    expect(parseSaleCheckoutRequest({ customerPhone, paymentMethod: "GCASH", items: [{ materialId: "hw-1", quantity: 1 }] })).toMatchObject({ customerPhone: customerPhone.trim() });
  });

  it.each(["1234567", "0912345678", "091234567890", "08123456789", "+639123456789", "09123abc789", "0912 345 6789"])("rejects unsupported format %s on the server", (customerPhone) => {
    expect(isValidCustomerPhone(customerPhone)).toBe(false);
    expect(() => parseSaleCheckoutRequest({ customerPhone, paymentMethod: "GCASH", items: [{ materialId: "hw-1", quantity: 1 }] })).toThrow(/11-digit mobile number starting with 09/);
  });

  it("keeps the mobile number optional for ordinary full-payment sales", () => {
    expect(parseSaleCheckoutRequest({ customerPhone: "", paymentMethod: "GCASH", items: [{ materialId: "hw-1", quantity: 1 }] })).toMatchObject({ customerPhone: null });
  });
});

describe("parseSaleCheckoutRequest", () => {
  it.each(["", "  "])("keeps the persisted walk-in fallback for an empty optional name: '%s'", (customerName) => {
    const input = parseSaleCheckoutRequest({ customerName, paymentMethod: "GCASH", items: [{ materialId: "hw-1", quantity: 1 }] });
    expect(input).toMatchObject({ customerName: "Walk-in Customer" });
    if (input.mode !== "DIRECT") throw new Error("Expected direct checkout");
    const prepared = prepareDirectSale({ ...input, materials: [hardware] });
    expect(prepared.customerName).toBe("Walk-in Customer");
  });

  it.each(["A".repeat(201), "Jamie\u0000", "Jamie\tSmith"])("uses the same name format validation on the client and server", (customerName) => {
    expect(getCustomerNameError(customerName)).toMatch(/200 characters without control characters/);
    expect(() => parseSaleCheckoutRequest({ customerName, paymentMethod: "GCASH", items: [{ materialId: "hw-1", quantity: 1 }] })).toThrow(getCustomerNameError(customerName)!);
  });

  it.each(["", "  ", "Walk-in Customer", " WALK-IN CUSTOMER "])("requires a named customer when contact is required: '%s'", (customerName) => {
    expect(getCustomerNameError(customerName, true)).toBe("Enter a customer name other than Walk-in Customer.");
    expect(getCustomerNameError(customerName, false)).toBeNull();
  });

  it("accepts a 200-character name and ordinary punctuation", () => {
    expect(getCustomerNameError("A".repeat(200), true)).toBeNull();
    expect(getCustomerNameError(" María O'Neil-Santos ", true)).toBeNull();
  });
  it("parses a direct POS checkout and ignores client-supplied totals", () => {
    expect(
      parseSaleCheckoutRequest({
        customerName: "  Walk-in Customer  ",
        paymentMethod: "CASH",
        amountPaid: 500,
        totalAmount: 1,
        items: [
          {
            materialId: "hw-1",
            quantity: 2,
            priceSold: 0.01,
            subtotal: 0.02,
          },
        ],
      }),
    ).toEqual({
      mode: "DIRECT",
      customerPhone: null,
      paymentOption: "FULL",
      idempotencyKey: null,
      customerName: "Walk-in Customer",
      paymentMethod: "CASH",
      amountPaid: 500,
      fulfillment: "PICKUP",
      deliveryFee: 0,
      items: [{ materialId: "hw-1", quantity: 2, selectedColor: null }],
    });
  });

  it("parses a quotation checkout without a client item list", () => {
    expect(
      parseSaleCheckoutRequest({
        quotationId: "quote-1",
        paymentMethod: "GCASH",
        amountPaid: 25000,
      }),
    ).toEqual({
      mode: "QUOTATION",
      quotationId: "quote-1",
      customerPhone: null,
      paymentMethod: "GCASH",
      amountPaid: 25000,
      idempotencyKey: null,
      fulfillment: "PICKUP",
      deliveryFee: 0,
    });
  });

  it("normalizes and validates quotation checkout idempotency keys", () => {
    expect(
      parseSaleCheckoutRequest({
        quotationId: "quote-1",
        paymentMethod: "GCASH",
        amountPaid: 25000,
        idempotencyKey: "  checkout-1  ",
      }),
    ).toMatchObject({ idempotencyKey: "checkout-1" });

    expect(() =>
      parseSaleCheckoutRequest({
        quotationId: "quote-1",
        paymentMethod: "GCASH",
        amountPaid: 25000,
        idempotencyKey: "x".repeat(129),
      }),
    ).toThrow(/cannot exceed 128 characters/);
  });

  it("requires an explicit quotation payment amount", () => {
    try {
      parseSaleCheckoutRequest({
        quotationId: "quote-1",
        paymentMethod: "GCASH",
      });
      throw new Error("expected parseSaleCheckoutRequest to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(SaleCheckoutError);
      expect(error).toMatchObject({
        code: "MISSING_QUOTATION_PAYMENT",
        status: 400,
      });
    }
  });

  it("rejects mixed quotation and item payloads", () => {
    expect(() =>
      parseSaleCheckoutRequest({
        quotationId: "quote-1",
        paymentMethod: "CASH",
        amountPaid: 100,
        items: [{ materialId: "hw-1", quantity: 1 }],
      }),
    ).toThrow(SaleCheckoutError);
  });

  it("parses delivery checkout and requires a positive fee", () => {
    expect(
      parseSaleCheckoutRequest({
        customerName: "Jamie",
        paymentMethod: "CASH",
        amountPaid: 800,
        fulfillment: "DELIVERY",
        deliveryFee: 150.555,
        items: [{ materialId: "hw-1", quantity: 2 }],
      }),
    ).toMatchObject({
      fulfillment: "DELIVERY",
      deliveryFee: 150.56,
    });

    expect(() =>
      parseSaleCheckoutRequest({
        customerName: "Jamie",
        paymentMethod: "CASH",
        fulfillment: "DELIVERY",
        items: [{ materialId: "hw-1", quantity: 1 }],
      }),
    ).toThrow(/delivery fee/);

    expect(() =>
      parseSaleCheckoutRequest({
        customerName: "Jamie",
        paymentMethod: "CASH",
        fulfillment: "PICKUP",
        deliveryFee: 50,
        items: [{ materialId: "hw-1", quantity: 1 }],
      }),
    ).toThrow(/Pickup orders cannot include a delivery fee/);
  });
});

describe("prepareDirectSale", () => {
  const deliveryOptions = {
    customerName: "Jamie", customerPhone: "09123456789", paymentOption: "FULL" as const,
    fulfillment: "DELIVERY" as const, deliveryFee: 50,
    items: [{ materialId: hardware.id, quantity: 1 }], materials: [hardware],
  };

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("requires delivery contact even for a fully paid stocked sale using %s", (paymentMethod) => {
    const options = { ...deliveryOptions, paymentMethod, amountPaid: 300 };
    for (const customerPhone of [null, "", "08123456789", "0912345678"]) {
      expect(() => prepareDirectSale({ ...options, customerPhone })).toThrow(expect.objectContaining({ code: "CUSTOMER_REQUIRED", status: 400 }));
    }
    for (const customerName of ["", "  ", "Walk-in Customer", " WALK-IN CUSTOMER "]) {
      expect(() => prepareDirectSale({ ...options, customerName })).toThrow(expect.objectContaining({ code: "CUSTOMER_REQUIRED", status: 400 }));
    }
    expect(prepareDirectSale(options)).toMatchObject({ customerName: "Jamie", customerPhone: "09123456789", totalAmount: 300, amountApplied: 300 });
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("rejects changed prices before settling %s", (paymentMethod) => {
    for (const expectedUnitPrice of [200, 300]) {
      expect(() => prepareDirectSale({ customerName: "Jamie", paymentMethod, amountPaid: 500,
        items: [{ materialId: hardware.id, quantity: 1, expectedUnitPrice }], materials: [hardware] }))
        .toThrow(expect.objectContaining({ code: "PRICE_CHANGED", status: 409 }));
    }
    expect(prepareDirectSale({ customerName: "Jamie", paymentMethod, amountPaid: 250,
      items: [{ materialId: hardware.id, quantity: 1, expectedUnitPrice: 250 }], materials: [hardware] }).totalAmount).toBe(250);
  });

  it("rejects invalid expected prices without accepting client pricing as authoritative", () => {
    expect(() => parseSaleCheckoutRequest({ paymentMethod: "GCASH", items: [{ materialId: hardware.id, quantity: 1, expectedUnitPrice: "250" }] })).toThrow(/finite number/);
  });

  it("prices hardware from the live catalog and allows the sale", () => {
    const sale = prepareDirectSale({
      customerName: "Jamie",
      paymentMethod: "GCASH",
      amountPaid: undefined,
      items: [{ materialId: "hw-1", quantity: 2 }],
      materials: [hardware],
    });

    expect(sale.totalAmount).toBe(500);
    expect(sale.amountPaid).toBe(500);
    expect(sale.amountApplied).toBe(500);
    expect(sale.amountTendered).toBe(500);
    expect(sale.paymentDueAt).toBeNull();
    expect(sale.fulfillment).toBe("PICKUP");
    expect(sale.deliveryFee).toBe(0);
    expect(sale.merchandiseTotal).toBe(500);
    expect(sale.items[0]).toMatchObject({
      priceSold: 250,
      subtotal: 500,
      name: "Tek Screw",
      sku: "HW-TEK-001",
      unitType: "BOX",
    });
  });

  it("honors individual product eligibility overrides", () => {
    for (const material of [roofing, flashing, hardware]) {
      expect(() => prepareDirectSale({ customerName: "Jamie", paymentMethod: "CASH", amountPaid: 1000,
        items: [{ materialId: material.id, quantity: 1 }], materials: [{ ...material, canSellDirectly: false }] })).toThrow(/cannot be sold at the counter/);
    }
  });

  it("rejects unavailable and out-of-stock counter products", () => {
    expect(() =>
      prepareDirectSale({
        customerName: "Jamie",
        paymentMethod: "CASH",
        amountPaid: 500,
        items: [{ materialId: "hw-1", quantity: 1 }],
        materials: [{ ...hardware, availability: "UNAVAILABLE" }],
      }),
    ).toThrow(/unavailable/);

    expect(() =>
      prepareDirectSale({
        customerName: "Jamie",
        paymentMethod: "CASH",
        amountPaid: 3000,
        items: [{ materialId: "hw-1", quantity: 11 }],
        materials: [hardware],
      }),
    ).toThrow(/Stock shortfall/);
  });

  it("adds a delivery fee to the invoice total", () => {
    const sale = prepareDirectSale({
      customerName: "Jamie",
      customerPhone: "09123456789",
      paymentMethod: "CASH",
      amountPaid: 700,
      items: [{ materialId: "hw-1", quantity: 2 }],
      materials: [hardware],
      fulfillment: "DELIVERY",
      deliveryFee: 150,
    });

    expect(sale.merchandiseTotal).toBe(500);
    expect(sale.deliveryFee).toBe(150);
    expect(sale.totalAmount).toBe(650);
    expect(sale.amountPaid).toBe(650);
    expect(sale.amountTendered).toBe(700);
    expect(sale.changeDue).toBe(50);
  });
});

describe("prepareQuotationSale", () => {
  const stockedContactOptions = {
    quotedTotalAmount: 100,
    clientName: "Acme", quotationId: "quote-contact", status: "Approved", effectiveAcceptanceId: "acceptance-fixture", paymentMethod: "GCASH" as const,
    amountPaid: 100, lines: [{ materialId: hardware.id, quantity: 1, subtotal: 100, unitPriceSnapshot: 100, unitTypeSnapshot: "BOX", material: hardware }],
  };

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("requires delivery contact for a fully paid stocked quotation using %s", (paymentMethod) => {
    const options = { ...stockedContactOptions, fulfillment: "DELIVERY" as const, deliveryFee: 50,
      paymentOption: "FULL" as const, paymentMethod, amountPaid: 150 };
    for (const customerPhone of [null, "", "08123456789", "0912345678"]) {
      expect(() => prepareQuotationSale({ ...options, customerPhone })).toThrow(SaleCheckoutError);
    }
    for (const clientName of ["", "  ", "Walk-in Customer", " WALK-IN CUSTOMER "]) {
      expect(() => prepareQuotationSale({ ...options, clientName, customerPhone: "09123456789" }))
        .toThrow(expect.objectContaining({ code: "CUSTOMER_REQUIRED", status: 400 }));
    }
    expect(prepareQuotationSale({ ...options, customerPhone: "09123456789" }))
      .toMatchObject({ customerName: "Acme", customerPhone: "09123456789", totalAmount: 150, amountApplied: 150 });
  });

  it("allows an optional number for fully paid stocked quotations and saves a supplied number", () => {
    expect(prepareQuotationSale(stockedContactOptions).customerPhone).toBeNull();
    expect(prepareQuotationSale({ ...stockedContactOptions, customerPhone: "09123456789" }).customerPhone).toBe("09123456789");
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("requires contact details for a stocked quotation downpayment using %s", (paymentMethod) => {
    expect(() => prepareQuotationSale({ ...stockedContactOptions, paymentMethod, amountPaid: 25 })).toThrow(/mobile number.*required/);
    expect(prepareQuotationSale({ ...stockedContactOptions, paymentMethod, amountPaid: 25, customerPhone: "09123456789" })).toMatchObject({ customerPhone: "09123456789", amountApplied: 25 });
  });

  it("requires a number when downpayment is selected even if it pays the whole stocked invoice", () => {
    expect(() => prepareQuotationSale({ ...stockedContactOptions, paymentOption: "DEPOSIT" })).toThrow(/mobile number.*required/);
  });

  it.each(["FULL", "DEPOSIT"] as const)("requires a number for a supplier quotation in %s mode", (paymentOption) => {
    const options = { ...stockedContactOptions, paymentOption, lines: [{ ...stockedContactOptions.lines[0], material: { ...hardware, fulfillmentMode: "MADE_TO_ORDER" } }] };
    expect(() => prepareQuotationSale(options)).toThrow(/mobile number.*required/);
    expect(prepareQuotationSale({ ...options, customerPhone: "09123456789" }).customerPhone).toBe("09123456789");
  });

  it.each(["1234567", "0912345678", "091234567890", "08123456789", "+639123456789", "0912 345 6789"])("rejects an invalid optional quotation number: %s", (customerPhone) => {
    expect(() => prepareQuotationSale({ ...stockedContactOptions, customerPhone })).toThrow(/11-digit mobile/);
    expect(() => parseSaleCheckoutRequest({ quotationId: "quote-contact", paymentMethod: "GCASH", amountPaid: 100, customerPhone })).toThrow(/11-digit mobile/);
  });

  it("normalizes a quotation contact and validates its payment choice", () => {
    expect(parseSaleCheckoutRequest({ quotationId: "quote-contact", paymentMethod: "CASH", amountPaid: 100, paymentOption: "DEPOSIT", customerPhone: " 09123456789 " })).toMatchObject({ paymentOption: "DEPOSIT", customerPhone: "09123456789" });
    expect(() => parseSaleCheckoutRequest({ quotationId: "quote-contact", paymentMethod: "CASH", amountPaid: 100, customerPhone: 9123456789 })).toThrow(/must be text/);
    expect(() => parseSaleCheckoutRequest({ quotationId: "quote-contact", paymentMethod: "CASH", amountPaid: 100, paymentOption: "OTHER" })).toThrow(/Payment option/);
  });

  it("keeps the quotation's authoritative customer name for contact requirements", () => {
    expect(() => prepareQuotationSale({ ...stockedContactOptions, clientName: "Walk-in Customer", amountPaid: 25, customerPhone: "09123456789" })).toThrow(/customer name.*required/);
  });

  it("keeps quoted snapshot prices even when the catalog has changed", () => {
    const sale = prepareQuotationSale({
      quotedTotalAmount: 5070,
      clientName: "Acme",
      customerPhone: "09123456789",
      quotationId: "quote-1",
      status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
      sale: null,
      paymentMethod: "BANK_TRANSFER",
      amountPaid: 5070,
      lines: [
        {
          materialId: "roof-1",
          unitTypeSnapshot: "METER",
          quantity: 12,
          subtotal: 4920,
          unitPriceSnapshot: 410,
          selectedColor: "Traffic Red",
          material: roofing,
        },
        {
          materialId: "acc-1",
          unitTypeSnapshot: "PIECE",
          quantity: 2,
          subtotal: 150,
          unitPriceSnapshot: 75,
          selectedColor: "White",
          material: flashing,
        },
      ],
    });

    expect(sale.quotationId).toBe("quote-1");
    expect(sale.customerName).toBe("Acme");
    expect(sale.items.map((item) => item.priceSold)).toEqual([410, 75]);
    expect(sale.items.map((item) => item.sku)).toEqual(["RF-RIB-001", null]);
    expect(sale.items.map((item) => item.unitType)).toEqual(["METER", "PIECE"]);
    expect(sale.totalAmount).toBe(5070);
    expect(sale.fulfillment).toBe("PICKUP");
  });

  it("can collect a delivery fee on a quotation sale", () => {
    const sale = prepareQuotationSale({
      quotedTotalAmount: 4920,
      clientName: "Acme",
      customerPhone: "09123456789",
      quotationId: "quote-1",
      status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
      sale: null,
      paymentMethod: "GCASH",
      amountPaid: 5120,
      fulfillment: "DELIVERY",
      deliveryFee: 200,
      lines: [
        {
          materialId: "roof-1",
          unitTypeSnapshot: "METER",
          quantity: 12,
          subtotal: 4920,
          unitPriceSnapshot: 410,
          selectedColor: "Traffic Red",
          material: roofing,
        },
      ],
    });

    expect(sale.merchandiseTotal).toBe(4920);
    expect(sale.deliveryFee).toBe(200);
    expect(sale.totalAmount).toBe(5120);
    expect(sale.amountPaid).toBe(5120);
    expect(sale.paymentDueAt).toBeInstanceOf(Date);
  });

  it("fails when a quoted line is missing a unit-price snapshot", () => {
    expect(() =>
      prepareQuotationSale({
        quotedTotalAmount: 100,
        clientName: "Acme",
        customerPhone: "09123456789",
        quotationId: "quote-1",
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        paymentMethod: "CASH",
        amountPaid: 100,
        lines: [
          {
            materialId: "roof-1",
            unitTypeSnapshot: "METER",
            quantity: 1,
            subtotal: 100,
            unitPriceSnapshot: null,
            selectedColor: "Traffic Red",
            material: roofing,
          },
        ],
      }),
    ).toThrow(/missing a quoted unit price/);
  });

  it("rejects pending, already converted, unavailable, and short-stock quotes", () => {
    expect(() =>
      assertQuotationConvertible({ status: "Pending", sale: null }),
    ).toThrow(/accepted quotations/i);

    expect(() =>
      assertQuotationConvertible({
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        sale: { id: "sale-1" },
      }),
    ).toThrow(/already been converted/);

    expect(() =>
      assertQuotationConvertible({
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        archivedAt: "2026-09-15T00:00:00.000Z",
        sale: null,
      }),
    ).toThrow(/archived quotations/i);

    expect(() =>
      prepareQuotationSale({
        clientName: "Acme",
        customerPhone: "09123456789",
        quotationId: "quote-1",
        status: "Converted to Sale",
        quotedTotalAmount: 75,
        paymentMethod: "CASH",
        amountPaid: 100,
        lines: [
          {
            materialId: "acc-1",
            unitTypeSnapshot: "PIECE",
            quantity: 1,
            subtotal: 75,
            unitPriceSnapshot: 75,
            selectedColor: "White",
            material: flashing,
          },
        ],
      }),
    ).toThrow(/already been converted/);

    expect(() =>
      prepareQuotationSale({
        clientName: "Acme",
        customerPhone: "09123456789",
        quotationId: "quote-1",
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        paymentMethod: "CASH",
        amountPaid: 200,
        quotedTotalAmount: 75,
        lines: [
          {
            materialId: "acc-1",
            unitTypeSnapshot: "PIECE",
            quantity: 1,
            subtotal: 75,
            unitPriceSnapshot: 75,
            selectedColor: "White",
            material: { ...flashing, availability: "UNAVAILABLE" },
          },
        ],
      }),
    ).toThrow(/unavailable/);

    expect(() =>
      prepareQuotationSale({
        clientName: "Acme",
        customerPhone: "09123456789",
        quotationId: "quote-1",
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        paymentMethod: "CASH",
        amountPaid: 400,
        quotedTotalAmount: 450,
        lines: [
          {
            materialId: "acc-1",
            unitTypeSnapshot: "PIECE",
            quantity: 6,
            subtotal: 450,
            unitPriceSnapshot: 75,
            selectedColor: "White",
            material: flashing,
          },
        ],
      }),
    ).toThrow(/Stock shortfall/);
  });

  it("rejects an initial payment below 25% and accepts exactly 25% or the full invoice", () => {
    const now = new Date("2026-09-17T08:18:00.000Z");
    const lines = [
      {
        materialId: "roof-1",
        unitTypeSnapshot: "METER",
        quantity: 100,
        subtotal: 100_000,
        unitPriceSnapshot: 1000,
        selectedColor: "Traffic Red",
        material: roofing,
      },
    ] as const;

    try {
      prepareQuotationSale({
        clientName: "Acme",
        customerPhone: "09123456789",
        quotationId: "quote-1",
        status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
        paymentMethod: "GCASH",
        amountPaid: 24_999.99,
        quotedTotalAmount: 100_000,
        now,
        lines,
      });
      throw new Error("expected prepareQuotationSale to throw");
    } catch (error) {
      expect(error).toMatchObject({
        code: "INITIAL_PAYMENT_BELOW_MINIMUM",
        status: 400,
      });
    }

    const deposit = prepareQuotationSale({
      clientName: "Acme",
      customerPhone: "09123456789",
      quotationId: "quote-1",
      status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
      paymentMethod: "GCASH",
      amountPaid: 25_000,
      quotedTotalAmount: 100_000,
      now,
      lines,
    });
    expect(deposit.totalAmount).toBe(100_000);
    expect(deposit.amountPaid).toBe(25_000);
    expect(deposit.amountApplied).toBe(25_000);
    expect(deposit.changeDue).toBe(0);
    expect(deposit.paymentDueAt?.toISOString()).toBe(
      "2026-10-17T08:18:00.000Z",
    );

    const paidInFull = prepareQuotationSale({
      clientName: "Acme",
      customerPhone: "09123456789",
      quotationId: "quote-1",
      status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
      paymentMethod: "BANK_TRANSFER",
      amountPaid: 100_000,
      quotedTotalAmount: 100_000,
      now,
      lines,
    });
    expect(paidInFull.amountPaid).toBe(100_000);
    expect(paidInFull.amountApplied).toBe(100_000);
  });

  it("applies only the invoice total when cash tender exceeds it", () => {
    const sale = prepareQuotationSale({
      clientName: "Acme",
      customerPhone: "09123456789",
      quotationId: "quote-1",
      status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
      paymentMethod: "CASH",
      amountPaid: 120_000,
      quotedTotalAmount: 100_000,
      now: new Date("2026-09-17T08:18:00.000Z"),
      lines: [
        {
          materialId: "roof-1",
          unitTypeSnapshot: "METER",
          quantity: 100,
          subtotal: 100_000,
          unitPriceSnapshot: 1000,
          selectedColor: "Traffic Red",
          material: roofing,
        },
      ],
    });

    expect(sale.amountTendered).toBe(120_000);
    expect(sale.amountApplied).toBe(100_000);
    expect(sale.amountPaid).toBe(100_000);
    expect(sale.changeDue).toBe(20_000);
  });
});

describe("settlePayment", () => {
  it("requires cash to cover the total and computes change from tender", () => {
    expect(settlePayment(100, "CASH", 150)).toEqual({
      amountTendered: 150,
      amountApplied: 100,
      changeDue: 50,
    });
    expect(() => settlePayment(100, "CASH", 90)).toThrow(/Insufficient amount/);
  });

  it("rejects non-cash direct payments above the invoice total", () => {
    try {
      settlePayment(100, "GCASH", 100.01);
      throw new Error("expected settlePayment to throw");
    } catch (error) {
      expect(error).toMatchObject({ code: "PAYMENT_EXCEEDS_BALANCE" });
    }
  });
});

describe("settleQuotationInitialPayment", () => {
  it("requires 25% of a ₱100,000 invoice", () => {
    expect(settleQuotationInitialPayment(100_000, "GCASH", 25_000)).toEqual({
      amountTendered: 25_000,
      amountApplied: 25_000,
      changeDue: 0,
    });
    try {
      settleQuotationInitialPayment(100_000, "CASH", 24_999.99);
      throw new Error("expected settleQuotationInitialPayment to throw");
    } catch (error) {
      expect(error).toMatchObject({
        code: "INITIAL_PAYMENT_BELOW_MINIMUM",
      });
    }
  });
});


describe("checkout safety", () => {
  const options = { clientName: "Buyer", customerPhone: "09123456789", quotationId: "quote", status: "Approved", effectiveAcceptanceId: "acceptance-fixture",
    quotedTotalAmount: 2000,
    paymentMethod: "CASH" as const, amountPaid: 2000,
    lines: [{ materialId: hardware.id, quantity: 4, subtotal: 2000, unitPriceSnapshot: 500, unitTypeSnapshot: "BOX", material: hardware }] };

  it.each([undefined, null, -1, NaN, Infinity, 0.001, Number.MAX_SAFE_INTEGER])("rejects invalid saved subtotals: %s", (subtotal) => {
    expect(() => prepareQuotationSale({ ...options, lines: [{ ...options.lines[0], subtotal: subtotal as number }] }))
      .toThrow(expect.objectContaining({ code: "INVALID_QUOTED_AMOUNT", status: 409 }));
  });

  it.each([undefined, null, 0, -1, NaN, Infinity, 2000.001, 1999.99, 2000.01, Number.MAX_SAFE_INTEGER])("rejects invalid or unreconciled saved totals: %s", (quotedTotalAmount) => {
    expect(() => prepareQuotationSale({ ...options, quotedTotalAmount: quotedTotalAmount as number }))
      .toThrow(expect.objectContaining({ code: "INVALID_QUOTED_AMOUNT", status: 409 }));
  });

  it("retains a valid zero-cent line alongside a positive quoted line", () => {
    const sale = prepareQuotationSale({ ...options, lines: [...options.lines, { ...options.lines[0], quantity: 0.001,
      subtotal: 0, unitPriceSnapshot: 0.01, unitTypeSnapshot: "METER", material: { ...hardware, unitType: "METER" } }] });
    expect(sale.totalAmount).toBe(2000);
    expect(sale.items[1].subtotal).toBe(0);
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("requires the full updated total including delivery for %s", (paymentMethod) => {
    for (const deliveryFee of [0, 100]) {
      const input = { ...options, paymentOption: "FULL" as const, paymentMethod,
        fulfillment: deliveryFee ? "DELIVERY" as const : "PICKUP" as const, deliveryFee };
      expect(() => prepareQuotationSale({ ...input, amountPaid: 1000 })).toThrow(expect.objectContaining({ code: "INSUFFICIENT_PAYMENT" }));
      expect(prepareQuotationSale({ ...input, amountPaid: 2000 + deliveryFee }).amountApplied).toBe(2000 + deliveryFee);
      if (paymentMethod === "CASH") expect(prepareQuotationSale({ ...input, amountPaid: 2100 + deliveryFee }).changeDue).toBe(100);
      else expect(() => prepareQuotationSale({ ...input, amountPaid: 2100 + deliveryFee })).toThrow(expect.objectContaining({ code: "PAYMENT_EXCEEDS_BALANCE" }));
    }
  });

  it("retains configured deposit minimums and due periods for omitted or explicit deposit options", () => {
    const now = new Date("2026-10-06T00:00:00Z");
    for (const paymentOption of [undefined, "DEPOSIT"] as const) {
      const input = { ...options, now, paymentOption, paymentTerms: { initialPaymentPercent: 40, balanceDueDays: 7 } };
      expect(() => prepareQuotationSale({ ...input, amountPaid: 799 })).toThrow(expect.objectContaining({ code: "INITIAL_PAYMENT_BELOW_MINIMUM" }));
      expect(prepareQuotationSale({ ...input, amountPaid: 800 })).toMatchObject({ amountApplied: 800, paymentDueAt: new Date("2026-10-13T00:00:00Z") });
    }
  });

  it.each([undefined, null, "", "PIECE", "invalid"])("blocks missing or changed quoted unit %s", (unitTypeSnapshot) => {
    expect(() => prepareQuotationSale({ ...options, lines: [{ ...options.lines[0], unitTypeSnapshot }] })).toThrow(expect.objectContaining({ code: "QUOTATION_UNIT_MISMATCH" }));
  });

  it.each(["PIECE", "BOX"])("rejects invalid quoted %s quantities", (unitTypeSnapshot) => {
    for (const quantity of [0.5, 0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => prepareQuotationSale({ ...options, lines: [{ ...options.lines[0], quantity, unitTypeSnapshot, material: { ...hardware, unitType: unitTypeSnapshot } }] }))
        .toThrow(expect.objectContaining({ code: "INVALID_QUOTED_QUANTITY" }));
    }
    expect(prepareQuotationSale({ ...options, lines: [{ ...options.lines[0], quantity: 1, unitTypeSnapshot, material: { ...hardware, unitType: unitTypeSnapshot } }] }).items[0].quantity).toBe(1);
  });

  it("accepts fractional quoted meters and rejects stale direct units", () => {
    expect(prepareQuotationSale({ ...options, lines: [{ ...options.lines[0], quantity: 0.5, unitTypeSnapshot: "METER", material: { ...hardware, unitType: "METER" } }] }).items[0].quantity).toBe(0.5);
    expect(() => prepareDirectSale({ customerName: "Buyer", paymentMethod: "CASH", amountPaid: 500,
      items: [{ materialId: hardware.id, quantity: 1, expectedUnitType: "PIECE" }], materials: [hardware] }))
      .toThrow(expect.objectContaining({ status: 409, code: "MATERIAL_UNIT_CHANGED" }));
  });

  it("generates cryptographic 16-hex invoice suffixes with the existing UTC date", () => {
    const numbers = Array.from({ length: 100 }, () => generateInvoiceNumber(new Date("2026-10-06T23:59:59Z")));
    expect(new Set(numbers).size).toBe(100);
    expect(numbers.every((number) => /^INV-20261006-[0-9A-F]{16}$/.test(number))).toBe(true);
  });
});
