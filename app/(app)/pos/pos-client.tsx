"use client";
import { saleMinimum } from "@/lib/catalog/sale-minimum";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FileText, History, Package, Plus, Search } from "lucide-react";
import {
  formatCategoryLabel,
  formatStockUnitLabel,
  formatUnitSuffix,
  canSellMaterialDirectly,
  supportsRoofingCuts,
  supportsDirectPanelCuts,
  isActiveMaterial,
  isStockedMaterial,
  type PosSellableCategory,
} from "@/lib/catalog/constants";
import { cn } from "@/lib/utils";
import { posQuotationCheckoutHref } from "@/lib/pos/cart";
import { CheckoutBasket } from "@/components/pos/checkout-basket";
import { SaleReceiptDialog } from "@/components/pos/sale-receipt-dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { usePosCheckout } from "@/components/pos/use-pos-checkout";
import { RoofingOrderDialog } from "@/components/pos/roofing-order-dialog";
import { PanelOrderDialog } from "@/components/pos/panel-order-dialog";

const POS_CATEGORY_OPTIONS: Array<{
  value: "ALL" | PosSellableCategory;
  label: string;
}> = [
  { value: "ALL", label: "All" },
  { value: "ROOFING", label: "Roofing" },
  { value: "ACCESSORIES", label: formatCategoryLabel("ACCESSORIES") },
  { value: "HARDWARE", label: "Hardware" },
  { value: "INSULATION", label: "Insulation" },
  { value: "STRUCTURAL", label: "Structural steel" },
  { value: "SPANDREL", label: "Spandrel" },
  { value: "STEEL_DECKING", label: "Steel decking" },
];

function posChipLabel(category?: string | null) {
  const chip = POS_CATEGORY_OPTIONS.find((item) => item.value === category);
  return chip?.label ?? formatCategoryLabel(category);
}

function TransactionHistoryLink() {
  return (
    <Button
      asChild
      variant="outline"
      className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
    >
      <Link href="/pos/history">
        <History className="size-4" />
        Sales History
      </Link>
    </Button>
  );
}

function ApprovedQuotationsLink() {
  return (
    <Button
      asChild
      variant="outline"
      className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
    >
      <Link href="/pos/quotations">
        <FileText className="size-4" />
        Quotes sales
      </Link>
    </Button>
  );
}

export default function POSPage() {
  return (
    <Suspense fallback={<POSPageFallback />}>
      <POSCheckoutShell />
    </Suspense>
  );
}

function POSPageHeader() {
  return (
    <header className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight">
          Point of Sale
        </h1>
        <p className="mt-2 text-muted-foreground">
          Search products, build a basket, and complete checkout.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ApprovedQuotationsLink />
        <TransactionHistoryLink />
      </div>
    </header>
  );
}

function POSPageFallback() {
  return (
    <div className="space-y-8 text-ink-strong">
      <POSPageHeader />
      <LoadingIndicator label="Loading checkout..." />
    </div>
  );
}

function POSCheckoutShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const quotationId = searchParams.get("quotationId")?.trim() || null;

  useEffect(() => {
    if (!quotationId) return;
    router.replace(posQuotationCheckoutHref(quotationId));
  }, [quotationId, router]);

  if (quotationId) {
    return (
      <div className="space-y-8 text-ink-strong">
        <POSPageHeader />
        <LoadingIndicator label="Opening quotation checkout..." />
      </div>
    );
  }

  return <POSCounterCheckout />;
}

function POSCounterCheckout() {
  const checkout = usePosCheckout({ quotationId: null });
  const {
    materials,
    addToCart,
    colorPickerProduct,
    setColorPickerProduct,
    pendingColor,
    setPendingColor,
    confirmColorSelection,
    showReceipt,
    setShowReceipt,
    completedSale,
    receiptItemNames,
  } = checkout;

  return (
    <div className="space-y-8 text-ink-strong">
      <POSPageHeader />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <PosProductCatalog materials={materials} onAdd={addToCart} isLoading={checkout.isLoadingCatalog} error={checkout.catalogLoadError} disabled={checkout.controlsLocked} />
        </div>
        <CheckoutBasket
          checkout={checkout}
          emptyDescription="Add products from the catalog to begin checkout."
        />
      </div>

      <Dialog
        open={colorPickerProduct !== null}
        onOpenChange={(open) => {
          if (!open) {
            setColorPickerProduct(null);
            setPendingColor("");
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Select color</DialogTitle>
            <DialogDescription>
              {colorPickerProduct
                ? `Choose a color for ${colorPickerProduct.name} before adding it to the basket.`
                : "Choose a color before adding this product."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="selectedColor">Color</Label>
            <Select value={pendingColor} onValueChange={setPendingColor}>
              <SelectTrigger id="selectedColor" className="h-11 w-full">
                <SelectValue placeholder="Select color" />
              </SelectTrigger>
              <SelectContent>
                {(colorPickerProduct?.allowedColors ?? []).map((color) => (
                  <SelectItem key={color} value={color}>
                    {color}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setColorPickerProduct(null);
                setPendingColor("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="brand"
              onClick={confirmColorSelection}
              disabled={checkout.controlsLocked}
            >
              Add to basket
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SaleReceiptDialog
        open={showReceipt}
        onOpenChange={setShowReceipt}
        sale={completedSale}
        itemNames={receiptItemNames}
      />
      {checkout.roofingOrder ? <RoofingOrderDialog key={checkout.roofingOrder.lineKey ?? checkout.roofingOrder.product.id} product={checkout.roofingOrder.product} initialCuts={checkout.roofingOrder.cuts} initialColor={checkout.roofingOrder.color} onClose={() => checkout.setRoofingOrder(null)} onSave={checkout.saveSheets} /> : null}
      {checkout.panelOrder ? <PanelOrderDialog key={checkout.panelOrder.lineKey ?? checkout.panelOrder.product.id} product={checkout.panelOrder.product} initialCuts={checkout.panelOrder.cuts} initialColor={checkout.panelOrder.color} cart={checkout.cart} lineKey={checkout.panelOrder.lineKey} disabled={checkout.controlsLocked} onClose={checkout.closePanels} onSave={checkout.savePanels} /> : null}
    </div>
  );
}

function PosProductCatalog({
  materials,
  onAdd,
  isLoading,
  error,
  disabled = false,
}: {
  materials: ReturnType<typeof usePosCheckout>["materials"];
  onAdd: ReturnType<typeof usePosCheckout>["addToCart"];
  isLoading: boolean;
  error: string | null;
  disabled?: boolean;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<
    "ALL" | PosSellableCategory
  >("ALL");

  const filteredProducts = materials.filter((item) => {
    if (!isActiveMaterial(item.availability)) return false;
    if (!canSellMaterialDirectly(item)) return false;

    const nameMatch = item.name
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
    const skuMatch = item.sku
      ? item.sku.toLowerCase().includes(searchQuery.toLowerCase())
      : false;
    const matchesSearch = nameMatch || skuMatch;
    const matchesCategory =
      selectedCategory === "ALL" || item.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  return (
    <Card className="@container gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
      <div className="flex flex-wrap items-center gap-3 border-b border-line-subtle px-3 py-3 sm:px-4 @[36rem]:flex-nowrap">
        <div className="relative w-full min-w-0 @[36rem]:w-auto @[36rem]:min-w-64 @[36rem]:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
          <Input
            aria-label="Search products by name or SKU"
            placeholder="Search by name or SKU..."
            className="h-9 border-control bg-surface pl-9"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
        <div className="hidden shrink-0 @[72rem]:block">
          <SegmentedControl
            aria-label="Product categories"
            value={selectedCategory}
            onValueChange={setSelectedCategory}
            options={POS_CATEGORY_OPTIONS}
            className="min-w-max flex-nowrap"
          />
        </div>
        <div className="min-w-0 flex-1 @[36rem]:w-48 @[36rem]:flex-none @[72rem]:hidden">
          <Select
            value={selectedCategory}
            onValueChange={(value) => {
              const category = POS_CATEGORY_OPTIONS.find((option) => option.value === value);
              if (category) setSelectedCategory(category.value);
            }}
          >
            <SelectTrigger aria-label="Product category" className="h-9 w-full border-control bg-surface">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {POS_CATEGORY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.value === "ALL" ? "All categories" : option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="shrink-0 text-xs whitespace-nowrap text-ink-muted">
          {filteredProducts.length} shown
        </p>
      </div>

      <Table>
        <TableHeader>
          <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
            <TableHead className="h-9 px-4 font-semibold text-ink-label">
              Product
            </TableHead>
            <TableHead className="hidden h-9 font-semibold text-ink-label md:table-cell">
              Category
            </TableHead>
            <TableHead className="h-9 font-semibold text-ink-label">
              Stock
            </TableHead>
            <TableHead className="h-9 text-right font-semibold text-ink-label">
              Price
            </TableHead>
            <TableHead className="h-9 w-[1%] px-4 text-right font-semibold text-ink-label">
              <span className="sr-only">Add to basket</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="h-48 px-4">
                <LoadingIndicator label="Loading products..." className="mx-auto" />
              </TableCell>
            </TableRow>
          ) : error ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="h-48 px-4 text-center">
                <p role="alert" className="text-sm text-ink-muted">{error}</p>
              </TableCell>
            </TableRow>
          ) : filteredProducts.length > 0 ? (
            filteredProducts.map((product) => {
              const currentStock = product.stockQuantity ?? 0;
              const lowStockLimit = product.reorderLevel ?? 10;
              const stocked = isStockedMaterial(product.fulfillmentMode);
              const isOutOfStock = stocked && currentStock === 0;
              const isLowStock =
                stocked && currentStock > 0 && currentStock <= lowStockLimit;
              const minimum = saleMinimum(product);
              const canAdd = !stocked || (minimum === null ? currentStock > 0 : currentStock >= minimum);
              const allowedColors = product.allowedColors ?? [];
              const unitSuffix = formatUnitSuffix(product.unitType);
              const displayedStock = currentStock > 9999 ? "999+" : currentStock;
              const compactStockUnit =
                unitSuffix === "pc" && currentStock !== 1
                  ? "pcs"
                  : unitSuffix === "box" && currentStock !== 1
                    ? "boxes"
                    : unitSuffix;
              const stockLabel = !stocked
                ? "Supplier-order"
                : isOutOfStock
                  ? "No stock"
                  : isLowStock
                    ? `${displayedStock} ${compactStockUnit} • Low stock`
                    : `${displayedStock} ${formatStockUnitLabel(product.unitType, currentStock)}`;

              return (
                <TableRow
                  key={product.id}
                  className="border-line-subtle hover:bg-surface-subtle/60"
                >
                  <TableCell className="min-w-48 px-4 py-2.5 whitespace-normal">
                    <p className="text-sm font-semibold text-ink">
                      {product.name}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      SKU: {product.sku || "N/A"}
                    </p>
                    {minimum !== null ? <p className={`mt-0.5 text-xs ${canAdd ? "text-ink-muted" : "text-danger-strong"}`}>Minimum {minimum} {formatStockUnitLabel(product.unitType, minimum)}{!canAdd ? `; available stock ${currentStock}` : ""}</p> : null}
                    {product.stockLengthMm || product.widthMm || product.thicknessMm ? <p className="mt-0.5 text-xs text-ink-muted">{[product.stockLengthMm ? `${product.stockLengthMm} mm long` : null, product.widthMm ? `${product.widthMm} mm wide` : null, product.thicknessMm ? `${product.thicknessMm} mm thick` : null].filter(Boolean).join(" · ")}</p> : null}
                  </TableCell>
                  <TableCell className="hidden py-2.5 md:table-cell">
                    <span className="text-sm text-ink-body">
                      {posChipLabel(product.category)}
                    </span>
                  </TableCell>
                  <TableCell className="py-2.5">
                    <span
                      title={
                        stocked
                          ? `Live stock: ${currentStock.toLocaleString()} ${formatStockUnitLabel(product.unitType, currentStock)}`
                          : "Fulfilled by supplier after the order is placed"
                      }
                      className={cn(
                        "inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs font-semibold",
                        !stocked
                          ? "bg-info-soft text-info-strong"
                          : isOutOfStock
                            ? "bg-brand-soft text-brand-emphasis"
                            : isLowStock
                              ? "bg-warning-soft text-warning-strong"
                              : "bg-surface-subtle text-ink-strong",
                      )}
                    >
                      {stockLabel}
                    </span>
                  </TableCell>
                  <TableCell className="py-2.5 text-right">
                    <p className="text-sm font-semibold tabular-nums text-ink-strong">
                      ₱
                      {product.pricePerMeter.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                    <p className="text-[11px] text-ink-muted">
                      / {formatUnitSuffix(product.unitType)}
                    </p>
                  </TableCell>
                  <TableCell className="px-4 py-2.5 text-right">
                    <Button
                      size="sm"
                      onClick={() => onAdd(product)}
                      disabled={disabled || !canAdd}
                      aria-label={
                        supportsRoofingCuts(product)
                          ? `Order sheets for ${product.name}`
                          : supportsDirectPanelCuts(product)
                          ? `Order panels for ${product.name}`
                          : allowedColors.length > 0
                          ? `Choose color for ${product.name}`
                          : `Add ${product.name} to basket`
                      }
                      variant="brand" className="h-8 px-2.5 disabled:bg-disabled"
                    >
                      <Plus />
                      {supportsRoofingCuts(product) ? "Sheets" : supportsDirectPanelCuts(product) ? "Panels" : allowedColors.length > 0 ? "Color" : "Add"}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })
          ) : (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="h-48 px-4">
                <div className="flex flex-col items-center justify-center text-center">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-surface-muted text-ink-muted">
                    <Package className="size-4" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-ink">
                    No products found
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-ink-muted">
                    Try a different search term or category. Direct sale eligibility is managed in Inventory.
                  </p>
                </div>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
