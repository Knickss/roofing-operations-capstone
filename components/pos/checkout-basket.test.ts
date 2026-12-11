import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import { previewQuotationInitialPayment, resolveCheckoutAmountPaid, upsertPanelCartLine, type CartItem } from "@/lib/pos/cart";
import { CheckoutBasket } from "./checkout-basket";
import { usePosCheckout } from "./use-pos-checkout";
import { getCustomerNameError, isValidCustomerPhone, type SalePaymentMethod } from "@/lib/sales/checkout";

function DirectBasketFixture({ amountPaid, processing = false, pending = false, requiresCustomer, fulfillment = "PICKUP",
  customerName = "", customerNameTouched = false, customerPhone = "", customerPhoneTouched = false }: {
  amountPaid: number | ""; processing?: boolean; pending?: boolean; requiresCustomer?: boolean;
  fulfillment?: "PICKUP" | "DELIVERY";
  customerName?: string; customerNameTouched?: boolean; customerPhone?: string; customerPhoneTouched?: boolean;
}) {
  const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
  const contactRequired = requiresCustomer ?? fulfillment === "DELIVERY";
  const totalAmount = fulfillment === "DELIVERY" ? 150 : 100;
  return createElement(CheckoutBasket, { checkout: { ...checkout,
    cart: [{ material: { id: "screw", name: "Screw", pricePerMeter: 100, unitType: "PIECE", stockQuantity: 10, fulfillmentMode: "STOCKED" }, quantity: 1, customPrice: 100, selectedColor: null }],
    totalAmount, merchandiseTotal: 100, fulfillment, deliveryFee: fulfillment === "DELIVERY" ? 50 : "", amountPaid, isProcessing: processing, controlsLocked: processing || pending,
    insufficientFullCash: amountPaid === "" || !Number.isFinite(amountPaid) || amountPaid <= 0 || amountPaid < totalAmount,
    requiresCustomer: contactRequired, customerName, customerNameTouched, customerPhone, customerPhoneTouched,
    customerNameError: getCustomerNameError(customerName, contactRequired),
    customerDetailsValid: !getCustomerNameError(customerName, contactRequired) && (!contactRequired || isValidCustomerPhone(customerPhone)),
    pendingCheckout: pending ? { idempotencyKey: "key", body: "{}", summary: { customerName: "Jamie", paymentMethod: "CASH", amount: 100 } } : null,
  }, emptyDescription: "Add products" });
}

vi.mock("@/components/business-rules-provider", () => ({
  useBusinessRules: () => DEFAULT_BUSINESS_RULES,
}));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "user-1" }) }));

const cart: CartItem[] = [{
  material: {
    id: "roof-1", name: "Metal roof", sku: "ROOF-1", category: "ROOFING",
    unitType: "METER", pricePerMeter: 100, stockQuantity: 0,
    fulfillmentMode: "MADE_TO_ORDER", allowedColors: [],
  },
  quantity: 10, customPrice: 100, selectedColor: null,
}];

function BasketFixture({ filled, paymentOption = "FULL", paymentMethod = "CASH", amountPaid = 250 }: {
  filled: boolean;
  paymentOption?: "FULL" | "DEPOSIT";
  paymentMethod?: SalePaymentMethod;
  amountPaid?: number | "";
}) {
  const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
  return createElement(CheckoutBasket, {
    checkout: {
      ...checkout,
      cart: filled ? cart : [],
      quotationId: filled ? "quote-1" : null,
      quotationCheckoutActive: filled,
      initialPaymentActive: filled,
      customerName: filled ? "Wesly" : "Walk-in Customer",
      customerPhone: "09123456789",
      requiresCustomer: filled,
      customerDetailsValid: true,
      merchandiseTotal: filled ? 1000 : 0,
      totalAmount: filled ? 1000 : 0,
      paymentOption,
      paymentMethod,
      amountPaid,
      insufficientFullCash: filled && paymentOption === "FULL" && paymentMethod === "CASH" && (amountPaid === "" || amountPaid < 1000),
      quotationPaymentPreview: filled ? previewQuotationInitialPayment({
        invoiceTotal: 1000, paymentMethod, paymentOption,
        amountPaid: resolveCheckoutAmountPaid({ invoiceTotal: 1000, paymentMethod, paymentOption, amountPaid }),
      }) : null,
    },
    emptyDescription: "Select an approved quotation to fill the basket.",
  });
}

describe("quotation basket payment options", () => {
  it("shows direct physical groups and final-line totals without scalar increment controls", () => {
    function PanelBasket() {
      const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
      const product = { id: "panel", name: "Spandrel", category: "SPANDREL", unitType: "METER", pricePerMeter: 80.25,
        canSellDirectly: true, availability: "AVAILABLE", fulfillmentMode: "STOCKED", stockQuantity: 10 };
      const cart = upsertPanelCartLine([], product, [{ panelCount: 1, panelLengthM: 0.375 }, { panelCount: 1, panelLengthM: 0.375 }], null);
      return createElement(CheckoutBasket, { checkout: { ...checkout, cart, totalAmount: 60.19, merchandiseTotal: 60.19 },
        emptyDescription: "Add products" });
    }
    const html = renderToStaticMarkup(createElement(PanelBasket));
    expect(html).toContain("60.19");
    expect(html).toContain("2 panels");
    expect(html).toContain("0.375 m");
    expect(html).toContain("0.75");
    expect(html).toContain("Remove panels from basket");
    expect(html).toContain("Edit panels");
    expect(html).not.toContain("Quantity for Spandrel");
    expect(html).not.toContain("Increase quantity for Spandrel");
    expect(html).not.toContain("Decrease quantity for Spandrel");
    expect(html).not.toContain("Edit sheets");
  });

  it.each(["pending", "quotation"])("locks physical edits for a %s basket while retaining every length", (state) => {
    function LockedPanelBasket() {
      const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
      const product = { id: "deck", name: "Webdeck", category: "STEEL_DECKING", unitType: "METER", pricePerMeter: 550,
        canSellDirectly: true, fulfillmentMode: "MADE_TO_ORDER", stockQuantity: 0 };
      const cart = upsertPanelCartLine([], product, [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }], null);
      return createElement(CheckoutBasket, { checkout: { ...checkout, cart, totalAmount: 44000, merchandiseTotal: 44000,
        controlsLocked: state === "pending", quotationId: state === "quotation" ? "quote-panel" : null,
        quotationCheckoutActive: state === "quotation",
      }, emptyDescription: "Add products" });
    }
    const html = renderToStaticMarkup(createElement(LockedPanelBasket));
    expect(html).toContain("10 × 6 m");
    expect(html).toContain("5 × 4 m");
    expect(html).toContain("15 panels");
    expect(html).toContain("80 linear meters billed");
    if (state === "quotation") {
      expect(html).not.toContain("Edit panels");
      expect(html).not.toContain("Remove panels from basket");
    } else {
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Edit panels<\/button>/);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Remove panels from basket"/);
    }
  });

  it("renders the saved quotation line amount without recalculating its merged quantity", () => {
    function RoundedBasket() {
      const checkout = usePosCheckout({ quotationId: null, loadCatalog: false });
      return createElement(CheckoutBasket, { checkout: { ...checkout, quotationId: "quote-rounded",
        quotationCheckoutActive: true, cart: [{ ...cart[0], quotationItemId: "quoted-line", quotedSubtotal: 60.18,
          quantity: 0.75, customPrice: 80.25 }], merchandiseTotal: 60.18, totalAmount: 60.18,
      }, emptyDescription: "Select a quotation" });
    }
    const html = renderToStaticMarkup(createElement(RoundedBasket));
    expect(html).toContain("60.18");
    expect(html).not.toContain("60.19");
  });

  it("leaves blank cash neutral and checkout disabled in an empty basket", () => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled: false, amountPaid: "" }));
    const cash = html.match(/<input[^>]*id="amountPaid"[^>]*>/)?.[0];
    expect(cash).toBeDefined();
    expect(cash).not.toContain('aria-invalid="true"');
    expect(cash).not.toContain('aria-describedby="amountPaid-error"');
    expect(html).not.toContain('id="amountPaid-error"');
    expect(html).not.toContain("before finalizing the sale");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Finalize sale<\/button>/);
  });
  it.each([false, true])("shows delivery contact requirements and allows checkout only with valid contact (valid: %s)", (valid) => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: 150, fulfillment: "DELIVERY",
      customerName: valid ? "Jamie" : "", customerPhone: valid ? "09123456789" : "" }));
    expect(html).toContain("Customer name (required)");
    expect(html).toContain("Mobile number (required)");
    expect(html).toContain("Deliveries, downpayments, and supplier orders require a customer name and mobile number.");
    expect(html.match(/<input[^>]*id="customerName"[^>]*>/)?.[0]).not.toContain("placeholder=");
    expect(html.match(/<input[^>]*id="customerPhone"[^>]*>/)?.[0]).not.toContain("placeholder=");
    expect(html).toContain('id="deliveryFee"');
    const disabled = /<button[^>]*disabled=""[^>]*>Finalize sale<\/button>/.test(html);
    expect(disabled).toBe(!valid);
  });
  it("uses a grey placeholder and an empty value for an optional customer name", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: 100 }));
    const name = html.match(/<input[^>]*id="customerName"[^>]*>/)?.[0];
    expect(name).toContain('placeholder="Walk-in Customer"');
    expect(name).toContain('value=""');
    expect(name).toContain("placeholder:text-muted-foreground");
    expect(name).toContain('maxLength="200"');
    expect(html).not.toContain("Customer name (required)");
  });

  it.each([false, true])("removes the mobile placeholder regardless of whether contact is required: %s", (requiresCustomer) => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: 100, requiresCustomer }));
    const phone = html.match(/<input[^>]*id="customerPhone"[^>]*>/)?.[0];
    expect(phone).toBeDefined();
    expect(phone).not.toContain("placeholder=");
    expect(html).toContain("11 digits starting with 09.");
  });

  it("marks both fields required and removes the walk-in placeholder", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: 100, requiresCustomer: true }));
    expect(html).toContain("Customer name (required)");
    expect(html).toContain("Mobile number (required)");
    const name = html.match(/<input[^>]*id="customerName"[^>]*>/)?.[0];
    expect(name).not.toContain("placeholder=");
    expect(name).toContain('required=""');
    expect(html.match(/<input[^>]*id="customerPhone"[^>]*>/)?.[0]).toContain('required=""');
    expect(html).not.toContain('id="customerName-error"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Finalize sale<\/button>/);
  });

  it("shows matching feedback after empty required contact fields are touched", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, {
      amountPaid: 100, requiresCustomer: true, customerNameTouched: true, customerPhoneTouched: true,
    }));
    const name = html.match(/<input[^>]*id="customerName"[^>]*>/)?.[0];
    expect(name).toContain('aria-invalid="true"');
    expect(name).toContain('aria-describedby="customerName-error"');
    expect(html).toContain("Enter a customer name other than Walk-in Customer.");
    expect(html.match(/<input[^>]*id="customerPhone"[^>]*>/)?.[0]).toContain('aria-invalid="true"');
    expect(html).toContain("Enter an 11-digit mobile number starting with 09");
  });

  it("removes name feedback once the required name becomes valid", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, {
      amountPaid: 100, requiresCustomer: true, customerNameTouched: true, customerName: "Jamie", customerPhone: "09123456789",
    }));
    expect(html).not.toContain('id="customerName-error"');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Finalize sale<\/button>/);
  });
  it.each(["", 0, 50, NaN] as const)("disables direct full cash checkout when cash is insufficient: %s", (amountPaid) => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid }));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Finalize sale<\/button>/);
    expect(html).toContain("before finalizing the sale");
    const cash = html.match(/<input[^>]*id="amountPaid"[^>]*>/)?.[0];
    expect(cash).toContain(`aria-invalid="${amountPaid !== ""}"`);
    expect(cash).toContain(`aria-describedby="amountPaid-${amountPaid === "" ? "help" : "error"}"`);
  });

  it("locks basket fields and Clear while a sale is processing", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: 100, processing: true }));
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Clear<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Processing sale\.\.\.<\/button>/);
  });

  it("offers recovery despite empty cash fields and locks fresh checkout edits", () => {
    const html = renderToStaticMarkup(createElement(DirectBasketFixture, { amountPaid: "", pending: true }));
    expect(html).toContain("Recover sale");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Recover sale<\/button>/);
    expect(html).toMatch(/<fieldset[^>]*disabled=""/);
  });
  it.each([false, true])("keeps both options visible with a filled basket: %s", (filled) => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled }));
    expect(html).toContain('aria-label="Payment option"');
    expect(html).toContain("Pay in full");
    expect(html).toContain("Downpayment");
    expect(html).toContain('id="customerPhone"');
    expect(html).toContain('maxLength="11"');
    expect(html).toContain('pattern="09[0-9]{9}"');
    expect(html).toContain('value="09123456789"');
    expect(html).not.toContain('placeholder="09123456789"');
    if (filled) expect(html).toContain("Mobile number (required)");
  });

  it("blocks partial payment in full mode and allows it in downpayment mode", () => {
    const full = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentOption: "FULL" }));
    const deposit = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentOption: "DEPOSIT" }));
    expect(full).toContain("Full payment required");
    expect(full).toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
    expect(deposit).toContain("Minimum initial payment");
    expect(deposit).not.toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
  });

  it.each(["GCASH", "BANK_TRANSFER"] as const)("uses the full invoice without an amount field for %s", (paymentMethod) => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentMethod, amountPaid: "" }));
    expect(html).not.toContain('id="amountPaid"');
    expect(html).toContain("This payment settles the invoice.");
    expect(html).not.toContain("Balance due");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("requires an entered downpayment for %s", (paymentMethod) => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentMethod, paymentOption: "DEPOSIT", amountPaid: "" }));
    expect(html).toContain('id="amountPaid"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
  });

  it("still requires cash received for full cash payments", () => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled: true, amountPaid: "" }));
    expect(html).toContain("Cash received");
    expect(html).toContain('id="amountPaid"');
    expect(html).toContain('aria-describedby="amountPaid-help"');
    expect(html).not.toContain('id="amountPaid-error"');
    expect(html.match(/<input[^>]*id="amountPaid"[^>]*>/)?.[0]).toContain('aria-invalid="false"');
    expect(html).toContain("before finalizing the sale");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
  });

  it.each(["CASH", "GCASH", "BANK_TRANSFER"] as const)("keeps blank downpayments neutral and flags invalid entered amounts for %s", (paymentMethod) => {
    for (const amountPaid of ["", 0, 1, NaN] as const) {
      const html = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentOption: "DEPOSIT", paymentMethod, amountPaid }));
      const amount = html.match(/<input[^>]*id="amountPaid"[^>]*>/)?.[0];
      expect(amount).toContain(`aria-invalid="${amountPaid !== ""}"`);
      expect(amount).toContain(`aria-describedby="amountPaid-${amountPaid === "" ? "help" : "error"}"`);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
    }
  });

  it.each(["FULL", "DEPOSIT"] as const)("clears feedback once cash meets the %s requirement", (paymentOption) => {
    const html = renderToStaticMarkup(createElement(BasketFixture, { filled: true, paymentOption, amountPaid: 1000 }));
    expect(html.match(/<input[^>]*id="amountPaid"[^>]*>/)?.[0]).toContain('aria-invalid="false"');
    expect(html).not.toContain('id="amountPaid-error"');
    expect(html).not.toContain('id="amountPaid-help"');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Collect payment<\/button>/);
  });
});
