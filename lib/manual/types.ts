export const GUIDE_IDS = [
  "getting-started", "account-and-settings", "find-inventory", "adjust-stock",
  "build-basket", "roofing-sheets", "panel-orders", "checkout-and-deposits", "calculate-estimate",
  "manage-drafts", "issue-quotation", "checkout-quotation", "collect-balance",
  "invoices-and-receipts", "checkout-blockers", "recover-transactions",
] as const;

export type GuideId = (typeof GUIDE_IDS)[number];

export const MANUAL_CATEGORIES = [
  { id: "getting-started", title: "Getting started" },
  { id: "inventory", title: "Inventory" },
  { id: "pos", title: "Direct POS sales" },
  { id: "estimates", title: "Estimates and drafts" },
  { id: "quotations", title: "Quotations" },
  { id: "payments", title: "Outstanding balances and receipts" },
  { id: "troubleshooting", title: "Troubleshooting" },
] as const;

export const MANUAL_SCREENS = {
  inventory: { label: "Open Inventory", href: "/materials" },
  pos: { label: "Open POS", href: "/pos" },
  estimator: { label: "Open Estimator", href: "/estimator" },
  drafts: { label: "Open Drafts", href: "/quotations?view=drafts" },
  quotations: { label: "Open Quotations", href: "/quotations?view=active" },
  archived: { label: "Open Archived quotations", href: "/quotations?view=archived" },
  approved: { label: "Open Accepted quotations", href: "/pos/quotations?tab=approved" },
  balances: { label: "Open Outstanding balances", href: "/pos/quotations?tab=outstanding" },
  history: { label: "Open Sales history", href: "/pos/history" },
  account: { label: "Open Account settings", href: "/account" },
  settings: { label: "Open Settings", href: "/admin/business-settings" },
} as const;

export type ManualGuide = {
  id: GuideId;
  category: (typeof MANUAL_CATEGORIES)[number]["id"];
  title: string;
  summary: string;
  keywords: readonly string[];
  prerequisites: readonly string[];
  steps: readonly string[];
  result: string;
  warnings: readonly string[];
  problems: readonly { problem: string; solution: string }[];
  example?: string;
  related: readonly GuideId[];
  screens: readonly (keyof typeof MANUAL_SCREENS)[];
};
