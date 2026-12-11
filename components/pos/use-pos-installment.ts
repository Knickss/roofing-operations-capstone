"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useScreenRefresh } from "@/components/screen-refresh";
import { toast } from "sonner";
import { useBusinessRules } from "@/components/business-rules-provider";
import { usePendingPosRequest } from "@/components/pos/use-pending-pos-request";
import { isDefinitivePosRejection } from "@/lib/pos/pending-request";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { formatCurrency } from "@/lib/formatters";
import {
  buildInstallmentPaymentPayload,
  canCollectInstallment,
  createPosCheckoutIdempotencyKey,
  previewInstallmentPayment,
  resolveCheckoutAmountPaid,
  toPaymentReceiptFromRecordedPayment,
  type PaymentReceipt,
} from "@/lib/pos/cart";
import type { RecordedSalePaymentResponse, SaleDetail } from "@/lib/sales/types";

export function usePosInstallment({
  saleId,
  onPaymentComplete,
  onProcessingChange,
}: {
  saleId: string | null;
  onProcessingChange?: (processing: boolean) => void;
  onPaymentComplete?: (result: {
    receipt: PaymentReceipt;
    sale: SaleDetail;
  }) => void;
}) {
  const rules = useBusinessRules();
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPaymentMethod, setPaymentMethod] = useState("CASH");
  const acceptedPaymentMethods = rules?.acceptedPaymentMethods ?? [];
  const paymentMethod = acceptedPaymentMethods.find((method) => method === selectedPaymentMethod) ?? acceptedPaymentMethods[0] ?? "";
  const [amountPaid, setAmountPaid] = useState<number | "">("");
  const [paymentOption, setPaymentOption] = useState<"FULL" | "PARTIAL">("PARTIAL");
  const [isProcessing, setIsProcessing] = useState(false);
  const paymentInFlightRef = useRef(false);
  const saleLoadRevisionRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (paymentInFlightRef.current) onProcessingChange?.(false);
    };
  }, [onProcessingChange]);
  const pendingRequest = usePendingPosRequest(`payment:${saleId ?? "idle"}`);
  const controlsLocked = isProcessing || Boolean(pendingRequest.pending || pendingRequest.storageError);

  const isLoadingSale = Boolean(
    saleId && !loadError && sale?.id !== saleId,
  );

  const loadSale = useCallback(async (id: string) => {
    const response = await fetch(`/api/sales/${encodeURIComponent(id)}`, { cache: "no-store" });
    const result = await readJsonObjectResponse<SaleDetail>(
      response,
      "Failed to load invoice",
    );
    if (!result.ok) {
      throw new Error(result.error);
    }
    return result.data;
  }, []);

  useEffect(() => {
    if (!saleId) return;

    let cancelled = false;
    const loadRevision = ++saleLoadRevisionRef.current;

    async function loadSelectedSale() {
      try {
        const latest = await loadSale(saleId!);
        if (cancelled || loadRevision !== saleLoadRevisionRef.current) return;
        setLoadError(null);
        setSale(latest);
        setAmountPaid("");
        setPaymentOption("PARTIAL");
        setPaymentMethod("CASH");
      } catch (error) {
        if (cancelled || loadRevision !== saleLoadRevisionRef.current) return;
        const message =
          error instanceof Error ? error.message : "Failed to load invoice";
        setSale(null);
        setLoadError(message);
        toast.error(message);
      }
    }

    void loadSelectedSale();
    return () => {
      cancelled = true;
    };
  }, [loadSale, saleId]);

  useScreenRefresh(async () => {
    if (!saleId) return;
    if (controlsLocked) throw new Error("Payment is still processing.");
    const revision = ++saleLoadRevisionRef.current;
    try {
      const latest = await loadSale(saleId);
      if (!mountedRef.current || revision !== saleLoadRevisionRef.current) return;
      setSale(latest);
      setLoadError(null);
    } catch (error) {
      if (mountedRef.current && revision === saleLoadRevisionRef.current && sale?.id !== saleId) {
        setLoadError(error instanceof Error ? error.message : "Failed to load invoice");
      }
      throw error;
    }
  });

  const collectionAmount = resolveCheckoutAmountPaid({
    invoiceTotal: sale?.remainingBalance ?? 0,
    paymentMethod,
    paymentOption,
    amountPaid,
  });
  const paymentPreview = useMemo(() => {
    if (!sale || !canCollectInstallment(sale)) return null;
    return previewInstallmentPayment({
      remainingBalance: sale.remainingBalance,
      paymentMethod,
      amount: collectionAmount,
      paymentOption,
    });
  }, [collectionAmount, paymentMethod, paymentOption, sale]);

  const handleCollectPayment = async () => {
    if (!saleId || paymentInFlightRef.current || isProcessing) return;
    let saved;
    try { saved = pendingRequest.read(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Payment recovery is unavailable."); return; }
    if (!saved && (!rules || !paymentMethod)) { toast.error("Payment settings are unavailable. Refresh the page before collecting a payment."); return; }

    paymentInFlightRef.current = true;
    setIsProcessing(true);
    onProcessingChange?.(true);
    try {
      const amount = Number(collectionAmount);
      if (!saved) {
        const latest = await loadSale(saleId);
        saleLoadRevisionRef.current += 1;
        setSale(latest);
        setLoadError(null);

        // Fresh collections must validate the latest balance before POST.
        if (!canCollectInstallment(latest)) {
          toast.error(
            latest.status === "VOIDED"
              ? "This sale has been voided and cannot accept payments."
              : "This invoice is already paid in full.",
          );
          return;
        }

        const preview = previewInstallmentPayment({
          remainingBalance: latest.remainingBalance,
          paymentMethod,
          amount: collectionAmount === "" ? "" : amount,
          paymentOption,
        });
        if (preview.missingAmount || preview.invalidAmount) {
          toast.error("Enter the amount being collected for this installment.");
          return;
        }
        if (preview.exceedsBalance) {
          toast.error(
            "GCash and bank transfer cannot exceed the remaining balance.",
          );
          return;
        }
        if (preview.belowMinimum) {
          toast.error(`Full payment must cover the remaining balance (${formatCurrency(latest.remainingBalance)}).`);
          return;
        }

      }
      const request = saved ?? {
        idempotencyKey: createPosCheckoutIdempotencyKey(), body: "",
        summary: { customerName: sale?.customerName ?? "Customer", paymentMethod, amount },
      };
      if (!saved) {
        request.body = JSON.stringify(buildInstallmentPaymentPayload({ paymentMethod, amount, idempotencyKey: request.idempotencyKey }));
        pendingRequest.save(request);
      }
      const response = await fetch(
        `/api/sales/${encodeURIComponent(saleId)}/payments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: request.body,
        },
      );
      const result = await readJsonObjectResponse<RecordedSalePaymentResponse>(
        response,
        "Failed to record the payment.",
      );
      if (!result.ok) {
        if (isDefinitivePosRejection(result.status)) {
          pendingRequest.clear(request.idempotencyKey);
          try {
            const latest = await loadSale(saleId);
            saleLoadRevisionRef.current += 1;
            setSale(latest);
            setLoadError(null);
          } catch { /* Keep the last loaded invoice and the server's rejection. */ }
        }
        toast.error(result.error);
        return;
      }

      const receipt = toPaymentReceiptFromRecordedPayment(
        result.data.payment,
        result.data.sale,
      );
      // A pending recovery may complete before the initial invoice GET.
      saleLoadRevisionRef.current += 1;
      setSale(result.data.sale);
      setLoadError(null);
      pendingRequest.clear(request.idempotencyKey);
      setAmountPaid("");
      toast.success(
        result.data.sale.remainingBalance > 0
          ? `Payment recorded. Remaining balance ${formatCurrency(result.data.sale.remainingBalance)}.`
          : "Payment recorded. Invoice is paid in full.",
      );
      if (mountedRef.current) onPaymentComplete?.({ receipt, sale: result.data.sale });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to record the payment.",
      );
    } finally {
      paymentInFlightRef.current = false;
      setIsProcessing(false);
      if (mountedRef.current) onProcessingChange?.(false);
    }
  };

  return {
    controlsLocked,
    pendingPayment: pendingRequest.pending,
    recoveryStorageError: pendingRequest.storageError,
    acceptedPaymentMethods,
    paymentSettingsAvailable: Boolean(rules),
    saleId,
    sale,
    loadError,
    isLoadingSale,
    paymentMethod,
    setPaymentMethod,
    amountPaid,
    setAmountPaid,
    paymentOption,
    setPaymentOption,
    isProcessing,
    paymentPreview,
    handleCollectPayment,
  };
}

export type PosInstallmentSession = ReturnType<typeof usePosInstallment>;
