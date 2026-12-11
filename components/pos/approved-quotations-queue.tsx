"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, Search, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency, formatDateShort } from "@/lib/formatters";
import { QueuePagination } from "@/components/pos/queue-pagination";
import { posQuotationCheckoutHref } from "@/lib/pos/cart";
import type { QuotationListItem } from "@/lib/quotation-types";
import { formatQuotationNumber } from "@/lib/quotations/document";
import { cn } from "@/lib/utils";

export function ApprovedQuotationsQueue({
  quotations,
  selectedQuotationId,
  searchTerm,
  onSearchChange,
  onPreview,
  isLoading,
  disabled = false,
  pageSize,
}: {
  quotations: QuotationListItem[];
  selectedQuotationId: string | null;
  searchTerm: string;
  onSearchChange: (value: string) => void;
  onPreview: (quotationId: string) => void;
  isLoading: boolean;
  disabled?: boolean;
  pageSize: number;
}) {
  const [pagination, setPagination] = useState({ page: 1, searchTerm, pageSize });
  const totalPages = Math.max(1, Math.ceil(quotations.length / pageSize));
  // Search, preference changes, and a shrinking queue must never leave an empty page.
  const currentPage = pagination.searchTerm === searchTerm && pagination.pageSize === pageSize
    ? Math.min(pagination.page, totalPages) : 1;
  const startIndex = (currentPage - 1) * pageSize;
  const visibleQuotations = quotations.slice(startIndex, startIndex + pageSize);
  const changePage = (page: number) => setPagination({ page, searchTerm, pageSize });
  return (
    <Card className="min-w-0 gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
      <div className="flex flex-col gap-3 border-b border-line-subtle px-3 py-3 sm:flex-row sm:items-center sm:px-4">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
          <Input
            aria-label="Search accepted quotations"
            placeholder="Search by client or quotation number..."
            className="h-9 border-control bg-surface pl-9"
            value={searchTerm}
            onChange={(event) => {
              const nextSearch = event.target.value;
              setPagination({ page: 1, searchTerm: nextSearch, pageSize });
              onSearchChange(nextSearch);
            }}
          />
        </div>
        <p className="text-xs whitespace-nowrap text-ink-muted sm:ml-auto">
          {isLoading ? "—" : quotations.length} ready
        </p>
      </div>

      <Table>
        <TableHeader>
          <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
            <TableHead className="h-9 px-4 font-semibold text-ink-label">
              Client
            </TableHead>
            <TableHead className="h-9 font-semibold text-ink-label">
              Date
            </TableHead>
            <TableHead className="h-9 font-semibold text-ink-label">
              Items
            </TableHead>
            <TableHead className="h-9 text-right font-semibold text-ink-label">
              Quoted total
            </TableHead>
            <TableHead className="h-9 w-[1%] px-4 text-right font-semibold text-ink-label">
              <span className="sr-only">Checkout</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableRow className="hover:bg-transparent">
              <TableCell
                colSpan={5}
                className="h-32 px-4 text-center text-sm text-ink-muted"
              >
                <LoadingIndicator label="Loading accepted quotations..." className="mx-auto" />
              </TableCell>
            </TableRow>
          ) : quotations.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="h-48 px-4">
                <div className="flex flex-col items-center justify-center text-center">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-surface-muted text-ink-muted">
                    <FileText className="size-4" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-ink">
                    No accepted quotations ready
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-ink-muted">
                    {searchTerm.trim()
                      ? "Try a different client name or quotation number."
                      : "Record customer acceptance in Quotations first, then return here to collect payment."}
                  </p>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            visibleQuotations.map((quotation) => {
              const selected = quotation.id === selectedQuotationId;
              return (
                <TableRow
                  key={quotation.id}
                  aria-current={selected ? "true" : undefined}
                  className={cn(
                    "border-line-subtle hover:bg-surface-subtle/60",
                    selected && "bg-brand-soft/70 hover:bg-brand-soft/70",
                  )}
                >
                  <TableCell className="px-4 py-2.5">
                    <p className="text-sm font-semibold text-ink">
                      {quotation.clientName}
                    </p>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onPreview(quotation.id)}
                      aria-label={`Preview quotation ${formatQuotationNumber(quotation)}`}
                      className="mt-0.5 block text-left text-xs text-ink-muted hover:text-ink-strong hover:underline disabled:opacity-50"
                    >
                      {formatQuotationNumber(quotation)}
                    </button>
                  </TableCell>
                  <TableCell className="py-2.5 text-sm text-ink-body">
                    {formatDateShort(quotation.createdAt)}
                  </TableCell>
                  <TableCell className="py-2.5 text-sm tabular-nums text-ink-body">
                    {quotation.itemCount}
                  </TableCell>
                  <TableCell className="py-2.5 text-right text-sm font-semibold tabular-nums text-ink-strong">
                    {formatCurrency(quotation.totalAmount)}
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right">
                    {selected ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 border-brand-line bg-surface px-2.5 text-brand-emphasis"
                        disabled
                      >
                        <ShoppingCart />
                        In basket
                      </Button>
                    ) : (
                      <Button
                        asChild={!disabled}
                        disabled={disabled}
                        size="sm"
                        variant="brand" className="h-8 px-2.5"
                      >
                        {disabled ? <><ShoppingCart />Checkout</> : <Link href={posQuotationCheckoutHref(quotation.id)} prefetch={false}>
                          <ShoppingCart />
                          Checkout
                        </Link>}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
      {!isLoading && quotations.length > 0 ? (
        <QueuePagination currentPage={currentPage} pageSize={pageSize} totalCount={quotations.length}
          disabled={disabled} label="Approved quotation pages" onPageChange={changePage} />
      ) : null}
    </Card>
  );
}
