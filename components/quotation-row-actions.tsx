"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Archive,
  ArchiveRestore,
  Banknote,
  Eye,
  FileDown,
  MoreHorizontal,
  Share2,
  ShoppingCart,
  WalletCards,
} from "lucide-react";
import {
  canProcessQuotationSale,
  canCollectQuotationBalance,
  isQuotationArchived,
  isRejectedQuotationStatus,
  type Quotation,
  type QuotationListItem,
} from "@/lib/quotation-types";
import {
  posQuotationCheckoutHref,
  posQuotationCollectionHref,
} from "@/lib/pos/cart";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { getApiErrorMessage, readJsonObjectResponse } from "@/lib/fetch-json";
import { canEditQuotation } from "@/lib/quotation-types";
import { revisionHref } from "@/lib/quotations/revision-state";
import { CancelQuotationRevision } from "@/components/cancel-quotation-revision";
const QuotationCustomerActions = dynamic(() => import("@/components/quotation-customer-actions").then((module) => module.QuotationCustomerActions));

const QuotationDetailViewer = dynamic(() => import("@/components/quotation-detail-viewer").then((module) => module.QuotationDetailViewer));

export function QuotationRowActions({
  quotation,
  onUpdated,
  onOpenInvoice,
}: {
  quotation: Quotation | QuotationListItem;
  onUpdated: () => void;
  onOpenInvoice?: (saleId: string) => void;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState<"decision" | "sharing" | null>(null);
  const [pending, setPending] = useState(false);
  const [pdfPending, setPdfPending] = useState(false);
  const pdfRequest = useRef<AbortController | null>(null);
  useEffect(() => () => { pdfRequest.current?.abort(); }, []);
  const archived = isQuotationArchived(quotation);
  const canCheckout = canProcessQuotationSale(quotation);
  const canCollect = canCollectQuotationBalance(quotation);
  const canRecord = canEditQuotation(quotation) && !quotation.supersededById;
  const canShare = canRecord && !quotation.activeRevision && !quotation.effectiveAcceptanceId && !quotation.customerPresentedAt && !isRejectedQuotationStatus(quotation.status);
  const sale = quotation.sale;

  async function downloadPdf() {
    if (pdfRequest.current) return;
    const controller = new AbortController();
    pdfRequest.current = controller;
    setPdfPending(true);
    try {
      const response = await fetch(`/api/quotations/${encodeURIComponent(quotation.id)}`, {
        cache: "no-store", signal: controller.signal,
      });
      const result = await readJsonObjectResponse<Quotation>(response, "Unable to download this quotation.");
      if (controller.signal.aborted) return;
      if (!result.ok) throw new Error(result.error);
      // Loading the renderer and generating a document only happen on explicit download.
      const { downloadQuotationPdf } = await import("@/lib/quotation-pdf");
      if (!controller.signal.aborted) await downloadQuotationPdf(result.data, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) toast.error(error instanceof Error ? error.message : "Unable to download this quotation.");
    } finally {
      if (!controller.signal.aborted) setPdfPending(false);
      if (pdfRequest.current === controller) pdfRequest.current = null;
    }
  }

  async function archiveQuotation() {
    setPending(true);
    try {
      const response = await fetch(`/api/quotations/${quotation.id}/archive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: quotation.updatedAt }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        toast.error(getApiErrorMessage(body, "Unable to archive quotation"));
        return;
      }
      toast.success("Quotation archived");
      setArchiveOpen(false);
      onUpdated();
    } catch {
      toast.error("Unable to archive quotation");
    } finally {
      setPending(false);
    }
  }

  async function restoreQuotation() {
    setPending(true);
    try {
      const response = await fetch(`/api/quotations/${quotation.id}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: quotation.updatedAt }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        toast.error(getApiErrorMessage(body, "Unable to restore quotation"));
        return;
      }
      toast.success("Quotation restored");
      setRestoreOpen(false);
      onUpdated();
    } catch {
      toast.error("Unable to restore quotation");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex items-center justify-end gap-2">
      {canRecord && quotation.activeRevision ? <>
        <Button asChild size="sm" variant="brand"><Link href={revisionHref(quotation.activeRevision)}>{quotation.activeRevision.kind === "draft" ? "Resume revision" : "Review revision"}</Link></Button>
        <CancelQuotationRevision quotationId={quotation.id} revisionId={quotation.activeRevision.id} expectedUpdatedAt={quotation.updatedAt} revisionUpdatedAt={quotation.activeRevision.updatedAt} onCanceled={onUpdated} />
      </> : canRecord ? <Button size="sm" variant="brand" onClick={() => setCustomerOpen("decision")}>Customer actions</Button> : null}
      {canCheckout ? (
        <Button
          asChild
          size="sm"
          variant="brand"
        >
          <Link href={posQuotationCheckoutHref(quotation.id)} prefetch={false}>
            <ShoppingCart />
            Proceed to POS
          </Link>
        </Button>
      ) : null}

      {canCollect && sale ? (
        <Button
          asChild
          size="sm"
          variant="brand"
        >
          <Link href={posQuotationCollectionHref(sale.id)} prefetch={false}>
            <Banknote />
            Collect
          </Link>
        </Button>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon-sm"
            className="border-line text-ink-body"
            aria-label={`More actions for ${quotation.clientName}`}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48 w-56">
          <DropdownMenuItem onSelect={() => setPreviewOpen(true)}>
            <Eye />
            Preview
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={pdfPending}
            onSelect={() => { void downloadPdf(); }}
          >
            <FileDown />
            {pdfPending ? "Preparing PDF…" : "Download PDF"}
          </DropdownMenuItem>
          {canShare ? <DropdownMenuItem onSelect={() => setCustomerOpen("sharing")}>
            <Share2 />
            Mark as shared with customer
          </DropdownMenuItem> : null}
          {sale && onOpenInvoice ? (
            <DropdownMenuItem onSelect={() => onOpenInvoice(sale.id)}>
              <WalletCards />
              Open invoice
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          {archived ? (
            <DropdownMenuItem onSelect={() => setRestoreOpen(true)}>
              <ArchiveRestore />
              Restore
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setArchiveOpen(true)}>
              <Archive />
              Archive
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {previewOpen ? (
        <Suspense fallback={null}>
          <QuotationDetailViewer
            quotationId={quotation.id}
            onClose={() => setPreviewOpen(false)}
          />
        </Suspense>
      ) : null}

      {customerOpen ? <Suspense fallback={null}><QuotationCustomerActions key={`${quotation.id}:${customerOpen}`} quotationId={quotation.id} mode={customerOpen} onClose={() => setCustomerOpen(null)} onUpdated={onUpdated} /></Suspense> : null}
      <CatalogConfirmDialog
        open={archiveOpen}
        pending={pending}
        title="Archive this quotation?"
        description="It leaves the active queue and can be restored later. Status and calculations are not changed."
        confirmLabel="Archive quotation"
        pendingLabel="Archiving…"
        onOpenChange={setArchiveOpen}
        onConfirm={() => {
          void archiveQuotation();
        }}
      />
      <CatalogConfirmDialog
        open={restoreOpen}
        pending={pending}
        title="Restore this quotation?"
        description="The quotation returns to Active, Sold, or Rejected according to its current status."
        confirmLabel="Restore quotation"
        pendingLabel="Restoring…"
        onOpenChange={setRestoreOpen}
        onConfirm={() => {
          void restoreQuotation();
        }}
      />
    </div>
  );
}
