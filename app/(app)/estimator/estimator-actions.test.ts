import { describe, expect, it } from "vitest";
import { canSaveEstimatorDraft, estimatorSummaryMessages } from "./estimator-actions";

describe("estimatorSummaryMessages", () => {
  it("presents panel dimension errors with readable field names", () => {
    expect(estimatorSummaryMessages("", [
      { message: "spandrelTakeoffs[2].panelLengthM must have at most three decimal places." },
      { message: "deckingTakeoffs[0].widthM must be positive." },
      { message: "effectiveCoverageM must be positive." },
    ])).toEqual(["Panel length must have at most three decimal places.", "Width to cover must be positive.", "Catalog effective coverage must be positive."]);
  });
  it("shows a server error once when it is repeated in field issues", () => {
    const message = "Enter an 11-digit mobile number starting with 09.";
    expect(estimatorSummaryMessages(message, [{ message }])).toEqual([message]);
  });

  it("retains distinct errors and deduplicates repeated field messages", () => {
    expect(estimatorSummaryMessages("Unable to save.", [
      { message: "Select a color." }, { message: "Select a color." }, { message: "Enter the client name." },
    ])).toEqual(["Unable to save.", "Select a color.", "Enter the client name."]);
    expect(estimatorSummaryMessages("", [])).toEqual([]);
  });
});

describe("canSaveEstimatorDraft", () => {
  it("allows save only for a current unsaved preview", () => {
    expect(
      canSaveEstimatorDraft({
        hasPreview: false,
        isPreviewCurrent: false,
        isSaved: false,
        isBusy: false,
      }),
    ).toBe(false);
    expect(
      canSaveEstimatorDraft({
        hasPreview: true,
        isPreviewCurrent: true,
        isSaved: false,
        isBusy: false,
      }),
    ).toBe(true);
  });

  it("blocks save for stale, already-saved, or busy states", () => {
    expect(
      canSaveEstimatorDraft({
        hasPreview: true,
        isPreviewCurrent: false,
        isSaved: false,
        isBusy: false,
      }),
    ).toBe(false);
    expect(
      canSaveEstimatorDraft({
        hasPreview: true,
        isPreviewCurrent: true,
        isSaved: true,
        isBusy: false,
      }),
    ).toBe(false);
    expect(
      canSaveEstimatorDraft({
        hasPreview: true,
        isPreviewCurrent: true,
        isSaved: false,
        isBusy: true,
      }),
    ).toBe(false);
  });
});
