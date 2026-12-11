import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AppRole } from "@/lib/navigation";
import type { SaleDetail } from "@/lib/sales/types";
import { SaleDetailDialog } from "./sale-detail-dialog";

vi.mock("@/components/ui/dialog", () => {
  const content = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) => open ? content({ children }) : null,
    DialogContent: content, DialogHeader: content, DialogTitle: content,
    DialogDescription: content, DialogFooter: content,
  };
});

const sale: SaleDetail = {
  id: "sale-1", invoiceNumber: "INV-1", customerName: "Jamie", createdAt: "2026-10-01T00:00:00Z",
  totalAmount: 100, amountPaid: 25, remainingBalance: 75, paymentMethod: "CASH", collectionState: "PARTIALLY_PAID",
  fulfillment: "PICKUP", deliveryFee: 0, quotationId: null, quotation: null, status: "COMPLETED", createdBy: null,
  itemCount: 0, changeDue: 0, paymentDueAt: null, payments: [], items: [], voidedAt: null, voidedBy: null, voidReason: null,
};

function markup(role: AppRole, allowVoid?: boolean, status: SaleDetail["status"] = "COMPLETED") {
  return renderToStaticMarkup(createElement(SaleDetailDialog, {
    open: true, onOpenChange: vi.fn(), sale: { ...sale, status }, isLoading: false, error: null,
    role, allowVoid, onVoided: vi.fn(), onReprint: vi.fn(),
  }));
}

describe("transaction details void action", () => {
  it.each(["OWNER", "ADMIN", "EMPLOYEE"] as const)("hides voiding by default for %s outside Sales History", (role) => {
    expect(markup(role)).not.toContain("Void sale");
    expect(markup(role)).toContain("Reprint receipt");
  });

  it.each(["OWNER", "ADMIN"] as const)("allows %s to void a completed sale in Sales History", (role) => {
    expect(markup(role, true)).toContain("Void sale");
  });

  it("never offers voiding to employees even in Sales History", () => {
    expect(markup("EMPLOYEE", true)).not.toContain("Void sale");
  });

  it("does not offer voiding for an already voided sale", () => {
    expect(markup("OWNER", true, "VOIDED")).not.toContain("Void sale");
  });
});
