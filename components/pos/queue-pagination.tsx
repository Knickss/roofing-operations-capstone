"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getVisiblePages } from "@/lib/pagination";
import { cn } from "@/lib/utils";

export function QueuePagination({ currentPage, pageSize, totalCount, disabled = false, label, onPageChange }: {
  currentPage: number;
  pageSize: number;
  totalCount: number;
  disabled?: boolean;
  label: string;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIndex = (currentPage - 1) * pageSize;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle px-4 py-3">
      <p className="text-xs text-ink-muted">
        Showing {startIndex + 1} to {Math.min(startIndex + pageSize, totalCount)} of {totalCount} entries
      </p>
      <nav aria-label={label} className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5">
        <Button variant="ghost" size="sm" className="size-8 rounded-full p-0"
          disabled={disabled || currentPage === 1} onClick={() => onPageChange(currentPage - 1)}>
          <ChevronLeft className="size-4" /><span className="sr-only">Previous page</span>
        </Button>
        {getVisiblePages(currentPage, totalPages).map((page, index) => page === "ellipsis" ? (
          <span key={`ellipsis-${index}`} aria-hidden="true" className="px-1 text-xs text-ink-faint">…</span>
        ) : (
          <Button key={page} variant={currentPage === page ? "default" : "ghost"} size="sm"
            aria-label={`Page ${page}`} aria-current={currentPage === page ? "page" : undefined}
            className={cn("size-8 rounded-full text-xs font-semibold", currentPage === page && "bg-brand text-brand-foreground hover:bg-brand-hover")}
            disabled={disabled} onClick={() => onPageChange(page)}>{page}</Button>
        ))}
        <Button variant="ghost" size="sm" className="size-8 rounded-full p-0"
          disabled={disabled || currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>
          <ChevronRight className="size-4" /><span className="sr-only">Next page</span>
        </Button>
      </nav>
    </div>
  );
}
