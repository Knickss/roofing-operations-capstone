import { describe, expect, it } from "vitest";
import {
  canAccessPath,
  canAdjustStock,
  canChangeOwnEmail,
  canCreateRole,
  canExportSales,
  canExportQuotations,
  canManageTarget,
  canManageCatalog,
  canVoidSales,
  canViewFinancialReports,
  hasRequiredRole,
  isAdministratorRole,
  isStrongPassword,
  normalizeCreateUser,
} from "./policy";

describe("RBAC policy", () => {
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("allows %s quotation export without granting sales export", (role) => {
    expect(canExportQuotations(role)).toBe(true);
    expect(canExportSales(role)).toBe(role !== "EMPLOYEE");
  });
  it("allows admins to access every role level", () => {
    expect(hasRequiredRole("ADMIN")).toBe(true);
    expect(hasRequiredRole("ADMIN", "ADMIN")).toBe(true);
    expect(canAccessPath("ADMIN", "/analytics")).toBe(true);
    expect(canAccessPath("ADMIN", "/admin/users")).toBe(true);
    expect(canAccessPath("ADMIN", "/admin/audit-logs")).toBe(true);
  });

  it("denies employees access to analytics and administration", () => {
    expect(hasRequiredRole("EMPLOYEE", "ADMIN")).toBe(false);
    expect(canAccessPath("EMPLOYEE", "/analytics")).toBe(false);
    expect(canAccessPath("EMPLOYEE", "/admin/users")).toBe(false);
    expect(canAccessPath("EMPLOYEE", "/admin/audit-logs")).toBe(false);
    expect(canAccessPath("EMPLOYEE", "/materials")).toBe(true);
    expect(canAccessPath("EMPLOYEE", "/pos/history")).toBe(true);
    expect(canAccessPath("EMPLOYEE", "/admin/business-settings")).toBe(true);
    expect(canAccessPath("EMPLOYEE", "/admin/business-settings/private")).toBe(false);
  });

  it("only allows administrators to void sales", () => {
    expect(canVoidSales("ADMIN")).toBe(true);
    expect(canVoidSales("EMPLOYEE")).toBe(false);
  });

  it("gives Owners administrator capabilities without ordinary Owner assignment", () => {
    expect(isAdministratorRole("OWNER")).toBe(true);
    expect(hasRequiredRole("OWNER", "ADMIN")).toBe(true);
    expect(hasRequiredRole("OWNER", "OWNER")).toBe(true);
    expect(canAccessPath("OWNER", "/analytics")).toBe(true);
    expect(canAccessPath("OWNER", "/admin/users")).toBe(true);
    expect(canAccessPath("OWNER", "/admin/audit-logs")).toBe(true);
    expect(canVoidSales("OWNER")).toBe(true);
    expect(canManageCatalog("OWNER")).toBe(true);
    expect(canViewFinancialReports("OWNER")).toBe(true);
    expect(canExportSales("OWNER")).toBe(true);
    expect(canCreateRole("OWNER", "ADMIN")).toBe(true);
    expect(canCreateRole("ADMIN", "ADMIN")).toBe(false);
    expect(canCreateRole("OWNER", "OWNER")).toBe(false);
  });

  it("limits administrators to managing Employee accounts", () => {
    expect(canManageTarget("ADMIN", "EMPLOYEE", "admin-1", "employee-1")).toBe(true);
    expect(canManageTarget("ADMIN", "ADMIN", "admin-1", "admin-2")).toBe(false);
    expect(canManageTarget("ADMIN", "OWNER", "admin-1", "owner-1")).toBe(false);
    expect(canManageTarget("OWNER", "ADMIN", "owner-1", "admin-1")).toBe(true);
    expect(canManageTarget("OWNER", "ADMIN", "owner-1", "owner-1")).toBe(false);
  });

  it("limits catalog management, financial reports, and sales export to admins", () => {
    expect(canManageCatalog("ADMIN")).toBe(true);
    expect(canManageCatalog("EMPLOYEE")).toBe(false);
    expect(canViewFinancialReports("ADMIN")).toBe(true);
    expect(canViewFinancialReports("EMPLOYEE")).toBe(false);
    expect(canExportSales("ADMIN")).toBe(true);
    expect(canExportSales("EMPLOYEE")).toBe(false);
    expect(canAdjustStock("ADMIN")).toBe(true);
    expect(canAdjustStock("EMPLOYEE")).toBe(true);
  });

  it("allows enabled users of every role to manage their own email", () => {
    expect(canChangeOwnEmail("ADMIN")).toBe(true);
    expect(canChangeOwnEmail("EMPLOYEE")).toBe(true);
    expect(canChangeOwnEmail("OWNER")).toBe(true);
  });
});

describe("credential and create-user validation", () => {
  it("rejects supplied names that are not text", () => {
    for (const displayName of [null, 123, false, {}, []]) {
      expect(normalizeCreateUser({ email: "user@example.com", password: "Strong-password1", displayName }).displayNameValid).toBe(false);
    }
  });
  it("requires a strong password", () => {
    expect(isStrongPassword("short")).toBe(false);
    expect(isStrongPassword("longpassword1")).toBe(false);
    expect(isStrongPassword("Strong-password1")).toBe(true);
  });

  it("normalizes valid account payloads and defaults to employee", () => {
    expect(
      normalizeCreateUser({
        email: "  Employee@Example.com ",
        displayName: "  Jamie Doe  ",
        password: "Strong-password1",
      }),
    ).toEqual({
      email: "employee@example.com",
      displayName: "Jamie Doe",
      password: "Strong-password1",
      role: "EMPLOYEE",
      valid: true,
      emailValid: true,
      passwordValid: true,
      roleValid: true,
      displayNameValid: true,
    });
    expect(normalizeCreateUser({ email: "invalid" }).valid).toBe(false);
    expect(
      normalizeCreateUser({
        email: "user@example.com",
        password: "weak",
      }).valid,
    ).toBe(false);
  });
});
