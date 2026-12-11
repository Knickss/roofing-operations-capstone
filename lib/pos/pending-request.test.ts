import { describe, expect, it } from "vitest";
import { isDefinitivePosRejection, pendingPosStorageKey, readPendingPosRequest, type PendingPosRequest } from "./pending-request";

const pending: PendingPosRequest = {
  idempotencyKey: "request-1", body: JSON.stringify({ idempotencyKey: "request-1", amount: 100, paymentMethod: "GCASH" }),
  summary: { customerName: "Jamie", paymentMethod: "GCASH", amount: 100 },
};
describe("pending POS requests", () => {
  it("keeps identities scoped to the cashier and invoice", () => {
    expect(pendingPosStorageKey("cashier-1", "payment:sale-1")).not.toBe(pendingPosStorageKey("cashier-2", "payment:sale-1"));
    expect(pendingPosStorageKey("cashier-1", "payment:sale-1")).not.toBe(pendingPosStorageKey("cashier-1", "payment:sale-2"));
    expect(pendingPosStorageKey("cashier-1", "direct-checkout")).not.toBe(pendingPosStorageKey("cashier-1", "quotation:q-1"));
  });
  it("loads exactly the request body saved before submission", () => {
    expect(readPendingPosRequest({ getItem: () => JSON.stringify(pending) }, "key")).toEqual(pending);
    expect(readPendingPosRequest({ getItem: () => null }, "key")).toBeNull();
  });
  it.each([
    { materialId: "spandrel", selectedColor: "White", expectedUnitPrice: 80, expectedUnitType: "METER",
      panelCuts: [{ panelCount: 515, panelLengthM: 0.6 }, { panelCount: 3, panelLengthM: 0.125 }] },
    { materialId: "spandrel", selectedColor: "White", quantity: 309 },
  ])("preserves new panel groups and legacy scalar requests byte for byte", (item) => {
    const request = { ...pending, body: JSON.stringify({ idempotencyKey: pending.idempotencyKey,
      customerName: "Jamie", paymentMethod: "GCASH", items: [item] }, null, 2) };
    expect(readPendingPosRequest({ getItem: () => JSON.stringify(request) }, "key")).toEqual(request);
  });
  it.each(["invalid JSON", "{}", JSON.stringify({ ...pending, idempotencyKey: "different" }),
    JSON.stringify({ ...pending, summary: { amount: 100 } })])("fails closed for corrupt saved state: %s", (saved) => {
    expect(() => readPendingPosRequest({ getItem: () => saved }, "key")).toThrow();
  });
  it.each([200, 201, 401, 403, 408, 429, 500, 502, 503])("retains recovery state for uncertain or authorization failures: %s", (status) => {
    expect(isDefinitivePosRejection(status)).toBe(false);
  });
  it.each([400, 404, 409, 422])("allows a new reviewed request after a definitive rejection: %s", (status) => {
    expect(isDefinitivePosRejection(status)).toBe(true);
  });
});
