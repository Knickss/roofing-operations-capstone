import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Calculator,
  CircleHelp,
  FileClock,
  FileText,
  HomeIcon,
  Package,
  ShoppingCart,
  Settings,
  Users,
} from "lucide-react";

import { isAdministratorRole, type Role } from "@/lib/auth/policy";

export type AppRole = Role;

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  placement?: "toolbar";
};

export const navigation: NavItem[] = [
  { label: "Dashboard", href: "/", icon: HomeIcon },
  { label: "Inventory", href: "/materials", icon: Package },
  { label: "Estimator", href: "/estimator", icon: Calculator },
  { label: "Quotations", href: "/quotations", icon: FileText },
  { label: "Point of Sale", href: "/pos", icon: ShoppingCart },
  { label: "Analytics", href: "/analytics", icon: BarChart3, adminOnly: true },
  { label: "Users", href: "/admin/users", icon: Users, adminOnly: true },
  { label: "Audit Log", href: "/admin/audit-logs", icon: FileClock, adminOnly: true },
  { label: "Settings", href: "/admin/business-settings", icon: Settings },
  { label: "Help", href: "/manual", icon: CircleHelp, placement: "toolbar" },
];

export function filterNavigationByRole(
  items: NavItem[],
  role: AppRole | undefined,
): NavItem[] {
  return items.filter(
    (item) => !item.adminOnly || (role !== undefined && isAdministratorRole(role)),
  );
}

export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
