"use client";

import { useEffect, useState } from "react";
import { useCurrentUser } from "@/components/app-shell";
import { SaleDetailDialog } from "@/components/pos/sale-detail-dialog";
import { SaleReceiptDialog } from "@/components/pos/sale-receipt-dialog";
import { readJsonObjectResponse } from "@/lib/fetch-json";
import { saleDetailToCompletedSale, type CompletedSale } from "@/lib/pos/cart";
import type { SaleDetail } from "@/lib/sales/types";

export function SaleDetailViewer({
  saleId,
  onOpenChange,
  onVoided,
}: {
  saleId: string | null;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}) {
  const currentUser = useCurrentUser();
  const [loaded, setLoaded] = useState<{
    saleId: string;
    sale: SaleDetail | null;
    error: string | null;
  } | null>(null);
  const [receiptSale, setReceiptSale] = useState<CompletedSale | null>(null);

  useEffect(() => {
    if (!saleId) return;

    let cancelled = false;
    const id = saleId;

    async function loadSale() {
      try {
        const response = await fetch(`/api/sales/${encodeURIComponent(id)}`);
        const result = await readJsonObjectResponse<SaleDetail>(
          response,
          "Failed to load transaction details.",
        );
        if (cancelled) return;
        if (!result.ok) {
          setLoaded({ saleId: id, sale: null, error: result.error });
          return;
        }
        setLoaded({ saleId: id, sale: result.data, error: null });
      } catch {
        if (cancelled) return;
        setLoaded({
          saleId: id,
          sale: null,
          error: "Failed to load transaction details.",
        });
      }
    }

    void loadSale();
    return () => {
      cancelled = true;
    };
  }, [saleId]);

  const sale = loaded?.saleId === saleId ? loaded.sale : null;
  const error = loaded?.saleId === saleId ? loaded.error : null;
  const isLoading = saleId !== null && loaded?.saleId !== saleId;

  return (
    <>
      <SaleDetailDialog
        open={saleId !== null}
        onOpenChange={onOpenChange}
        sale={sale}
        isLoading={isLoading}
        error={error}
        role={currentUser.role}
        onVoided={(updated) => {
          setLoaded({ saleId: updated.id, sale: updated, error: null });
          onVoided?.();
        }}
        onReprint={(updated) => setReceiptSale(saleDetailToCompletedSale(updated))}
      />
      <SaleReceiptDialog
        open={receiptSale !== null}
        onOpenChange={(open) => {
          if (!open) setReceiptSale(null);
        }}
        sale={receiptSale}
        itemNames={{}}
        title="Sales receipt"
      />
    </>
  );
}
