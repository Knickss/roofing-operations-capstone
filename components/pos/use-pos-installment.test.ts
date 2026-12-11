import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_RULES } from "@/lib/business-settings/rules";
import type { SaleDetail, SalePaymentDto } from "@/lib/sales/types";
import { usePosInstallment } from "./use-pos-installment";
import { pendingPosStorageKey } from "@/lib/pos/pending-request";

// Render the hook with persistent state without installing a browser test runtime.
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
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function sale(remainingBalance = 75_000): SaleDetail {
  return {
    id: "sale-1", invoiceNumber: "INV-1", createdAt: "2026-10-01T00:00:00.000Z", customerName: "Janis",
    paymentMethod: "CASH", totalAmount: 100_000, amountPaid: 100_000 - remainingBalance, remainingBalance,
    paymentDueAt: "2026-10-31T00:00:00.000Z", collectionState: remainingBalance ? "PARTIALLY_PAID" : "PAID",
    fulfillment: "PICKUP", deliveryFee: 0, quotationId: "quote-1", quotation: null, status: "COMPLETED",
    createdBy: null, itemCount: 1, changeDue: 0, items: [], voidedAt: null, voidReason: null, voidedBy: null, payments: [],
  };
}
function recorded(amount: number, remainingBalance: number) {
  const payment: SalePaymentDto = {
    id: "pay-2", paymentNumber: "PAY-INV-1-02", sequence: 2, paymentMethod: "GCASH", amountApplied: amount,
    amountTendered: amount, changeDue: 0, paidAt: "2026-10-06T00:00:00.000Z", recordedBy: null,
  };
  return Response.json({ payment, sale: { ...sale(remainingBalance), payments: [payment] } });
}
function render() {
  hooks.stateIndex = 0;
  hooks.refIndex = 0;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React hooks are mocked by this stateful test harness.
  return usePosInstallment({ saleId: "sale-1" });
}

describe("outstanding balance collection", () => {
  beforeEach(() => {
    hooks.state = [sale()];
    hooks.refs = [];
    hooks.effects = [];
    const saved = new Map<string, string>();
    vi.stubGlobal("window", { sessionStorage: { getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key) } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("refreshes the invoice balance without clearing payment inputs", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(sale(50_000))));
    const initial = render();
    initial.setPaymentMethod("GCASH"); initial.setAmountPaid(10_000); initial.setPaymentOption("PARTIAL");
    render();
    await hooks.refresh!();
    const refreshed = render();
    expect(refreshed.sale?.remainingBalance).toBe(50_000);
    expect(refreshed.amountPaid).toBe(10_000);
    expect(refreshed.paymentMethod).toBe("GCASH");
    expect(refreshed.paymentOption).toBe("PARTIAL");
  });

  it.each([true, false])("keeps the recovered balance when the initial invoice load finishes late (success: %s)", async (loadSucceeds) => {
    hooks.state = [];
    const body = JSON.stringify({ paymentMethod: "GCASH", amount: 10_000, idempotencyKey: "saved-payment" });
    window.sessionStorage.setItem(pendingPosStorageKey("user-1", "payment:sale-1"), JSON.stringify({
      idempotencyKey: "saved-payment", body, summary: { customerName: "Janis", paymentMethod: "GCASH", amount: 10_000 },
    }));
    let finishLoad!: (response: Response) => void;
    const request = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { finishLoad = resolve; }))
      .mockResolvedValueOnce(recorded(10_000, 65_000));
    vi.stubGlobal("fetch", request);
    render();
    for (const effect of hooks.effects.splice(0)) effect();
    await render().handleCollectPayment();
    expect(render().sale?.remainingBalance).toBe(65_000);
    finishLoad(loadSucceeds ? Response.json(sale()) : Response.json({ error: "Old load failed" }, { status: 500 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(render().sale?.remainingBalance).toBe(65_000);
    expect(render().loadError).toBeNull();
    expect(request.mock.calls[1][1].body).toBe(body);
  });

  it.each(["GCASH", "BANK_TRANSFER"])("submits the shown remaining balance for full %s payment", async (paymentMethod) => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale())).mockResolvedValueOnce(recorded(75_000, 0));
    vi.stubGlobal("fetch", request);
    const initial = render();
    initial.setPaymentMethod(paymentMethod);
    initial.setPaymentOption("FULL");
    initial.setAmountPaid(10_000);
    const checkout = render();
    expect(checkout.paymentPreview).toMatchObject({ amountApplied: 75_000, nextRemainingBalance: 0 });
    await checkout.handleCollectPayment();
    expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({ paymentMethod, amount: 75_000 });
  });

  it("records multiple partial installments without changing the due date", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json(sale()))
      .mockResolvedValueOnce(recorded(10_000, 65_000))
      .mockResolvedValueOnce(Response.json(sale(65_000)))
      .mockResolvedValueOnce(recorded(20_000, 45_000));
    vi.stubGlobal("fetch", request);
    const initial = render();
    initial.setPaymentMethod("GCASH");
    initial.setAmountPaid(10_000);
    await render().handleCollectPayment();
    const next = render();
    expect(next.sale?.paymentDueAt).toBe(sale().paymentDueAt);
    next.setAmountPaid(20_000);
    await render().handleCollectPayment();
    expect(render().sale).toMatchObject({ remainingBalance: 45_000, paymentDueAt: sale().paymentDueAt });
    const first = JSON.parse(request.mock.calls[1][1].body);
    const second = JSON.parse(request.mock.calls[3][1].body);
    expect(first.amount).toBe(10_000);
    expect(second.amount).toBe(20_000);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
  });

  it("replays an uncertain full payment with its original amount and key after the balance changes", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json(sale()))
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce(recorded(75_000, 0));
    vi.stubGlobal("fetch", request);
    const initial = render();
    initial.setPaymentMethod("GCASH");
    initial.setPaymentOption("FULL");
    await render().handleCollectPayment();
    await render().handleCollectPayment();
    expect(JSON.parse(request.mock.calls[2][1].body)).toEqual(JSON.parse(request.mock.calls[1][1].body));
    expect(render().sale?.remainingBalance).toBe(0);
  });

  it("refreshes a changed balance without silently posting a different full payment", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale(65_000)));
    vi.stubGlobal("fetch", request);
    const initial = render();
    initial.setPaymentMethod("GCASH");
    initial.setPaymentOption("FULL");
    await render().handleCollectPayment();
    expect(request).toHaveBeenCalledTimes(1);
    expect(render().paymentPreview?.amountApplied).toBe(65_000);
  });

  it("blocks an insufficient full cash payment", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale()));
    vi.stubGlobal("fetch", request);
    const initial = render();
    initial.setPaymentOption("FULL");
    initial.setAmountPaid(10_000);
    expect(render().paymentPreview?.belowMinimum).toBe(true);
    await render().handleCollectPayment();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps the same partial request after leaving and reopening the invoice", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale())).mockRejectedValueOnce(new Error("Lost response"))
      .mockResolvedValueOnce(recorded(10_000, 65_000));
    vi.stubGlobal("fetch", request);
    const initial = render(); initial.setPaymentMethod("GCASH"); initial.setAmountPaid(10_000);
    await render().handleCollectPayment();
    hooks.state = [sale(65_000)]; hooks.refs = [];
    await render().handleCollectPayment();
    expect(request.mock.calls[2][1].body).toBe(request.mock.calls[1][1].body);
    expect(render().pendingPayment).toBeNull();
  });

  it("uses the refreshed balance with a new key after a definitive rejection", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale()))
      .mockResolvedValueOnce(Response.json({ error: "Payment exceeds balance" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json(sale(65_000)))
      .mockResolvedValueOnce(Response.json(sale(65_000)))
      .mockResolvedValueOnce(recorded(65_000, 0));
    vi.stubGlobal("fetch", request);
    const initial = render(); initial.setPaymentMethod("GCASH"); initial.setPaymentOption("FULL");
    await render().handleCollectPayment();
    expect(render().pendingPayment).toBeNull();
    expect(render().paymentPreview?.amountApplied).toBe(65_000);
    await render().handleCollectPayment();
    const first = JSON.parse(request.mock.calls[1][1].body);
    const second = JSON.parse(request.mock.calls[4][1].body);
    expect(second.amount).toBe(65_000);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
  });

  it("ignores edited fields when recovering an uncertain collection", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json(sale())).mockRejectedValueOnce(new Error("Lost response"))
      .mockResolvedValueOnce(recorded(10_000, 65_000));
    vi.stubGlobal("fetch", request);
    const initial = render(); initial.setPaymentMethod("GCASH"); initial.setAmountPaid(10_000);
    await render().handleCollectPayment();
    const edited = render(); edited.setPaymentMethod("CASH"); edited.setAmountPaid(20_000);
    await render().handleCollectPayment();
    expect(request.mock.calls[2][1].body).toBe(request.mock.calls[1][1].body);
  });
});
