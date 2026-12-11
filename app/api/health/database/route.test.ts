import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), probe: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireApiUser: mocks.auth, isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRawUnsafe: mocks.probe } }));
import { GET } from "./route";

beforeEach(() => { vi.resetAllMocks(); mocks.auth.mockResolvedValue({ id: "staff" }); });
it.each(["OWNER", "ADMIN", "EMPLOYEE"])("preserves %s access, SELECT 1 and successful fields", async (role) => {
  mocks.auth.mockResolvedValue({ id: "staff", role });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, latencyMs: expect.any(Number) });
  expect(mocks.auth).toHaveBeenCalledWith();
  expect(mocks.probe).toHaveBeenCalledWith("SELECT 1");
});
it.each([new Error("postgresql://private-secret@host:5432/internal SQL"), "private internal error"])("returns fixed 503 text", async (error) => {
  mocks.probe.mockRejectedValue(error);
  const response = await GET();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ ok: false, error: "Database connection failed.", latencyMs: expect.any(Number) });
});
it("denies unauthenticated access before the probe", async () => {
  const denied = Response.json({ error: "Unauthorized" }, { status: 401 });
  mocks.auth.mockResolvedValue(denied);
  expect(await GET()).toBe(denied);
  expect(mocks.probe).not.toHaveBeenCalled();
});
