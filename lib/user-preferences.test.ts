import { describe, expect, it } from "vitest";
import { DEFAULT_USER_PREFERENCES, parsePreferencePatch, preferredLoginDestination, resolveUserPreferences } from "./user-preferences";

describe("account preferences", () => {
  it("accepts partial updates and all supported personal defaults", () => {
    expect(parsePreferencePatch({ appearance: "dark" })).toEqual({ appearance: "dark" });
    expect(parsePreferencePatch(DEFAULT_USER_PREFERENCES)).toEqual(DEFAULT_USER_PREFERENCES);
    expect(parsePreferencePatch({ estimatorPitchDegrees: 22.5, estimatorLengthMode: "SLOPE_LENGTH", tablePageSize: 50, landingPage: "/pos" }))
      .toEqual({ estimatorPitchDegrees: 22.5, estimatorLengthMode: "SLOPE_LENGTH", tablePageSize: 50, landingPage: "/pos" });
  });
  it.each([null, [], {}, { userId: "someone-else" }, { role: "OWNER" }, { appearance: "auto" },
    { tablePageSize: 999 }, { tablePageSize: "20" }, { landingPage: "https://elsewhere.example" },
    { landingPage: "/admin/users" }, { estimatorPitchDegrees: -1 }, { estimatorPitchDegrees: 89 },
    { estimatorPitchDegrees: NaN }, { estimatorLengthMode: "INVALID" }, { estimatorRedirectToDrafts: "true" },
    { quotationsDefaultTab: "history" }, { posQuotationsDefaultTab: "sold" },
  ])("rejects invalid or injected updates: %j", (patch) => {
    expect(() => parsePreferencePatch(patch)).toThrow();
  });
  it("defaults only malformed stored fields and never trusts metadata roles", () => {
    expect(resolveUserPreferences({ role: "OWNER", roofing_preferences: { appearance: "dark", estimatorPitchDegrees: 91, tablePageSize: 10, landingPage: "/admin/users" } }))
      .toEqual({ ...DEFAULT_USER_PREFERENCES, appearance: "dark", tablePageSize: 10 });
    expect(resolveUserPreferences(null)).toEqual(DEFAULT_USER_PREFERENCES);
  });
  it("uses the personal landing page while preserving explicit internal links", () => {
    const metadata = { roofing_preferences: { landingPage: "/estimator" } };
    expect(preferredLoginDestination(undefined, metadata)).toBe("/estimator");
    expect(preferredLoginDestination("/", metadata)).toBe("/");
    expect(preferredLoginDestination("/pos/quotations?quotationId=123", metadata)).toBe("/pos/quotations?quotationId=123");
    expect(preferredLoginDestination("https://elsewhere.example", metadata)).toBe("/estimator");
    expect(preferredLoginDestination(undefined, { roofing_preferences: { landingPage: "/admin/users" } })).toBe("/");
  });
});
