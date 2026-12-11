import { describe, expect, it } from "vitest";
import { authLinkFeedback } from "./recovery-messages";

describe("authentication link feedback", () => {
  it("recognizes Supabase's fragment errors without displaying untrusted descriptions", () => {
    const feedback = authLinkFeedback(new URLSearchParams("error=access_denied&error_code=otp_expired&error_description=untrusted"));
    expect(feedback).toMatchObject({ recovery: true, success: false });
    expect(feedback?.message).toBe("This password reset link is invalid or has already been used.");
    expect(feedback?.message).not.toContain("untrusted");
  });

  it("prioritizes an error over a forged success marker", () => {
    expect(authLinkFeedback(new URLSearchParams("status=password-reset&error=anything"))).toMatchObject({ success: false });
  });

  it("distinguishes unavailable recovery from an invalid link", () => {
    expect(authLinkFeedback(new URLSearchParams("recovery=unavailable"))?.message).toContain("temporarily unavailable");
    expect(authLinkFeedback(new URLSearchParams("recovery=invalid"))?.message).toBe("This password reset link is invalid or has already been used.");
  });

  it("shows successful reset guidance and leaves ordinary login visits alone", () => {
    expect(authLinkFeedback(new URLSearchParams("status=password-reset"))).toMatchObject({ success: true, recovery: false });
    expect(authLinkFeedback(new URLSearchParams("next=/"))).toBeNull();
  });
});
