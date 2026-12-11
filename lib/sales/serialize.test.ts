import { describe, expect, it } from "vitest";
import { serializeSaleDetail, serializeSaleListItem } from "./serialize";
import {
  MIXED_PAYMENT_METHOD,
  formatSalePaymentMethod,
  saleLineDisplayName,
  summarizeSalePaymentMethods,
} from "./types";

const createdAt = new Date("2026-09-11T04:00:00.000Z");

describe("sale serializers", () => {
  it("serializes list rows without exposing mutable catalog names", () => {
    expect(
      serializeSaleListItem({
        id: "sale-1",
        invoiceNumber: "INV-20260911-1234",
        createdAt,
        customerName: "Jamie",
        paymentMethod: "CASH",
        totalAmount: 650,
        amountPaid: 650,
        paymentDueAt: null,
        fulfillment: "DELIVERY",
        deliveryFee: 150,
        quotationId: null,
        quotation: null,
        status: "COMPLETED",
        createdBy: { userId: "user-1", displayName: "Alex" },
        _count: { items: 2 },
      }),
    ).toMatchObject({
      invoiceNumber: "INV-20260911-1234",
      createdAt: createdAt.toISOString(),
      itemCount: 2,
      createdBy: { userId: "user-1", displayName: "Alex" },
      status: "COMPLETED",
      paymentMethod: "CASH",
      amountPaid: 650,
      remainingBalance: 0,
      collectionState: "PAID",
    });
  });

  it("keeps item snapshots on the detail payload", () => {
    const detail = serializeSaleDetail({
      id: "sale-1",
      invoiceNumber: "INV-20260911-1234",
      createdAt,
      customerName: "Jamie",
      paymentMethod: "CASH",
      totalAmount: 500,
      amountPaid: 500,
      changeDue: 0,
      paymentDueAt: null,
      fulfillment: "PICKUP",
      deliveryFee: 0,
      quotationId: "quote-1",
      quotation: { id: "quote-1", clientName: "Acme" },
      status: "VOIDED",
      createdBy: { userId: "user-1", displayName: "Alex" },
      voidedAt: new Date("2026-09-11T05:00:00.000Z"),
      voidReason: "Wrong quantity",
      voidedBy: { userId: "user-2", displayName: "Sam" },
      items: [
        {
          id: "line-1",
          materialId: "hw-1",
          quantity: 2,
          priceSold: 250,
          subtotal: 500,
          selectedColor: "White",
          nameSnapshot: "Tek Screw",
          skuSnapshot: "HW-TEK-001",
          unitTypeSnapshot: "BOX",
        },
      ],
      payments: [
        {
          id: "pay-1",
          saleId: "sale-1",
          paymentNumber: "PAY-INV-20260911-1234-01",
          sequence: 1,
          paymentMethod: "CASH",
          amountApplied: 500,
          amountTendered: 500,
          changeDue: 0,
          paidAt: createdAt,
          recordedBy: { userId: "user-1", displayName: "Alex" },
        },
      ],
    });

    expect(detail.items[0]).toMatchObject({
      nameSnapshot: "Tek Screw",
      skuSnapshot: "HW-TEK-001",
      unitTypeSnapshot: "BOX",
    });
    expect(saleLineDisplayName(detail.items[0])).toBe("Tek Screw (White)");
    expect(detail.voidReason).toBe("Wrong quantity");
    expect(detail.itemCount).toBe(1);
    expect(detail.collectionState).toBe("VOIDED");
    expect(detail.remainingBalance).toBe(0);
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0]?.paymentNumber).toBe("PAY-INV-20260911-1234-01");
  });

  it("derives collection state from payment rows, amount paid, balance, and due date", () => {
    const paidAt = new Date("2026-09-17T08:18:00.000Z");
    const dueAt = new Date("2026-10-17T08:18:00.000Z");
    const detail = serializeSaleDetail(
      {
        id: "sale-2",
        invoiceNumber: "INV-20260917-1234",
        createdAt: paidAt,
        customerName: "Acme",
        paymentMethod: "GCASH",
        totalAmount: 100_000,
        amountPaid: 25_000,
        changeDue: 0,
        paymentDueAt: dueAt,
        fulfillment: "DELIVERY",
        deliveryFee: 500,
        quotationId: "quote-2",
        quotation: { id: "quote-2", clientName: "Acme" },
        status: "COMPLETED",
        createdBy: { userId: "user-1", displayName: "Alex" },
        voidedAt: null,
        voidReason: null,
        voidedBy: null,
        items: [],
        payments: [
          {
            id: "pay-1",
            saleId: "sale-2",
            paymentNumber: "PAY-INV-20260917-1234-01",
            sequence: 1,
            paymentMethod: "GCASH",
            amountApplied: 25_000,
            amountTendered: 25_000,
            changeDue: 0,
            paidAt,
            recordedBy: { userId: "user-1", displayName: "Alex" },
          },
        ],
      },
      paidAt,
    );

    expect(detail).toMatchObject({
      amountPaid: 25_000,
      remainingBalance: 75_000,
      paymentDueAt: dueAt.toISOString(),
      collectionState: "PARTIALLY_PAID",
    });
    expect(detail.payments[0]).toMatchObject({
      paymentNumber: "PAY-INV-20260917-1234-01",
      amountApplied: 25_000,
    });
  });

  it("labels mixed installment methods and keeps sale status separate from collection", () => {
    const paidAt = new Date("2026-09-17T08:18:00.000Z");
    const dueAt = new Date("2026-10-17T08:18:00.000Z");
    const listItem = serializeSaleListItem(
      {
        id: "sale-3",
        invoiceNumber: "INV-20260917-MIXED",
        createdAt: paidAt,
        customerName: "Acme",
        paymentMethod: "GCASH",
        totalAmount: 100_000,
        amountPaid: 65_000,
        paymentDueAt: dueAt,
        fulfillment: "PICKUP",
        deliveryFee: 0,
        quotationId: "quote-3",
        quotation: { id: "quote-3", clientName: "Acme" },
        status: "COMPLETED",
        createdBy: { userId: "user-1", displayName: "Alex" },
        payments: [{ paymentMethod: "GCASH" }, { paymentMethod: "CASH" }],
        _count: { items: 1 },
      },
      paidAt,
    );

    expect(listItem.paymentMethod).toBe(MIXED_PAYMENT_METHOD);
    expect(formatSalePaymentMethod(listItem.paymentMethod)).toBe("Mixed");
    expect(listItem.status).toBe("COMPLETED");
    expect(listItem.collectionState).toBe("PARTIALLY_PAID");
    expect(listItem.remainingBalance).toBe(35_000);
  });

  it("summarizes payment methods from payment rows with a sale-level fallback", () => {
    expect(summarizeSalePaymentMethods([], "CASH")).toBe("CASH");
    expect(
      summarizeSalePaymentMethods([{ paymentMethod: "GCASH" }], "CASH"),
    ).toBe("GCASH");
    expect(
      summarizeSalePaymentMethods(
        [{ paymentMethod: "GCASH" }, { paymentMethod: "GCASH" }],
        "CASH",
      ),
    ).toBe("GCASH");
    expect(
      summarizeSalePaymentMethods(
        [{ paymentMethod: "CASH" }, { paymentMethod: "BANK_TRANSFER" }],
        "CASH",
      ),
    ).toBe(MIXED_PAYMENT_METHOD);
  });
});
