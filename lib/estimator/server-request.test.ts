import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { ESTIMATOR_LIMITS as limits } from "./limits";
import { readEstimatorJsonRequest, validationErrorResponse } from "./server-request";

function streamRequest(bytes: number, contentLength?: string, failCancel = false) {
  const cancel = vi.fn(() => { if (failCancel) throw new Error("cancel failed"); });
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === bytes) { controller.close(); return; }
      const size = Math.min(8192, bytes - sent);
      const chunk = new Uint8Array(size).fill(32);
      // JSON object followed by whitespace, including at the exact byte limit.
      if (sent === 0) { chunk[0] = 123; chunk[1] = 125; }
      sent += size;
      controller.enqueue(chunk);
    }, cancel,
  });
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half",
    headers: contentLength === undefined ? {} : { "Content-Length": contentLength } };
  return { request: new Request("http://local", init), cancel };
}

describe("streamed estimator body budget", () => {
  it.each([undefined, "1", "999999999"])("accepts exactly 2 MiB independent of Content-Length %s", async (length) => {
    const { request, cancel } = streamRequest(limits.requestBytes, length);
    expect(await readEstimatorJsonRequest(request)).toEqual({});
    expect(cancel).not.toHaveBeenCalled();
    expect(request.body?.locked).toBe(false);
  });
  it.each([undefined, "1"])("rejects one byte over and cancels without trusting Content-Length %s", async (length) => {
    const { request, cancel } = streamRequest(limits.requestBytes + 1, length);
    const error = await readEstimatorJsonRequest(request).catch((error: unknown) => error);
    const response = validationErrorResponse(error)!;
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: expect.any(String), issues: expect.any(Array) });
    expect(cancel).toHaveBeenCalledOnce();
    expect(request.body?.locked).toBe(false);
  });
  it("preserves 413 when cancellation fails", async () => {
    const { request } = streamRequest(limits.requestBytes + 1, "1", true);
    const error = await readEstimatorJsonRequest(request).catch((error: unknown) => error);
    expect(validationErrorResponse(error)?.status).toBe(413);
  });
  it.each(["", "{", "undefined"])("keeps malformed JSON at 400: %s", async (body) => {
    const error = await readEstimatorJsonRequest(new Request("http://local", { method: "POST", body }))
      .catch((error: unknown) => error);
    expect(validationErrorResponse(error)?.status).toBe(400);
    expect((error as Error).message).toBe("Malformed JSON request body.");
  });
  it("counts UTF-8 bytes rather than string characters and preserves split Unicode", async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ label: "屋😀" }));
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } });
    const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };
    expect(await readEstimatorJsonRequest(new Request("http://local", init))).toEqual({ label: "屋😀" });
  });
  it("preserves Request.json handling of a UTF-8 BOM", async () => {
    expect(await readEstimatorJsonRequest(new Request("http://local", { method: "POST", body: "\uFEFF{}" }))).toEqual({});
  });
});
