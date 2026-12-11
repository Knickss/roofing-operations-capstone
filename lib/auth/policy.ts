import type { UserRole } from "@/lib/generated/prisma/client";

export type Role = UserRole;

export const ROLE_OPTIONS: readonly Role[] = ["OWNER", "ADMIN", "EMPLOYEE"];

const OWNER: Role = "OWNER";
const ADMIN: Role = "ADMIN";
const EMPLOYEE: Role = "EMPLOYEE";

export function isAdministratorRole(role: Role) {
  return role === OWNER || role === ADMIN;
}

export function hasRequiredRole(role: Role, requiredRole?: Role) {
  if (!requiredRole) return true;
  if (requiredRole === ADMIN) return isAdministratorRole(role);
  return role === requiredRole;
}

export function canAccessPath(role: Role, pathname: string) {
  if (pathname === "/admin/business-settings") return true;
  const adminOnly =
    pathname === "/analytics" ||
    pathname.startsWith("/analytics/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/");
  return !adminOnly || isAdministratorRole(role);
}

export function canChangeOwnEmail(_role: Role) {
  void _role;
  return true;
}

export function canVoidSales(role: Role) {
  return isAdministratorRole(role);
}

export function canManageCatalog(role: Role) {
  return isAdministratorRole(role);
}

export function canAdjustStock(_role: Role) {
  void _role;
  return true;
}

export function canViewFinancialReports(role: Role) {
  return isAdministratorRole(role);
}

export function canExportSales(role: Role) {
  return isAdministratorRole(role);
}

export function canExportQuotations(_role: Role) {
  void _role;
  return true;
}

export function canCreateRole(actorRole: Role, targetRole: Role) {
  if (targetRole === OWNER) return false;
  if (actorRole === OWNER) return true;
  return actorRole === ADMIN && targetRole === EMPLOYEE;
}

export function canManageTarget(
  actorRole: Role,
  targetRole: Role,
  actorId: string,
  targetId: string,
) {
  if (actorId === targetId || targetRole === OWNER) return false;
  if (actorRole === OWNER) return true;
  return actorRole === ADMIN && targetRole === EMPLOYEE;
}

export function isStrongPassword(password: string) {
  return (
    password.length >= 8 &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

export function normalizeCreateUser(input: {
  email?: unknown;
  displayName?: unknown;
  password?: unknown;
  role?: unknown;
}) {
  const email =
    typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const displayName =
    typeof input.displayName === "string" ? input.displayName.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const requestedRole = input.role === undefined ? EMPLOYEE : input.role;
  const role = ROLE_OPTIONS.find((candidate) => candidate === requestedRole);
  const emailValid =
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const passwordValid = isStrongPassword(password);
  const displayNameValid =
    (input.displayName === undefined || typeof input.displayName === "string") &&
    displayName.length <= 100;

  return {
    email,
    displayName,
    password,
    role,
    valid:
      emailValid &&
      passwordValid &&
      role !== undefined &&
      displayNameValid,
    emailValid,
    passwordValid,
    roleValid: role !== undefined,
    displayNameValid,
  };
}
