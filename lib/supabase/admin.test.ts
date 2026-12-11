import { beforeEach, describe, expect, it, vi } from "vitest";

const { listUsers } = vi.hoisted(() => ({ listUsers: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: { admin: { listUsers } } }) }));
vi.mock("@/lib/supabase/config", () => ({
  getSupabasePublicConfig: () => ({ url: "https://test.supabase.co" }),
  getSupabaseSecretKey: () => "server-test-key",
}));

import { listAuthIdentities } from "./admin";

function user(id: string, created_at: string) {
  return { id, email: `${id}@example.com`, created_at, last_sign_in_at: null };
}
beforeEach(() => { vi.resetAllMocks(); });

describe("Supabase account pagination", () => {
  it("retrieves accounts beyond the first Auth page and preserves never-signed-in state", async () => {
    listUsers.mockResolvedValueOnce({ data: { users: [user("one", "2026-01-01"), user("two", "2026-01-02")] }, error: null })
      .mockResolvedValueOnce({ data: { users: [user("three", "2026-01-03")] }, error: null });

    const identities = await listAuthIdentities(2);

    expect(identities.map((identity) => identity.id)).toEqual(["three", "two", "one"]);
    expect(identities.every((identity) => identity.lastSignInAt === null)).toBe(true);
    expect(listUsers).toHaveBeenNthCalledWith(1, { page: 1, perPage: 2 });
    expect(listUsers).toHaveBeenNthCalledWith(2, { page: 2, perPage: 2 });
  });

  it("checks the next page when the last populated page is exactly full", async () => {
    listUsers.mockResolvedValueOnce({ data: { users: [user("one", "2026-01-01")] }, error: null })
      .mockResolvedValueOnce({ data: { users: [] }, error: null });
    expect(await listAuthIdentities(1)).toHaveLength(1);
    expect(listUsers).toHaveBeenCalledTimes(2);
  });

  it("fails the whole listing instead of silently returning a partial account list", async () => {
    const error = new Error("Auth service unavailable");
    listUsers.mockResolvedValueOnce({ data: { users: [user("one", "2026-01-01")] }, error: null })
      .mockResolvedValueOnce({ data: null, error });
    await expect(listAuthIdentities(1)).rejects.toBe(error);
  });
});
