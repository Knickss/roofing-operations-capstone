import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { authJson, authMutation, requireSameOrigin, requestOrigin } from "./http";

describe("auth HTTP boundary", () => {
  it.each([undefined, "https://evil.test", "null"])("denies untrusted Origin %s", (origin) => {
    const request = new Request("https://app.test/api/auth/login", { method: "POST", headers: origin ? { Origin: origin } : {} });
    expect(requireSameOrigin(request)?.status).toBe(403);
  });
  it("denies same-site subdomain fetches and non-JSON requests", () => {
    expect(requireSameOrigin(new Request("https://app.test/api/auth/login", { method: "POST", headers: { Origin: "https://app.test", "Sec-Fetch-Site": "same-site" } }))?.status).toBe(403);
    expect(requireSameOrigin(new Request("https://app.test/api/auth/login", { method: "POST", headers: { Origin: "https://app.test" }, body: "password=data" }))?.status).toBe(415);
  });
  it("accepts same-origin empty-body actions", () => {
    expect(requireSameOrigin(new Request("https://app.test/api/auth/logout", { method: "POST", headers: { Origin: "https://app.test", "Sec-Fetch-Site": "same-origin" } }))).toBeNull();
  });
  it("rejects an untyped empty transport stream but accepts explicit JSON without Content-Length", () => {
    function streamedRequest(json: boolean) {
      const headers = new Headers({ Origin: "https://app.test", "Sec-Fetch-Site": "same-origin" });
      if (json) headers.set("Content-Type", "application/json");
      const body = new ReadableStream<Uint8Array>({ start(controller) {
        if (json) controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      } });
      const options: RequestInit & { duplex: "half" } = { method: "POST", headers, body, duplex: "half" };
      return new Request("https://app.test/api/auth/logout", options);
    }
    const untyped = streamedRequest(false);
    expect(untyped.body).not.toBeNull();
    expect(untyped.headers.get("content-length")).toBeNull();
    expect(requireSameOrigin(untyped)?.status).toBe(415);
    expect(requireSameOrigin(streamedRequest(true))).toBeNull();
  });
  it("compares with the inbound browser host when Next normalizes the internal URL", () => {
    const request = new Request("http://localhost:4000/api/auth/login", { method: "POST", headers: { Host: "127.0.0.1:4000", Origin: "http://127.0.0.1:4000" } });
    expect(requestOrigin(request)).toBe("http://127.0.0.1:4000");
    expect(requireSameOrigin(request)).toBeNull();
  });
  it("returns no-store errors without logging the thrown secret-bearing message", async () => {
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await authMutation(new Request("https://app.test/api/auth/login", { method: "POST", headers: { Origin: "https://app.test" } }), async () => { throw new Error("password-secret token-secret"); });
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(JSON.stringify(logger.mock.calls)).not.toContain("secret");
      expect(authJson({ success: true }).headers.get("cache-control")).toBe("no-store");
    } finally { logger.mockRestore(); }
  });
});
