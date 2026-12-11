import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BUSINESS_SETTINGS } from "@/lib/business-settings/types";
const mocks = vi.hoisted(() => ({ user: vi.fn(), readSettings: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePageUser: mocks.user }));
vi.mock("@/lib/business-settings/server", () => ({ readBusinessSettings: mocks.readSettings }));
import Page from "./page";

beforeEach(() => { vi.resetAllMocks(); mocks.readSettings.mockResolvedValue({ ...DEFAULT_BUSINESS_SETTINGS, version: 0, updatedAt: null }); });
describe("Settings page authorization", () => {
  it("does not query or serialize business settings for employees", async () => {
    mocks.user.mockResolvedValue({ role: "EMPLOYEE" });
    const page = await Page();
    expect(page.props).toMatchObject({ canManageBusiness: false, initialSettings: null, initialError: null });
    expect(mocks.readSettings).not.toHaveBeenCalled();
  });
  it.each(["ADMIN", "OWNER"])("loads Business settings for %s", async (role) => {
    mocks.user.mockResolvedValue({ role });
    expect((await Page()).props).toMatchObject({ canManageBusiness: true, initialSettings: DEFAULT_BUSINESS_SETTINGS });
    expect(mocks.readSettings).toHaveBeenCalledOnce();
  });
});
