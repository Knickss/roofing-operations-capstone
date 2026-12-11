import { beforeEach, describe, expect, it, vi } from "vitest";
import { GUIDE_IDS } from "@/lib/manual/types";

const auth = vi.hoisted(() => ({ requirePageUser: vi.fn() }));
vi.mock("@/lib/auth", () => auth);
vi.mock("./manual-client", () => ({ ManualClient: () => null }));
import ManualPage from "./page";

beforeEach(() => vi.resetAllMocks());

describe("authenticated manual page", () => {
  it.each(["EMPLOYEE", "ADMIN", "OWNER"] as const)("uses the existing auth guard and the same content for %s", async (role) => {
    auth.requirePageUser.mockResolvedValue({ role });
    for (const id of GUIDE_IDS) {
      const page = await ManualPage({ searchParams: Promise.resolve({ topic: id }) });
      expect(page.props).toEqual({ guideId: id });
      expect(page.key).toBeNull(); // Keep filtering state while query-only navigation updates the article.
    }
    expect(auth.requirePageUser).toHaveBeenCalledTimes(GUIDE_IDS.length);
    expect(auth.requirePageUser).toHaveBeenCalledWith();
  });

  it.each([{}, { topic: "unknown" }, { topic: ["adjust-stock", "roofing-sheets"] }])("resolves invalid topics on the server: %j", async (params) => {
    expect((await ManualPage({ searchParams: Promise.resolve(params) })).props.guideId).toBe("getting-started");
  });

  it("propagates the authentication redirect before rendering manual content", async () => {
    const redirect = new Error("NEXT_REDIRECT:/login");
    auth.requirePageUser.mockRejectedValue(redirect);
    await expect(ManualPage({ searchParams: Promise.resolve({ topic: "adjust-stock" }) })).rejects.toBe(redirect);
  });
});
