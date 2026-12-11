import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import type { Quotation } from "@/lib/quotation-types";
import { usePosCheckout } from "./use-pos-checkout";
import { usePendingPosRequest } from "./use-pending-pos-request";
import { pendingPosStorageKey, readPendingPosRequest } from "@/lib/pos/pending-request";
import { parseSaleCheckoutRequest } from "@/lib/sales/checkout";
import { cartLineKey, type POSMaterial } from "@/lib/pos/cart";
import { type PanelCut } from "@/lib/direct-panel-requirements";

const hooks = vi.hoisted(() => ({
  state: [] as unknown[], refs: [] as { current: unknown }[], stateIndex: 0, refIndex: 0,
  effects: [] as (() => void | (() => void))[],
  refresh: undefined as undefined | (() => Promise<unknown>),
}));
vi.mock("react", () => ({
  useState<T>(initial: T) {
    const index = hooks.stateIndex++;
    if (index >= hooks.state.length) hooks.state[index] = initial;
    return [hooks.state[index] as T, (next: T | ((previous: T) => T)) => {
      hooks.state[index] = typeof next === "function" ? (next as (previous: T) => T)(hooks.state[index] as T) : next;
    }];
  },
  useRef<T>(initial: T) {
    const index = hooks.refIndex++;
    hooks.refs[index] ??= { current: initial };
    return hooks.refs[index];
  },
  useMemo<T>(calculate: () => T) { return calculate(); },
  useCallback<T>(callback: T) { return callback; },
  useEffect(effect: () => void | (() => void)) { hooks.effects.push(effect); },
}));
vi.mock("@/components/screen-refresh", () => ({ useScreenRefresh: (handler: () => Promise<unknown>) => { hooks.refresh = handler; } }));
vi.mock("@/components/business-rules-provider", () => ({ useBusinessRules: () => DEFAULT_BUSINESS_RULES }));
vi.mock("@/components/app-shell", () => ({ useCurrentUser: () => ({ id: "user-1" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

function quotation(fulfillmentMode: "STOCKED" | "MADE_TO_ORDER"): Quotation {
  return {
    id: "quote-1", clientName: "Jamie", status: "Approved", effectiveAcceptanceId: "acceptance-fixture", totalAmount: 1000,
    createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
    roofLength: 0, roofWidth: 0, pitchDegrees: 15, gutterRun: 0,
    items: [{ id: "line-1", materialId: "product-1", quantity: 10, subtotal: 1000, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE",
      material: { id: "product-1", name: "Product", pricePerMeter: 100, unitType: "PIECE",
        category: "HARDWARE", availability: "AVAILABLE", stockQuantity: 100, fulfillmentMode } }],
  };
}
function render(quotationId: string | null = "quote-1", loadCatalog = false, callbacks: Pick<Parameters<typeof usePosCheckout>[0], "onSaleComplete" | "onProcessingChange"> = {}) {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- Matches the existing stateful installment hook harness.
  return usePosCheckout({ quotationId, loadCatalog, ...callbacks });
}

function renderPending() {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React hooks are mocked by this stateful test harness.
  return usePendingPosRequest("direct-checkout");
}

describe("quotation checkout contact rules", () => {
  beforeEach(() => {
    hooks.state = []; hooks.refs = []; hooks.effects = [];
    const saved = new Map<string, string>();
    vi.stubGlobal("window", { sessionStorage: { getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key) } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const screw = { id: "screw", name: "Screw", category: "HARDWARE", unitType: "PIECE", pricePerMeter: 100,
    fulfillmentMode: "STOCKED", stockQuantity: 1, availability: "AVAILABLE", allowedColors: ["Red", "Blue"] };
  const completed = { invoiceNumber: "INV-1", customerName: "Walk-in Customer", createdAt: "2026-10-06T00:00:00Z",
    paymentMethod: "GCASH", totalAmount: 100, amountPaid: 100, changeDue: 0,
    items: [{ materialId: screw.id, quantity: 1, subtotal: 100, nameSnapshot: screw.name }] };
  const panel: POSMaterial = { ...screw, id: "spandrel", name: "Spandrel", category: "SPANDREL", unitType: "METER",
    pricePerMeter: 80, stockQuantity: 1000, allowedColors: ["White", "Blue"], canSellDirectly: true };
  const deck: POSMaterial = { ...panel, id: "deck", name: "Webdeck", category: "STEEL_DECKING", pricePerMeter: 550,
    allowedColors: [], stockQuantity: 1000 };
  const panelCuts = [{ panelCount: 515, panelLengthM: 0.6 }];
  const deckCuts = [{ panelCount: 10, panelLengthM: 6 }, { panelCount: 5, panelLengthM: 4 }];
  const panelSale = { ...completed, totalAmount: 24720, amountPaid: 24720,
    items: [{ materialId: panel.id, quantity: 309, subtotal: 24720, nameSnapshot: panel.name, selectedColor: "White" }] };
  const addPanels = (product: POSMaterial = panel, cuts: readonly PanelCut[] = panelCuts, color: string | null = "White", loadCatalog = false) => {
    const checkout = render(null, loadCatalog);
    checkout.orderPanels(product);
    checkout.savePanels(cuts, color);
  };

  const pending = (idempotencyKey: string) => ({ idempotencyKey, body: JSON.stringify({ idempotencyKey }),
    summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 100 } });

  it("blocks additions over a combined maximum while allowing quantity corrections", async () => {
    const product = { ...screw, minimumSaleQuantity: 100, maximumSaleQuantity: 101, stockQuantity: 500 };
    render(null).addToCart(product, "Red");
    render(null).addToCart(product, "Blue");
    render(null).addToCart(product, "Blue");
    expect(render(null).cart.map((line) => line.quantity)).toEqual([100, 1]);
    expect(render(null).setQuantity("screw::Red", 101)).toBeNull();
    expect(render(null).minimumQuantityIssues[0]).toMatchObject({ code: "ABOVE_SALE_MAXIMUM", quantity: 102 });
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    render(null).setAmountPaid(20000);
    await render(null).handleCheckout();
    expect(fetcher).not.toHaveBeenCalled();
    render(null).setQuantity("screw::Red", 100);
    expect(render(null).minimumQuantityIssues).toEqual([]);
  });
  it("refreshes a lowered maximum after a server rejection without changing quantities or prices", async () => {
    const product = { ...screw, maximumSaleQuantity: 10, stockQuantity: 500 };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ code: "ABOVE_SALE_MAXIMUM", error: "Maximum changed to 1" }, { status: 409 }))
      .mockResolvedValue(Response.json([{ ...product, maximumSaleQuantity: 1, pricePerMeter: 999 }]));
    vi.stubGlobal("fetch", fetcher);
    render(null, true).addToCart(product, "Red");
    render(null, true).setQuantity("screw::Red", 2);
    render(null, true).setAmountPaid(1000);
    await render(null, true).handleCheckout();
    expect(render(null, true).cart[0]).toMatchObject({ quantity: 2, customPrice: 100, material: { maximumSaleQuantity: 1 } });
    expect(render(null, true).minimumQuantityIssues[0].code).toBe("ABOVE_SALE_MAXIMUM");
  });
  it("starts a new product at its minimum, permits smaller additional colors and marks removal/edit shortfalls", () => {
    const product = { ...screw, minimumSaleQuantity: 100, stockQuantity: 150 };
    render(null).addToCart(product, "Red");
    expect(render(null).cart[0].quantity).toBe(100);
    render(null).addToCart(product, "Blue");
    expect(render(null).cart.map((line) => line.quantity)).toEqual([100, 1]);
    expect(render(null).setQuantity("screw::Red", 60)).toBeNull();
    expect(render(null).minimumQuantityIssues[0].quantity).toBe(61);
    expect(render(null).setQuantity("screw::Blue", 40)).toBeNull();
    expect(render(null).minimumQuantityIssues).toEqual([]);
    render(null).removeFromCart("screw::Blue");
    expect(render(null).minimumQuantityIssues[0].quantity).toBe(60);
  });
  it("refuses an initial product below available minimum stock without rounding", () => {
    render(null).addToCart({ ...screw, minimumSaleQuantity: 100, stockQuantity: 99.5 }, "Red");
    expect(render(null).cart).toEqual([]);
  });
  it("refreshes minimums without changing quantities or prices and blocks finalization until corrected", async () => {
    const product = { ...screw, minimumSaleQuantity: 1, stockQuantity: 500 };
    const fetcher = vi.fn().mockResolvedValue(Response.json([{ ...product, minimumSaleQuantity: 100, pricePerMeter: 999 }]));
    vi.stubGlobal("fetch", fetcher);
    render(null, true).addToCart(product, "Red");
    render(null, true).setAmountPaid(1000);
    await hooks.refresh!();
    expect(render(null, true).cart[0]).toMatchObject({ quantity: 1, customPrice: 100, material: { minimumSaleQuantity: 100 } });
    expect(render(null, true).minimumQuantityIssues[0].quantity).toBe(1);
    await render(null, true).handleCheckout();
    expect(fetcher.mock.calls.some((call) => call[1]?.method === "POST")).toBe(false);
  });

  it("keeps the saved subtotal in the basket and full-payment preview", async () => {
    const saved = quotation("STOCKED");
    saved.totalAmount = 60.18;
    saved.items[0] = { ...saved.items[0], quantity: 0.75, subtotal: 60.18, unitPriceSnapshot: 80.25,
      unitTypeSnapshot: "METER", material: { ...saved.items[0].material, unitType: "METER" } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(saved)));
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().quotationCheckoutActive).toBe(true));
    render().setAmountPaid(60.18);
    expect(render()).toMatchObject({ merchandiseTotal: 60.18, totalAmount: 60.18, insufficientFullCash: false,
      quotationPaymentPreview: { amountApplied: 60.18, belowMinimum: false, remainingBalance: 0 } });
  });

  it.each(["09123456789", null, undefined])("prefills the saved quotation phone and keeps legacy quotes usable: %s", async (clientPhone) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...quotation("STOCKED"), clientPhone })));
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().quotationCheckoutActive).toBe(true));
    expect(render()).toMatchObject({ customerName: "Jamie", customerPhone: clientPhone ?? "" });
    render().setCustomerPhone("09987654321");
    expect(render().customerPhone).toBe("09987654321");
  });

  it.each([null, "quote-1"])("does not flag blank cash in an empty basket (quotation: %s)", (quotationId) => {
    expect(render(quotationId)).toMatchObject({ cart: [], amountPaid: "", insufficientFullCash: false });
  });

  it("clears the cash warning when the last item is removed or the basket is cleared", () => {
    render(null).addToCart(screw, "Red");
    expect(render(null).insufficientFullCash).toBe(true);
    const item = render(null).cart[0];
    const lineKey = cartLineKey(item.material.id, item.selectedColor);
    render(null).removeFromCart(lineKey);
    expect(render(null).insufficientFullCash).toBe(false);
    render(null).addToCart(screw, "Red");
    expect(render(null).insufficientFullCash).toBe(true);
    render(null).clearBasket();
    expect(render(null)).toMatchObject({ cart: [], amountPaid: "", insufficientFullCash: false });
  });

  it.each([null, "quote-1"])("resets cash validation after a completed cash sale (quotation: %s)", async (quotationId) => {
    const request = vi.fn().mockResolvedValue(Response.json(quotation("STOCKED")));
    vi.stubGlobal("fetch", request);
    render(quotationId);
    if (quotationId) {
      for (const effect of hooks.effects.splice(0)) effect();
      await vi.waitFor(() => expect(render(quotationId).quotationCheckoutActive).toBe(true));
    } else {
      render(null).addToCart(screw, "Red");
    }
    expect(render(quotationId).insufficientFullCash).toBe(true);
    const totalAmount = render(quotationId).totalAmount;
    render(quotationId).setAmountPaid(totalAmount);
    expect(render(quotationId).insufficientFullCash).toBe(false);
    request.mockResolvedValueOnce(Response.json({ ...completed, paymentMethod: "CASH", totalAmount, amountPaid: totalAmount,
      ...(quotationId ? { quotationId } : {}) }));
    await render(quotationId).handleCheckout();
    expect(render(quotationId)).toMatchObject({ cart: [], amountPaid: "", insufficientFullCash: false, showReceipt: true });
  });

  it.each([null, "quote-1"])("requires valid delivery contact and restores optional contact for stocked pickup (quotation: %s)", async (quotationId) => {
    const request = vi.fn().mockResolvedValue(Response.json(quotation("STOCKED")));
    vi.stubGlobal("fetch", request);
    render(quotationId);
    if (quotationId) {
      for (const effect of hooks.effects.splice(0)) effect();
      await vi.waitFor(() => expect(render(quotationId).quotationCheckoutActive).toBe(true));
      request.mockClear();
    } else {
      render(null).addToCart(screw, "Red");
    }
    const loaded = render(quotationId);
    loaded.setPaymentMethod("GCASH"); loaded.setFulfillment("DELIVERY"); loaded.setDeliveryFee(50);
    expect(render(quotationId).requiresCustomer).toBe(true);
    expect(render(quotationId).customerDetailsValid).toBe(false);
    await render(quotationId).handleCheckout();
    expect(request).not.toHaveBeenCalled();
    render(quotationId).setCustomerPhone("09123456789");
    render(quotationId).setCustomerName("Walk-in Customer");
    await render(quotationId).handleCheckout();
    expect(request).not.toHaveBeenCalled();
    render(quotationId).setCustomerName("Jamie");
    render(quotationId).setCustomerPhone("08123456789");
    await render(quotationId).handleCheckout();
    expect(request).not.toHaveBeenCalled();
    render(quotationId).setCustomerPhone("09123456789");
    expect(render(quotationId).customerDetailsValid).toBe(true);
    const recordedSale = { ...completed, ...(quotationId ? { quotationId } : {}), customerName: "Jamie",
      customerPhone: "09123456789", totalAmount: quotationId ? 1050 : 150, amountPaid: quotationId ? 1050 : 150 };
    request.mockResolvedValueOnce(Response.json(recordedSale));
    await render(quotationId).handleCheckout();
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ fulfillment: "DELIVERY", deliveryFee: 50, customerPhone: "09123456789" });
    // The successful sale resets fields; use a fresh stocked basket to check the reverse transition.
    if (quotationId) {
      hooks.state = []; hooks.refs = []; hooks.effects = [];
      request.mockResolvedValueOnce(Response.json(quotation("STOCKED")));
      render(quotationId);
      for (const effect of hooks.effects.splice(0)) effect();
      await vi.waitFor(() => expect(render(quotationId).quotationCheckoutActive).toBe(true));
    } else render(null).addToCart(screw, "Red");
    render(quotationId).setFulfillment("DELIVERY");
    expect(render(quotationId).requiresCustomer).toBe(true);
    render(quotationId).setFulfillment("PICKUP");
    render(quotationId).setCustomerName(""); render(quotationId).setCustomerPhone("");
    expect(render(quotationId)).toMatchObject({ requiresCustomer: false, customerDetailsValid: true, deliveryFee: "" });
  });

  it.each(["DEPOSIT", "SUPPLIER"])("keeps contact required after switching delivery back to pickup for %s", (kind) => {
    const initial = render(null);
    initial.addToCart(kind === "SUPPLIER" ? { ...screw, fulfillmentMode: "MADE_TO_ORDER" } : screw, "Red");
    if (kind === "DEPOSIT") initial.setPaymentOption("DEPOSIT");
    render(null).setFulfillment("DELIVERY"); render(null).setFulfillment("PICKUP");
    expect(render(null)).toMatchObject({ requiresCustomer: true, customerDetailsValid: false });
  });

  it.each(["", "   ", "  María O'Neil-Santos  "])("saves an optional name using the server fallback or entered name: '%s'", async (name) => {
    const request = vi.fn((_url: string, init: RequestInit) => {
      const input = parseSaleCheckoutRequest(JSON.parse(init.body as string));
      if (input.mode !== "DIRECT") throw new Error("Expected direct checkout");
      return Promise.resolve(Response.json({ ...completed, customerName: input.customerName }));
    });
    vi.stubGlobal("fetch", request);
    const initial = render(null);
    expect(initial.customerName).toBe("");
    initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH"); initial.setCustomerName(name);
    expect(render(null).customerDetailsValid).toBe(true);
    await render(null).handleCheckout();
    expect(render(null).completedSale?.customerName).toBe(name.trim() || "Walk-in Customer");
    expect(render(null).customerName).toBe("");
    expect(render(null).customerNameTouched).toBe(false);
    expect(render(null).customerPhoneTouched).toBe(false);
  });

  it("uses the walk-in name in recovery when the optional input was blank", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Lost response")));
    const initial = render(null); initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    expect(render(null).pendingCheckout?.summary.customerName).toBe("Walk-in Customer");
  });

  it.each(["DEPOSIT", "SUPPLIER"])("blocks a blank or walk-in name for %s even with a valid mobile number", async (kind) => {
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    const initial = render(null);
    initial.addToCart(kind === "SUPPLIER" ? { ...screw, fulfillmentMode: "MADE_TO_ORDER" } : screw, "Red");
    initial.setCustomerPhone("09123456789"); initial.setPaymentMethod("GCASH");
    if (kind === "DEPOSIT") { initial.setPaymentOption("DEPOSIT"); initial.setAmountPaid(25); }
    expect(render(null).requiresCustomer).toBe(true);
    expect(render(null).customerDetailsValid).toBe(false);
    await render(null).handleCheckout();
    expect(render(null).customerNameTouched).toBe(true);
    render(null).setCustomerName("Walk-in Customer");
    await render(null).handleCheckout();
    expect(request).not.toHaveBeenCalled();
    render(null).setCustomerName("Jamie");
    expect(render(null).customerDetailsValid).toBe(true);
  });

  it("clears contact values and touched states when the basket is cleared", () => {
    const initial = render(null); initial.addToCart(screw, "Red");
    initial.setCustomerName("Jamie"); initial.setCustomerPhone("09123456789");
    initial.setCustomerNameTouched(true); initial.setCustomerPhoneTouched(true);
    render(null).clearBasket();
    expect(render(null)).toMatchObject({ customerName: "", customerPhone: "", customerNameTouched: false, customerPhoneTouched: false });
  });

  it.each([true, false])("does not refill a completed basket when the initial quotation load finishes late (success: %s)", async (loadSucceeds) => {
    const requestBody = JSON.stringify({ quotationId: "quote-1", paymentMethod: "GCASH", amountPaid: 1000, idempotencyKey: "saved-checkout" });
    window.sessionStorage.setItem(pendingPosStorageKey("user-1", "quotation:quote-1"), JSON.stringify({
      idempotencyKey: "saved-checkout", body: requestBody, summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 1000 },
    }));
    let finishLoad!: (response: Response) => void;
    const request = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { finishLoad = resolve; }))
      .mockResolvedValueOnce(Response.json({ ...completed, quotationId: "quote-1", totalAmount: 1000, amountPaid: 1000 }));
    vi.stubGlobal("fetch", request);
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await render().handleCheckout();
    expect(render().cart).toHaveLength(0);
    finishLoad(loadSucceeds ? Response.json(quotation("STOCKED")) : Response.json({ error: "Old load failed" }, { status: 500 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(render().cart).toHaveLength(0);
    expect(render().loadedQuotation).toBeNull();
    expect(render().quotationLoadError).toBeNull();
    expect(request.mock.calls[1][1].body).toBe(requestBody);
  });

  it("does not let a delayed old response remove a newer recovery record", () => {
    const previous = renderPending();
    previous.save(pending("old"));
    const key = pendingPosStorageKey("user-1", "direct-checkout");
    window.sessionStorage.setItem(key, JSON.stringify(pending("new")));
    previous.clear("old");
    expect(readPendingPosRequest(window.sessionStorage, key)).toEqual(pending("new"));
  });

  it("does not let a competing basket overwrite an unresolved attempt", () => {
    renderPending().save(pending("original"));
    hooks.state = []; hooks.refs = [];
    const competing = renderPending();
    expect(() => competing.save(pending("competing"))).toThrow("earlier payment needs recovery");
    expect(renderPending().pending).toEqual(pending("original"));
    expect(readPendingPosRequest(window.sessionStorage, pendingPosStorageKey("user-1", "direct-checkout"))).toEqual(pending("original"));
  });

  it("releases the selection lock on unmount and ignores late completion callbacks", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const callbacks = { onSaleComplete: vi.fn(), onProcessingChange: vi.fn() };
    const initial = render(null, false, callbacks);
    const cleanups = hooks.effects.splice(0).map((effect) => effect());
    await Promise.resolve();
    initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    const request = render(null, false, callbacks).handleCheckout();
    for (const cleanup of cleanups) cleanup?.();
    expect(callbacks.onProcessingChange.mock.calls).toEqual([[true], [false]]);
    finish(Response.json(completed));
    await request;
    expect(callbacks.onSaleComplete).not.toHaveBeenCalled();
    expect(callbacks.onProcessingChange.mock.calls).toEqual([[true], [false]]);
  });

  it("caps catalog additions across colors, including repeated calls before rerender", () => {
    const checkout = render(null);
    checkout.addToCart(screw, "Red");
    checkout.addToCart(screw, "Red");
    checkout.addToCart(screw, "Blue");
    expect(render(null).cart).toHaveLength(1);
    expect(render(null).cart[0].quantity).toBe(1);
  });

  it("caps roofing orders when sheet edits or color merges exceed stocked meters", () => {
    const roof = { ...screw, category: "ROOFING", unitType: "METER", stockQuantity: 2 };
    render(null).addToCart(roof);
    render(null).saveSheets([{ sheetCount: 1, length: 3, lengthUnit: "METER" }], "Red");
    expect(render(null).cart).toHaveLength(0);
    render(null).saveSheets([{ sheetCount: 1, length: 1, lengthUnit: "METER" }], "Red");
    expect(render(null).cart[0].quantity).toBe(1);
    render(null).addToCart(roof);
    render(null).saveSheets([{ sheetCount: 1, length: 2, lengthUnit: "METER" }], "Blue");
    expect(render(null).cart).toHaveLength(1);
    render(null).saveSheets([{ sheetCount: 1, length: 1, lengthUnit: "METER" }], "Blue");
    expect(render(null).cart).toHaveLength(2);
  });

  it("blocks all basket mutations while the submitted sale is in flight", async () => {
    let finish!: (response: Response) => void;
    const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", request);
    const initial = render(null); initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    const pending = render(null).handleCheckout();
    const locked = render(null);
    locked.addToCart({ ...screw, id: "other" }, "Red");
    locked.clearBasket(); locked.removeFromCart("screw::Red");
    expect(locked.setQuantity("screw::Red", 1)).toContain("Wait");
    expect(render(null).controlsLocked).toBe(true);
    expect(render(null).cart).toHaveLength(1);
    finish(Response.json(completed));
    await pending;
    expect(render(null).cart).toHaveLength(0);
    expect(render(null).pendingCheckout).toBeNull();
  });

  it("keeps refreshed stock when an older initial catalog request finishes late", async () => {
    let finishInitial!: (response: Response) => void;
    const request = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { finishInitial = resolve; }))
      .mockResolvedValueOnce(Response.json([{ ...screw, stockQuantity: 30 }]));
    vi.stubGlobal("fetch", request);
    render(null, true);
    for (const effect of hooks.effects.splice(0)) effect();
    render(null, true);
    await hooks.refresh!();
    finishInitial(Response.json([{ ...screw, stockQuantity: 2 }]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(render(null, true).materials[0].stockQuantity).toBe(30);
    expect(render(null, true).isLoadingCatalog).toBe(false);
  });

  it("refreshes catalog stock without changing the direct basket or customer/payment inputs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json([{ ...screw, stockQuantity: 30, pricePerMeter: 150 }])));
    const initial = render(null, true);
    initial.addToCart(screw, "Red"); initial.setCustomerName("Draft customer");
    initial.setCustomerPhone("09123456789"); initial.setPaymentMethod("GCASH"); initial.setAmountPaid(100);
    const before = render(null, true);
    const basket = before.cart;
    await hooks.refresh!();
    const refreshed = render(null, true);
    expect(refreshed.materials[0]).toMatchObject({ stockQuantity: 30, pricePerMeter: 150 });
    expect(refreshed.cart).toEqual(basket);
    expect(refreshed.customerName).toBe("Draft customer");
    expect(refreshed.customerPhone).toBe("09123456789");
    expect(refreshed.amountPaid).toBe(100);
    expect(refreshed.paymentMethod).toBe("GCASH");
  });

  it("shows changed quotation lines for review while keeping customer and payment inputs", async () => {
    const original = quotation("STOCKED");
    const updated = { ...original, totalAmount: 2000, items: original.items.map((item) => ({ ...item, quantity: 20, subtotal: 2000 })) };
    const request = vi.fn().mockResolvedValueOnce(Response.json(original)).mockResolvedValueOnce(Response.json(updated));
    vi.stubGlobal("fetch", request);
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().loadedQuotation).not.toBeNull());
    const loaded = render();
    loaded.setCustomerPhone("09123456789"); loaded.setPaymentMethod("GCASH"); loaded.setAmountPaid(1000);
    render(); await hooks.refresh!();
    const refreshed = render();
    expect(refreshed.cart[0].quantity).toBe(20);
    expect(refreshed.totalAmount).toBe(2000);
    expect(refreshed.customerPhone).toBe("09123456789");
    expect(refreshed.paymentMethod).toBe("GCASH");
    expect(refreshed.amountPaid).toBe(1000);
    expect(refreshed.quotationReviewRequired).toBe(true);
    await refreshed.handleCheckout();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("recovers the original direct request after remount without allowing a new basket", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("Lost response")).mockResolvedValueOnce(Response.json(completed));
    vi.stubGlobal("fetch", request);
    const initial = render(null); initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    hooks.state = []; hooks.refs = []; hooks.effects = [];
    const reopened = render(null);
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render(null).pendingCheckout).not.toBeNull());
    reopened.addToCart({ ...screw, id: "other" }, "Red");
    expect(render(null).cart).toHaveLength(0);
    expect(render(null).pendingCheckout).not.toBeNull();
    await render(null).handleCheckout();
    expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
    expect(render(null).pendingCheckout).toBeNull();
  });

  it("updates rejected prices for review and creates a fresh attempt only after confirmation", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Price changed", code: "PRICE_CHANGED" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json([{ ...screw, pricePerMeter: 150 }]))
      .mockResolvedValueOnce(Response.json({ ...completed, totalAmount: 150, amountPaid: 150 }));
    vi.stubGlobal("fetch", request);
    const initial = render(null, true); initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    await render(null, true).handleCheckout();
    expect(request).toHaveBeenCalledTimes(2);
    expect(render(null, true).totalAmount).toBe(150);
    expect(render(null, true).pendingCheckout).toBeNull();
    await render(null, true).handleCheckout();
    const first = JSON.parse(request.mock.calls[0][1].body);
    const second = JSON.parse(request.mock.calls[2][1].body);
    expect(first.items[0].expectedUnitPrice).toBe(100);
    expect(second.items[0].expectedUnitPrice).toBe(150);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
  });

  it.each(["", 0, 50, NaN] as const)("blocks full cash checkout with insufficient cash: %s", async (amount) => {
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    const initial = render(null); initial.addToCart(screw, "Red"); initial.setAmountPaid(amount);
    expect(render(null).insufficientFullCash).toBe(true);
    await render(null).handleCheckout();
    expect(request).not.toHaveBeenCalled();
  });

  it("does not POST when recovery storage cannot persist the attempt", async () => {
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    vi.stubGlobal("window", { sessionStorage: { getItem: () => null, setItem: () => { throw new Error("Storage full"); } } });
    const initial = render(null); initial.addToCart(screw, "Red"); initial.setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { paymentOption: "FULL", fulfillmentMode: "STOCKED", customerPhone: "", requiresCustomer: false, valid: true },
    { paymentOption: "FULL", fulfillmentMode: "STOCKED", customerPhone: "09123456789", requiresCustomer: false, valid: true },
    { paymentOption: "FULL", fulfillmentMode: "STOCKED", customerPhone: "1234567", requiresCustomer: false, valid: false },
    { paymentOption: "DEPOSIT", fulfillmentMode: "STOCKED", customerPhone: "", requiresCustomer: true, valid: false },
    { paymentOption: "DEPOSIT", fulfillmentMode: "STOCKED", customerPhone: "09123456789", requiresCustomer: true, valid: true },
    { paymentOption: "FULL", fulfillmentMode: "MADE_TO_ORDER", customerPhone: "", requiresCustomer: true, valid: false },
    { paymentOption: "FULL", fulfillmentMode: "MADE_TO_ORDER", customerPhone: "09123456789", requiresCustomer: true, valid: true },
    { paymentOption: "DEPOSIT", fulfillmentMode: "MADE_TO_ORDER", customerPhone: "08123456789", requiresCustomer: true, valid: false },
  ] as const)("validates $paymentOption / $fulfillmentMode with mobile '$customerPhone'", async (scenario) => {
    const request = vi.fn().mockResolvedValue(Response.json(quotation(scenario.fulfillmentMode)));
    vi.stubGlobal("fetch", request);
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().quotationCheckoutActive).toBe(true));
    const loaded = render();
    loaded.setPaymentOption(scenario.paymentOption);
    loaded.setCustomerPhone(scenario.customerPhone);
    loaded.setPaymentMethod("GCASH");
    loaded.setAmountPaid(scenario.paymentOption === "DEPOSIT" ? 250 : "");
    const checkout = render();
    expect(checkout.requiresCustomer).toBe(scenario.requiresCustomer);
    expect(checkout.customerDetailsValid).toBe(scenario.valid);
    if (!scenario.valid) {
      await checkout.handleCheckout();
      expect(request).toHaveBeenCalledTimes(1);
    }
  });
  it("requires review after a quotation reload and never resubmits old contact or payment", async () => {
    const original = quotation("STOCKED");
    const updated = { ...original, clientName: "Updated buyer", updatedAt: "2026-10-06T01:00:00Z",
      items: [{ ...original.items[0], quantity: 20, subtotal: 2000 }], totalAmount: 2000 };
    const request = vi.fn().mockResolvedValueOnce(Response.json(original))
      .mockResolvedValueOnce(Response.json({ error: "Quotation changed", code: "QUOTATION_CHANGED" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(updated));
    vi.stubGlobal("fetch", request);
    render(); for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().quotationCheckoutActive).toBe(true));
    render().setAmountPaid(1000); render().setCustomerPhone("09123456789");
    await render().handleCheckout();
    expect(render().pendingCheckout).toBeNull();
    expect(render().quotationReviewRequired).toBe(true);
    expect(render().amountPaid).toBe(""); expect(render().customerPhone).toBe("");
    hooks.effects = []; render(); for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render().totalAmount).toBe(2000));
    await render().handleCheckout();
    expect(request).toHaveBeenCalledTimes(3);
    expect(render().customerName).toBe("Updated buyer");
    render().acknowledgeQuotationReview();
    expect(render().quotationReviewRequired).toBe(false);
    render().setAmountPaid(2000);
    request.mockResolvedValueOnce(Response.json({ ...completed, quotationId: original.id, amountPaid: 2000, totalAmount: 2000 }));
    await render().handleCheckout();
    const oldBody = JSON.parse(request.mock.calls[1][1].body);
    const newBody = JSON.parse(request.mock.calls[3][1].body);
    expect(newBody).toMatchObject({ expectedUpdatedAt: updated.updatedAt, amountPaid: 2000, customerPhone: "" });
    expect(newBody.idempotencyKey).not.toBe(oldBody.idempotencyKey);
  });

  it("removes stale direct-unit lines and requires re-adding current quantities", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ error: "Unit changed", code: "MATERIAL_UNIT_CHANGED" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json([{ ...screw, unitType: "BOX" }]));
    vi.stubGlobal("fetch", request);
    render(null, true).addToCart(screw, "Red"); render(null, true).setPaymentMethod("GCASH");
    await render(null, true).handleCheckout();
    expect(render(null, true).cart).toHaveLength(0);
    expect(render(null, true).catalogReviewNotice).toMatch(/units changed/);
    expect(render(null, true).pendingCheckout).toBeNull();
    await render(null, true).handleCheckout();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves the immutable recovery body and key after a temporary checkout failure", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ error: "Temporary", code: "CHECKOUT_TEMPORARILY_UNAVAILABLE" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json(completed));
    vi.stubGlobal("fetch", request);
    render(null).addToCart(screw, "Red"); render(null).setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    expect(render(null).pendingCheckout).not.toBeNull();
    await render(null).handleCheckout();
    expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
    expect(render(null).pendingCheckout).toBeNull();
  });

  it("recovers the initial direct deposit receipt even when later collections fully settle the invoice", async () => {
    const onSaleComplete = vi.fn();
    const response = { ...completed, totalAmount: 100, amountPaid: 100, remainingBalance: 0,
      payments: [{ id: "initial", sequence: 1, paymentNumber: "PAY-01", paymentMethod: "CASH", amountApplied: 25, amountTendered: 30, changeDue: 5,
        paidAt: completed.createdAt, recordedBy: { userId: "initial", displayName: "Initial cashier" } },
      { id: "later", sequence: 2, paymentNumber: "PAY-02", paymentMethod: "GCASH", amountApplied: 75, amountTendered: 75, changeDue: 0, paidAt: completed.createdAt, recordedBy: null }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(response)));
    window.sessionStorage.setItem(pendingPosStorageKey("user-1", "direct-checkout"), JSON.stringify(pending("recovery-key")));
    await render(null, false, { onSaleComplete }).handleCheckout();
    expect(onSaleComplete.mock.calls[0][0].paymentReceipt).toMatchObject({ paymentNumber: "PAY-01", amountApplied: 25, cumulativePaid: 100, remainingBalance: 0 });
    expect(render(null).pendingCheckout).toBeNull();
  });

  it("adds, merges, edits and removes panel orders through focused callbacks", () => {
    addPanels();
    addPanels(panel, deckCuts);
    addPanels(panel, [{ panelCount: 3, panelLengthM: 0.125 }], "Blue");
    expect(render(null).cart).toHaveLength(2);
    expect(render(null).cart[0]).toMatchObject({ panelCuts: [...panelCuts, ...deckCuts], quantity: 389 });
    render(null).editPanels(cartLineKey(panel.id, "White"));
    expect(render(null).panelOrder).toMatchObject({ cuts: [...panelCuts, ...deckCuts], color: "White" });
    const editor = render(null);
    editor.savePanels(deckCuts, "Blue");
    editor.savePanels(deckCuts, "Blue"); // A stale callback must not save the same entry twice.
    expect(render(null).cart).toHaveLength(1);
    expect(render(null).cart[0]).toMatchObject({ quantity: 80.375, selectedColor: "Blue",
      panelCuts: [{ panelCount: 3, panelLengthM: 0.125 }, ...deckCuts] });
    expect(render(null).panelOrder).toBeNull();
    expect(render(null).setQuantity(cartLineKey(panel.id, "Blue"), 999)).toMatch(/cannot be edited/);
    render(null).removeFromCart(cartLineKey(panel.id, "Blue"));
    expect(render(null).cart).toHaveLength(0);
  });

  it("starts a fresh entry when switching products, and closes or clears without adding cuts", () => {
    addPanels();
    render(null).editPanels(cartLineKey(panel.id, "White"));
    render(null).orderPanels(deck);
    expect(render(null).panelOrder).toEqual({ product: deck });
    render(null).savePanels(deckCuts, null);
    expect(render(null).cart.map((item) => item.panelCuts)).toEqual([panelCuts, deckCuts]);
    render(null).orderPanels(panel); render(null).closePanels();
    render(null).savePanels(panelCuts, "White");
    expect(render(null).cart).toHaveLength(2);
    render(null).editPanels(cartLineKey(panel.id, "White"));
    render(null).clearBasket();
    expect(render(null)).toMatchObject({ panelOrder: null, cart: [], totalAmount: 0 });
  });

  it("rejects unavailable panel products and keeps scalar catalogue actions out of panel lines", () => {
    const checkout = render(null);
    checkout.orderPanels({ ...panel, canSellDirectly: false });
    checkout.orderPanels({ ...panel, availability: "UNAVAILABLE" });
    checkout.orderPanels({ ...panel, unitType: "PIECE" });
    expect(render(null).panelOrder).toBeNull();
    checkout.addToCart(panel, "White");
    expect(render(null).cart).toHaveLength(0);
    expect(render(null).panelOrder).toEqual({ product: panel });
    addPanels();
    render(null).addToCart(panel, "White");
    render(null).addToCart({ ...panel, category: "HARDWARE", unitType: "PIECE" }, "White");
    expect(render(null).cart[0]).toMatchObject({ panelCuts, quantity: 309 });
    // Mouldings remain a separate manually entered piece product.
    render(null).addToCart({ ...screw, category: "SPANDREL", stockQuantity: 100 }, "Red");
    expect(render(null).setQuantity(cartLineKey(screw.id, "Red"), 65)).toBeNull();
    expect(render(null).cart[1].quantity).toBe(65);
    render(null).closePanels();
    render().orderPanels(panel);
    expect(render().panelOrder).toBeNull(); // Quotation sessions cannot add direct panel entries.
  });

  it("keeps failed edits intact at stock and merged group limits", () => {
    const stock = { ...panel, stockQuantity: 0.3 };
    addPanels(stock, [{ panelCount: 1, panelLengthM: 0.1 }]);
    addPanels(stock, [{ panelCount: 1, panelLengthM: 0.2 }], "Blue");
    expect(render(null).cart).toHaveLength(2);
    render(null).editPanels(cartLineKey(panel.id, "Blue"));
    expect(render(null).savePanels([{ panelCount: 1, panelLengthM: 0.201 }], "White")).toContain("Only 0.3 linear meters");
    expect(render(null).cart.map((item) => item.quantity)).toEqual([0.1, 0.2]);
    expect(render(null).panelOrder?.lineKey).toBe(cartLineKey(panel.id, "Blue"));
    expect(render(null).savePanels([{ panelCount: 1, panelLengthM: 0.2 }], "White")).toBeNull();
    expect(render(null).cart).toHaveLength(1);
    expect(render(null).cart[0].quantity).toBe(0.3);
    render(null).clearBasket();
    const groups = Array.from({ length: 32 }, () => ({ panelCount: 1, panelLengthM: 0.125 }));
    addPanels(panel, groups);
    addPanels(panel, [{ panelCount: 1, panelLengthM: 0.125 }]);
    expect(render(null).cart[0].panelCuts).toHaveLength(32);
    expect(render(null).panelOrder).not.toBeNull();
  });

  it("uses final-line rounding and submits groups without preview snapshots or scalar quantity", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ ...panelSale, totalAmount: 60.19, amountPaid: 60.19 }));
    vi.stubGlobal("fetch", request);
    const product = { ...panel, pricePerMeter: 80.25 };
    const cuts = [{ panelCount: 1, panelLengthM: 0.375 }];
    addPanels(product, cuts); addPanels(product, cuts);
    expect(render(null)).toMatchObject({ merchandiseTotal: 60.19, totalAmount: 60.19 });
    render(null).setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    const input = JSON.parse(request.mock.calls[0][1].body);
    expect(input.items).toEqual([{ materialId: panel.id, expectedUnitType: "METER", expectedUnitPrice: 80.25,
      selectedColor: "White", panelCuts: [...cuts, ...cuts] }]);
    expect(render(null)).toMatchObject({ cart: [], panelOrder: null, pendingCheckout: null });
  });

  it("retains physical groups after a definitive price conflict and uses a new key at the reviewed price", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ error: "Price changed", code: "PRICE_CHANGED" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json([{ ...deck, pricePerMeter: 560 }]))
      .mockResolvedValueOnce(Response.json({ ...panelSale, totalAmount: 44800, amountPaid: 44800 }))
      .mockResolvedValueOnce(Response.json([{ ...deck, pricePerMeter: 560 }]));
    vi.stubGlobal("fetch", request);
    addPanels(deck, deckCuts, null, true);
    render(null, true).setPaymentMethod("GCASH");
    await render(null, true).handleCheckout();
    expect(render(null, true)).toMatchObject({ totalAmount: 44800, pendingCheckout: null, controlsLocked: false });
    expect(render(null, true).cart[0]).toMatchObject({ panelCuts: deckCuts, quantity: 80, customPrice: 560,
      panelRequirementSnapshot: { totalPanelCount: 15, batches: [{ panelLengthM: 6 }, { panelLengthM: 4 }] } });
    await render(null, true).handleCheckout();
    const oldInput = JSON.parse(request.mock.calls[0][1].body);
    const newInput = JSON.parse(request.mock.calls[2][1].body);
    expect(oldInput.items[0]).toMatchObject({ expectedUnitPrice: 550, panelCuts: deckCuts });
    expect(newInput.items[0]).toMatchObject({ expectedUnitPrice: 560, panelCuts: deckCuts });
    expect(oldInput.idempotencyKey).not.toBe(newInput.idempotencyKey);
  });

  it("freezes panel callbacks in flight and after response loss, then retries the exact body", async () => {
    let finish!: (response: Response) => void;
    const request = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json(panelSale));
    vi.stubGlobal("fetch", request);
    addPanels(); render(null).setPaymentMethod("GCASH");
    render(null).editPanels(cartLineKey(panel.id, "White"));
    const originalCart = render(null).cart;
    const originalOrder = render(null).panelOrder;
    const attempt = render(null).handleCheckout();
    const tryEdits = () => {
      const locked = render(null);
      locked.savePanels(deckCuts, "Blue"); locked.orderPanels(deck); locked.editPanels(cartLineKey(panel.id, "White"));
      locked.closePanels(); locked.clearBasket(); locked.removeFromCart(cartLineKey(panel.id, "White"));
      expect(locked.setQuantity(cartLineKey(panel.id, "White"), 1)).toMatch(/Wait/);
      expect(render(null)).toMatchObject({ controlsLocked: true, cart: originalCart, panelOrder: originalOrder });
    };
    tryEdits();
    finish(Response.json({ error: "Response unavailable" }, { status: 503 }));
    await attempt;
    tryEdits();
    const body = render(null).pendingCheckout!.body;
    expect(JSON.parse(body).items[0].panelCuts).toEqual(panelCuts);
    await render(null).handleCheckout();
    expect(request.mock.calls[1][1].body).toBe(body);
    expect(render(null)).toMatchObject({ pendingCheckout: null, cart: [], panelOrder: null });
  });

  it("restores panel recovery after remount and blocks edits before the loading effect", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("Lost response")).mockResolvedValueOnce(Response.json(panelSale));
    vi.stubGlobal("fetch", request);
    addPanels(); render(null).setPaymentMethod("GCASH");
    await render(null).handleCheckout();
    const submittedBody = request.mock.calls[0][1].body;
    hooks.state = []; hooks.refs = []; hooks.effects = [];
    const reopened = render(null);
    reopened.orderPanels(deck); reopened.savePanels(deckCuts, null); reopened.addToCart(screw, "Red");
    expect(render(null)).toMatchObject({ cart: [], panelOrder: null, controlsLocked: true });
    for (const effect of hooks.effects.splice(0)) effect();
    await vi.waitFor(() => expect(render(null).pendingCheckout?.body).toBe(submittedBody));
    await render(null).handleCheckout();
    expect(request.mock.calls[1][1].body).toBe(submittedBody);
    expect(render(null)).toMatchObject({ pendingCheckout: null, completedSale: panelSale });
  });

  it.each([true, false])("recovers a committed legacy scalar panel request without converting it (unit expectation: %s)", async (withUnit) => {
    const body = JSON.stringify({ customerName: "Legacy buyer", paymentMethod: "GCASH", idempotencyKey: "legacy-panel-order",
      items: [{ materialId: panel.id, selectedColor: "White", quantity: 309, expectedUnitPrice: 80,
        ...(withUnit ? { expectedUnitType: "METER" } : {}) }] }, null, 2);
    window.sessionStorage.setItem(pendingPosStorageKey("user-1", "direct-checkout"), JSON.stringify({
      idempotencyKey: "legacy-panel-order", body, summary: { customerName: "Legacy buyer", paymentMethod: "GCASH", amount: 24720 },
    }));
    const request = vi.fn().mockResolvedValue(Response.json(panelSale));
    vi.stubGlobal("fetch", request);
    render(null).orderPanels(panel);
    expect(render(null)).toMatchObject({ cart: [], panelOrder: null, controlsLocked: true });
    await render(null).handleCheckout();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1].body).toBe(body);
    expect(render(null).pendingCheckout).toBeNull();
  });

  it("refuses a changed body under the same pending key and permits an identical save", () => {
    const original = { ...pending("same-key"), body: JSON.stringify({ idempotencyKey: "same-key", items: [{ materialId: panel.id, panelCuts }] }) };
    renderPending().save(original);
    renderPending().save(original);
    const changed = { ...original, body: JSON.stringify({ idempotencyKey: "same-key", items: [{ materialId: panel.id, panelCuts: deckCuts }] }) };
    expect(() => renderPending().save(changed)).toThrow(/earlier payment needs recovery/);
    expect(readPendingPosRequest(window.sessionStorage, pendingPosStorageKey("user-1", "direct-checkout"))).toEqual(original);
  });

});
