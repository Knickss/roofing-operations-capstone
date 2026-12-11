import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";

const mocks = vi.hoisted(() => ({
  authorized: vi.fn(), preferences: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), cookies: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireApiUser: mocks.authorized, getCurrentUserPreferences: mocks.preferences,
  isAuthError: (value: unknown) => value instanceof Response }));
vi.mock("@/lib/supabase/server", () => ({ createMutationClient: async () => ({
  client: { auth: { getUser: mocks.getUser, updateUser: mocks.updateUser } }, assertCookieWrites: mocks.cookies,
}) }));
import { GET, PATCH } from "./route";

const request = (body: unknown, origin = "http://local") => new Request("http://local/api/account/preferences", {
  method: "PATCH", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorized.mockResolvedValue({ id: "employee-1", role: "EMPLOYEE" });
  mocks.preferences.mockResolvedValue(DEFAULT_USER_PREFERENCES);
  mocks.getUser.mockResolvedValue({ data: { user: { id: "employee-1", user_metadata: {
    unrelated: "keep", roofing_preferences: { ...DEFAULT_USER_PREFERENCES, quotationsDefaultTab: "sold" },
  } } }, error: null });
  mocks.updateUser.mockImplementation(async (attributes: { data: Record<string, unknown> }) => ({
    data: { user: { id: "employee-1", user_metadata: attributes.data } }, error: null,
  }));
});

describe("own-account preference API", () => {
  it.each(["EMPLOYEE", "ADMIN", "OWNER"])("allows %s to read only their own preferences", async (role) => {
    mocks.authorized.mockResolvedValue({ id: "employee-1", role });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ preferences: DEFAULT_USER_PREFERENCES });
    expect(mocks.authorized).toHaveBeenCalledWith();
  });
  it("patches the signed-in provider user and preserves other personal preferences", async () => {
    const response = await PATCH(request({ appearance: "dark", tablePageSize: 50 }));
    expect(response.status).toBe(200);
    expect(mocks.updateUser).toHaveBeenCalledWith({ data: { roofing_preferences: {
      ...DEFAULT_USER_PREFERENCES, quotationsDefaultTab: "sold", appearance: "dark", tablePageSize: 50,
    } } });
    expect(mocks.cookies).toHaveBeenCalledOnce();
    expect(await response.json()).toMatchObject({ preferences: { appearance: "dark", quotationsDefaultTab: "sold" } });
  });
  it.each([{ userId: "owner-2", appearance: "dark" }, { role: "OWNER" }, { estimatorPitchDegrees: 90 }])("rejects injected targets and invalid values", async (body) => {
    expect((await PATCH(request(body))).status).toBe(400);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("rejects cross-origin requests and unauthenticated sessions", async () => {
    expect((await PATCH(request({ appearance: "dark" }, "https://elsewhere.example"))).status).toBe(403);
    mocks.authorized.mockResolvedValue(Response.json({ error: "Authentication required." }, { status: 401 }));
    expect((await GET()).status).toBe(401);
    expect((await PATCH(request({ appearance: "dark" }))).status).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("refuses to update a different provider identity", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: "owner-2", user_metadata: {} } }, error: null });
    expect((await PATCH(request({ appearance: "dark" }))).status).toBe(401);
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("reports provider and cookie failures without claiming a confirmed save", async () => {
    mocks.updateUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "private details" } });
    expect((await PATCH(request({ appearance: "dark" }))).status).toBe(503);
    mocks.cookies.mockImplementationOnce(() => { throw new Error("Cookie failure"); });
    const response = await PATCH(request({ appearance: "dark" }));
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("Cookie failure");
  });
});
