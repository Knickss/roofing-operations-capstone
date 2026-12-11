"use client";
import { useScreenRefresh } from "@/components/screen-refresh";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useUserPreferences } from "@/components/user-preferences-provider";
import { FileText, History, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { CheckoutBasket } from "@/components/pos/checkout-basket";
import { ApprovedQuotationsQueue } from "@/components/pos/approved-quotations-queue";
import { InstallmentForm } from "@/components/pos/installment-form";
import { OutstandingSalesQueue } from "@/components/pos/outstanding-sales-queue";
import { SaleDetailViewer } from "@/components/pos/sale-detail-viewer";
import { PaymentReceiptDialog } from "@/components/pos/payment-receipt-dialog";
import { usePosCheckout } from "@/components/pos/use-pos-checkout";
import { readJsonArrayResponse, readJsonObjectResponse } from "@/lib/fetch-json";
import { POS_QUOTATION_SALES_PATH, getQuotationCheckoutBlocker, outstandingSaleMatchesQuery, posQuotationSalesHref, resolvePosQuotationSalesTab, type CompletedSale, type PaymentReceipt } from "@/lib/pos/cart";
import { canProcessQuotationSale, type QuotationListItem } from "@/lib/quotation-types";
import { formatQuotationNumber } from "@/lib/quotations/document";
import type { OutstandingSale } from "@/lib/sales/types";
const QuotationDetailViewer = dynamic(() => import("@/components/quotation-detail-viewer").then((module) => module.QuotationDetailViewer));
export default function POSApprovedQuotationsPage() {
  return <Suspense fallback={<LoadingIndicator label="Loading quotation sales..." />}><QuotationSalesWorkspace /></Suspense>;
}

function QuotationSalesHeader() {
  return (
    <section className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">
          Quotes sales &amp; balances
        </h1>
        <p className="mt-2 text-muted-foreground">
          Checkout approved quotes and collect outstanding balances from direct and quotation sales.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          asChild
          variant="outline"
          className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
        >
          <Link href="/quotations">
            <FileText className="size-4" />
            Quotes
          </Link>
        </Button>
        <Button
          asChild
          variant="outline"
          className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
        >
          <Link href="/pos">
            <ShoppingCart className="size-4" />
            Sales
          </Link>
        </Button>
        <Button
          asChild
          variant="outline"
          className="h-10 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
        >
          <Link href="/pos/history">
            <History className="size-4" />
            Sales History
          </Link>
        </Button>
      </div>
    </section>
  );
}

function QuotationSalesWorkspace() {
  const router = useRouter();
  const preferences = useUserPreferences();
  const searchParams = useSearchParams();
  const quotationId = searchParams.get("quotationId")?.trim() || null;
  const saleId = searchParams.get("saleId")?.trim() || null;
  const activeTab = resolvePosQuotationSalesTab({ tab: searchParams.get("tab"), quotationId, saleId, defaultTab: preferences.posQuotationsDefaultTab });
  const [quotes, setQuotes] = useState<QuotationListItem[]>([]);
  const [outstanding, setOutstanding] = useState<OutstandingSale[]>([]);
  const [search, setSearch] = useState("");
  const [outstandingSearch, setOutstandingSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingOutstanding, setLoadingOutstanding] = useState(true);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [detailSaleId, setDetailSaleId] = useState<string | null>(null);
  const [previewQuotationId, setPreviewQuotationId] = useState<string | null>(null);
  const quotesRequest = useRef<AbortController | null>(null);
  const fetchQuotes = useCallback(async () => {
    quotesRequest.current?.abort();
    const controller = new AbortController();
    quotesRequest.current = controller;
    setLoading(true);
    try {
      const response = await fetch("/api/quotations?summary=1&ready=1", { cache: "no-store", signal: controller.signal });
      const result = await readJsonArrayResponse<QuotationListItem>(response, "Failed to load quotations");
      if (controller.signal.aborted) return;
      if (result.ok) setQuotes(result.data); else {
        setQuotes([]);
        toast.error(result.error);
      }
    } catch { if (!controller.signal.aborted) toast.error("Failed to load quotations"); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, []);
  const fetchOutstanding = useCallback(async () => {
    setLoadingOutstanding(true);
    try {
      const response = await fetch("/api/sales/outstanding", { cache: "no-store" });
      const result = await readJsonObjectResponse<{ items: OutstandingSale[] }>(response, "Failed to load outstanding invoices");
      if (result.ok) setOutstanding(result.data.items); else toast.error(result.error);
    } catch { toast.error("Failed to load outstanding invoices"); }
    finally { setLoadingOutstanding(false); }
  }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) return fetchQuotes(); });
    return () => { active = false; quotesRequest.current?.abort(); };
  }, [fetchQuotes]);
  useEffect(() => { void Promise.resolve().then(fetchOutstanding); }, [fetchOutstanding]);
  useScreenRefresh(() => Promise.all([fetchQuotes(), fetchOutstanding()]));
  const approved = quotes.filter(canProcessQuotationSale);
  const readyQuotes = approved.filter((quote) => !search.trim() || quote.clientName.toLowerCase().includes(search.trim().toLowerCase()) || formatQuotationNumber(quote).toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="space-y-8 text-ink-strong">
    <QuotationSalesHeader />
    <Tabs value={activeTab} onValueChange={(value) => {
      if (processingPayment) return;
      // Switching preloaded tabs only updates client state and the URL.
      window.history.replaceState(null, "", posQuotationSalesHref({ tab: value === "outstanding" ? "outstanding" : "approved" }));
    }} className="gap-4">
      <TabsList className="h-10 w-full max-w-md bg-surface-muted" aria-label="Quote sales and balances">
        <TabsTrigger value="approved" disabled={processingPayment}>Accepted quotations <span className="tabular-nums text-ink-muted">{loading ? "—" : approved.length}</span></TabsTrigger>
        <TabsTrigger value="outstanding" disabled={processingPayment}>Outstanding balances <span className="tabular-nums text-ink-muted">{outstanding.length}</span></TabsTrigger>
      </TabsList>
      <TabsContent value="approved">
        <div className="grid items-start gap-4 [--checkout-basket-offset:16rem] lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
          <ApprovedQuotationsQueue quotations={readyQuotes} selectedQuotationId={quotationId} searchTerm={search} onSearchChange={setSearch} onPreview={setPreviewQuotationId} isLoading={loading} disabled={processingPayment} pageSize={preferences.tablePageSize} />
          <QuotationCheckoutBasket key={quotationId ?? "idle"} quotationId={quotationId} onProcessingChange={setProcessingPayment} onSaleComplete={(result) => {
            setReceipt(result.paymentReceipt);
            router.replace(posQuotationSalesHref({ tab: "approved" }), { scroll: false });
            void fetchQuotes();
            void fetchOutstanding();
          }} />
        </div>
      </TabsContent>
      <TabsContent value="outstanding">
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <OutstandingSalesQueue sales={outstanding.filter((sale) => outstandingSaleMatchesQuery(sale, outstandingSearch))} selectedSaleId={saleId} searchTerm={outstandingSearch} onSearchChange={setOutstandingSearch} onOpenInvoice={setDetailSaleId} isLoading={loadingOutstanding} disabled={processingPayment} pageSize={preferences.tablePageSize} />
          <InstallmentForm key={saleId ?? "idle"} saleId={saleId} onProcessingChange={setProcessingPayment} clearHref={posQuotationSalesHref({ tab: "outstanding" })} onPaymentComplete={(result) => {
            setReceipt(result.receipt);
            void fetchOutstanding();
            if (result.sale.remainingBalance <= 0) router.replace(posQuotationSalesHref({ tab: "outstanding" }), { scroll: false });
          }} />
        </div>
      </TabsContent>
    </Tabs>
    <PaymentReceiptDialog open={receipt !== null} onOpenChange={(open) => { if (!open) setReceipt(null); }} receipt={receipt} />
    {previewQuotationId ? (
      // Keep the workspace visible while the preview chunk loads on its first opening.
      <Suspense fallback={null}>
        <QuotationDetailViewer quotationId={previewQuotationId} onClose={() => setPreviewQuotationId(null)} />
      </Suspense>
    ) : null}
    <SaleDetailViewer
      saleId={detailSaleId}
      onOpenChange={(open) => { if (!open) setDetailSaleId(null); }}
      onVoided={() => {
        void fetchQuotes();
        void fetchOutstanding();
        if (saleId === detailSaleId) router.replace(posQuotationSalesHref({ tab: "outstanding" }), { scroll: false });
      }}
    />
  </div>;
}

function QuotationCheckoutBasket({
  quotationId,
  onSaleComplete,
  onProcessingChange,
}: {
  quotationId: string | null;
  onProcessingChange: (processing: boolean) => void;
  onSaleComplete: (result: {
    sale: CompletedSale;
    paymentReceipt: PaymentReceipt | null;
    itemNames: Record<string, string>;
    wasQuotation: boolean;
  }) => void;
}) {
  const checkout = usePosCheckout({
    quotationId,
    loadCatalog: false,
    onSaleComplete,
    onProcessingChange,
  });
  const blocker =
    checkout.quotationLoadError ??
    (checkout.loadedQuotation
      ? getQuotationCheckoutBlocker(checkout.loadedQuotation)
      : null);
  const emptyDescription = quotationId
    ? checkout.isLoadingQuotation
      ? "Quoted products will appear here after the accepted quotation loads."
      : (blocker ??
        "Quoted line items will appear here when an accepted quotation is ready.")
    : "Select an accepted quotation to fill the basket.";

  return (
    <CheckoutBasket
      checkout={checkout}
      emptyDescription={emptyDescription}
      clearHref={POS_QUOTATION_SALES_PATH}
    />
  );
}
