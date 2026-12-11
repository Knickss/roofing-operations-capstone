"use client";
import { useState } from "react";
import Link from "next/link";
import { Banknote, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCurrency, formatDateShort } from "@/lib/formatters";
import { posQuotationCollectionHref } from "@/lib/pos/cart";
import { formatCollectionState } from "@/lib/sales/payment";
import { statusTextClasses } from "@/lib/ui-tones";
import type { OutstandingSale } from "@/lib/sales/types";
import { cn } from "@/lib/utils";
import { QueuePagination } from "@/components/pos/queue-pagination";
export function OutstandingSalesQueue({
  sales,
  selectedSaleId,
  searchTerm,
  onSearchChange,
  onOpenInvoice,
  isLoading,
  disabled = false,
  pageSize,
}: {
  sales: OutstandingSale[];
  selectedSaleId: string | null;
  searchTerm: string;
  onSearchChange: (value: string) => void;
  onOpenInvoice: (saleId: string) => void;
  isLoading: boolean;
  disabled?: boolean;
  pageSize: number;
}) {
  const [pagination, setPagination] = useState({ page: 1, searchTerm, pageSize });
  const totalPages = Math.max(1, Math.ceil(sales.length / pageSize));
  const currentPage = pagination.searchTerm === searchTerm && pagination.pageSize === pageSize
    ? Math.min(pagination.page, totalPages) : 1;
  const startIndex = (currentPage - 1) * pageSize;
  const visibleSales = sales.slice(startIndex, startIndex + pageSize);
  const changePage = (page: number) => setPagination({ page, searchTerm, pageSize });
  return (
    <Card className="min-w-0 gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
      <div className="flex flex-col gap-3 border-b border-line-subtle px-3 py-3 sm:flex-row sm:items-center sm:px-4">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
          <Input
            aria-label="Search outstanding invoices"
            placeholder="Search by customer or invoice..."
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
          {isLoading ? "—" : sales.length} open
        </p>
      </div>

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
              <TableHead className="h-9 px-4 font-semibold text-ink-label">
                Customer
              </TableHead>
              <TableHead className="h-9 font-semibold text-ink-label">
                Invoice
              </TableHead>
              <TableHead className="h-9 text-right font-semibold text-ink-label">
                Total
              </TableHead>
              <TableHead className="h-9 text-right font-semibold text-ink-label">
                Paid
              </TableHead>
              <TableHead className="h-9 text-right font-semibold text-ink-label">
                Balance
              </TableHead>
              <TableHead className="h-9 font-semibold text-ink-label">
                Due
              </TableHead>
              <TableHead className="h-9 font-semibold text-ink-label">
                Status
              </TableHead>
              <TableHead className="h-9 w-[1%] px-4 text-right font-semibold text-ink-label">
                <span className="sr-only">Collect</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={8}
                  className="h-32 px-4 text-center text-sm text-ink-muted"
                >
                  <LoadingIndicator label="Loading outstanding invoices..." className="mx-auto" />
                </TableCell>
              </TableRow>
            ) : sales.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={8} className="h-48 px-4">
                  <div className="flex flex-col items-center justify-center text-center">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-surface-muted text-ink-muted">
                      <Banknote className="size-4" />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-ink">
                      No outstanding invoices
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-ink-muted">
                      {searchTerm.trim()
                        ? "Try a different customer or invoice number."
                        : "Direct and quotation invoices appear here while a balance remains."}
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              visibleSales.map((sale) => {
                const selected = sale.id === selectedSaleId;
                return (
                  <TableRow
                    key={sale.id}
                    aria-current={selected ? "true" : undefined}
                    className={cn(
                      "border-line-subtle hover:bg-surface-subtle/60",
                      selected && "bg-brand-soft/70 hover:bg-brand-soft/70",
                    )}
                  >
                    <TableCell className="px-4 py-2.5">
                      <p className="text-sm font-semibold text-ink">
                        {sale.customerName}
                      </p>
                    </TableCell>
                    <TableCell className="py-2.5 font-mono text-xs text-ink-body">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onOpenInvoice(sale.id)}
                        aria-label={`View transaction details for ${sale.invoiceNumber}`}
                        className="text-left hover:text-ink-strong hover:underline disabled:opacity-50"
                      >
                        {sale.invoiceNumber}
                      </button>
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-sm tabular-nums text-ink-body">
                      {formatCurrency(sale.totalAmount)}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-sm tabular-nums text-ink-body">
                      {formatCurrency(sale.amountPaid)}
                    </TableCell>
                    <TableCell className="py-2.5 text-right text-sm font-semibold tabular-nums text-ink-strong">
                      {formatCurrency(sale.remainingBalance)}
                    </TableCell>
                    <TableCell className="py-2.5 text-sm text-ink-body">
                      {sale.paymentDueAt
                        ? formatDateShort(sale.paymentDueAt)
                        : "—"}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "py-2.5 text-sm font-medium",
                        statusTextClasses(sale.collectionState),
                      )}
                    >
                      {formatCollectionState(sale.collectionState)}
                    </TableCell>
                    <TableCell className="px-4 py-2.5 text-right">
                      {selected ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 border-brand-line bg-surface px-2.5 text-brand-emphasis"
                          disabled
                        >
                          <Banknote />
                          Collecting
                        </Button>
                      ) : (
                        <Button
                          asChild={!disabled}
                          disabled={disabled}
                          size="sm"
                          variant="brand" className="h-8 px-2.5"
                        >
                          {disabled ? <><Banknote />Collect</> : <Link href={posQuotationCollectionHref(sale.id)}>
                            <Banknote />
                            Collect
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
      </div>
      {!isLoading && sales.length > 0 ? (
        <QueuePagination currentPage={currentPage} pageSize={pageSize} totalCount={sales.length}
          disabled={disabled} label="Outstanding invoice pages" onPageChange={changePage} />
      ) : null}
    </Card>
  );
}

