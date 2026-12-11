export const RECENT_ACTIVITY_LIMIT = 15;

export type RecentActivityCategory = "BUSINESS" | "SECURITY";
export type RecentActivityKind = "sale" | "quotation" | "draft" | "inventory" | "account";

export type RecentActivityItem = {
  id: string;
  title: string;
  kind: RecentActivityKind;
  reference: string | null;
  targetName: string | null;
  actorName: string;
  createdAt: string;
  href: string | null;
};

export type RecentActivityResponse = {
  category: RecentActivityCategory;
  items: RecentActivityItem[];
};

export function formatActivityTime(value: string, now: number): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "Time unavailable";
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric",
  }).format(timestamp);
}
