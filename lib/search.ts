import { filterNavigationByRole, navigation, type AppRole } from "@/lib/navigation";

export const SEARCH_MAX_LENGTH = 80;
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_RESULT_LIMIT = 12;
export const SEARCH_GROUP_LIMIT = 3;

export const SEARCH_GROUP_LABELS = {
  pages: "Pages & shortcuts",
  materials: "Inventory",
  quotations: "Quotations",
  drafts: "Saved drafts",
  sales: "Sales & invoices",
  users: "Users",
} as const;

export type SearchGroup = keyof typeof SEARCH_GROUP_LABELS;
export type SearchResult = {
  id: string;
  group: SearchGroup;
  title: string;
  description: string;
  href: string;
  score: number;
};
export type SearchResponse = {
  results: SearchResult[];
  unavailableGroups: SearchGroup[];
};

export class SearchQueryError extends Error {}

export function parseSearchQuery(params: URLSearchParams): string {
  for (const key of params.keys()) {
    if (key !== "q" || params.getAll(key).length !== 1) {
      throw new SearchQueryError("Unsupported or repeated search parameter.");
    }
  }
  const raw = params.get("q") ?? "";
  if (raw.length > SEARCH_MAX_LENGTH || /[\u0000-\u001f\u007f]/u.test(raw)) {
    throw new SearchQueryError(`Search must contain at most ${SEARCH_MAX_LENGTH} characters without control characters.`);
  }
  return raw.trim();
}

export function searchMatchScore(query: string, values: readonly (string | null)[]): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 3;
  let score = 3;
  for (const value of values) {
    const text = value?.toLowerCase() ?? "";
    if (text === needle) return 0;
    if (text.startsWith(needle)) score = Math.min(score, 1);
    else if (text.includes(needle)) score = Math.min(score, 2);
  }
  return score;
}

const PAGE_ALIASES: Record<string, string[]> = {
  "/": ["home", "overview"],
  "/materials": ["stock", "materials", "products", "catalog"],
  "/estimator": ["new estimate", "calculator", "roof", "create quotation"],
  "/quotations": ["quotes", "customers", "clients", "drafts", "review"],
  "/pos": ["checkout", "sell", "cashier"],
  "/analytics": ["reports", "financials", "statistics"],
  "/admin/users": ["accounts", "staff", "employees"],
  "/admin/audit-logs": ["activity", "audit", "logs"],
  "/manual": ["help", "manual", "user manual", "instructions", "user guide"],
};

const PAGE_DESCRIPTIONS: Record<string, string> = {
  "/": "Workspace overview",
  "/materials": "Find materials and manage stock",
  "/estimator": "Start a new estimate",
  "/quotations": "Review quotations and their status",
  "/pos": "Create a direct sale",
  "/analytics": "Sales and financial reports",
  "/admin/users": "Manage staff accounts",
  "/admin/audit-logs": "Review business and account activity",
  "/pos/history": "Find invoices and open receipts",
  "/pos/quotations": "Process accepted quotations",
  "/pos/quotations?tab=outstanding": "Review balances and collect payments",
  "/quotations?view=drafts": "Resume saved estimates",
  "/account": "Manage your profile and sign-in details",
  "/manual": "Employee guides for inventory, sales, payments, and receipts",
};

export function searchPages(query: string, role: AppRole): SearchResult[] {
  const pages = [
    ...filterNavigationByRole(navigation, role).map((item) => ({
      title: item.label,
      href: item.href,
      aliases: PAGE_ALIASES[item.href] ?? [],
    })),
    { title: "Sales history", href: "/pos/history", aliases: ["receipts", "invoices", "transactions", "payments", "sales"] },
    { title: "Quotation sales", href: "/pos/quotations", aliases: ["accepted quotations", "process quotation", "quotation checkout"] },
    { title: "Outstanding balances", href: "/pos/quotations?tab=outstanding", aliases: ["collect payment", "collections", "unpaid", "balance", "due", "outstanding"] },
    { title: "Saved drafts", href: "/quotations?view=drafts", aliases: ["drafts", "resume estimate"] },
    { title: "Account settings", href: "/account", aliases: ["profile", "password", "email", "settings"] },
  ];
  const suggestions = ["/materials", "/estimator", "/quotations", "/pos/history", "/account"];
  return pages.flatMap((page): SearchResult[] => {
    const score = searchMatchScore(query, [page.title, ...page.aliases]);
    if (query.trim() ? score === 3 : !suggestions.includes(page.href)) return [];
    return [{ id: `page:${page.href}`, group: "pages", title: page.title,
      description: PAGE_DESCRIPTIONS[page.href] ?? "Open page",
      href: page.href, score }];
  }).sort((a, b) => a.score - b.score).slice(0, query.trim() ? 4 : 5);
}

export function rankSearchResults(results: readonly SearchResult[]): SearchResult[] {
  return [...results].sort((a, b) => a.score - b.score).slice(0, SEARCH_RESULT_LIMIT);
}
