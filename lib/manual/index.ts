import { MANUAL_GUIDES } from "./guides";
import { MANUAL_CATEGORIES, type GuideId } from "./types";

export { MANUAL_GUIDES } from "./guides";
export { MANUAL_CATEGORIES, MANUAL_SCREENS } from "./types";
export type { GuideId, ManualGuide } from "./types";

export function resolveManualGuide(topic: string | string[] | undefined) {
  return MANUAL_GUIDES.find((guide) => typeof topic === "string" && guide.id === topic)
    ?? MANUAL_GUIDES[0];
}

export function manualGuideHref(id: GuideId) {
  return `/manual?topic=${id}`;
}

export function searchManualGuides(query: string) {
  const needle = query.trim().toLowerCase();
  return MANUAL_CATEGORIES.map((category) => ({
    ...category,
    guides: MANUAL_GUIDES.filter((guide) => guide.category === category.id &&
      (!needle || [guide.title, guide.summary, ...guide.keywords].some((value) => value.toLowerCase().includes(needle)))),
  })).filter((category) => category.guides.length > 0);
}
