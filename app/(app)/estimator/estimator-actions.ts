export function estimatorValidationMessage(message: string): string {
  return message
    .replace(/(?:payload\.)?(?:spandrelTakeoffs|deckingTakeoffs)\[\d+\]\.(widthM|panelLengthM|effectiveCoverageM)/g,
      (_path, field: string) => field === "widthM" ? "Width to cover" : field === "panelLengthM" ? "Panel length" : "Catalog effective coverage")
    .replace(/\beffectiveCoverageM\b/g, "Catalog effective coverage");
}

export function estimatorSummaryMessages(
  requestError: string,
  issues: readonly { readonly message: string }[],
): readonly string[] {
  return [...new Set([requestError, ...issues.map((issue) => issue.message)].filter(Boolean).map(estimatorValidationMessage))];
}

export function canSaveEstimatorDraft({
  hasPreview,
  isPreviewCurrent,
  isSaved,
  isBusy,
}: {
  readonly hasPreview: boolean;
  readonly isPreviewCurrent: boolean;
  readonly isSaved: boolean;
  readonly isBusy: boolean;
}): boolean {
  return hasPreview && isPreviewCurrent && !isSaved && !isBusy;
}
