"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useScreenRefresh } from "@/components/screen-refresh";
import { AddMaterialDialog } from "@/components/add-material-dialog";
import { LoadingIndicator } from "@/components/loading-indicator";
import { CatalogConfirmDialog } from "@/components/catalog-confirm-dialog";
import { EditMaterialDialog } from "@/components/edit-material-dialog";
import { StockReasonFields } from "@/components/stock-reason-fields";
import { parseStockAdjustmentInput, stockReasonOptions } from "@/lib/catalog/stock-adjustment";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertTriangle,
  Archive,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  List,
  Package,
  PackageX,
  Plus,
  Search,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import {
  getApiErrorMessage,
  readJsonArrayResponse,
} from "@/lib/fetch-json";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  CATALOG_CATEGORIES,
  CATALOG_CATEGORY_LABELS,
  FULFILLMENT_MODE_LABELS,
  FULFILLMENT_MODES,
  formatCategoryLabel,
  formatFulfillmentLabel,
  formatStockUnitLabel,
  formatUnitSuffix,
  isFulfillmentMode,
  isStockedMaterial,
  type FulfillmentFilter,
} from "@/lib/catalog/constants";
import { matchesInventoryExport } from "@/lib/catalog/export-query";
import type { CatalogCategory } from "@/lib/catalog/constants";
import { describeArchiveConfirmation } from "@/lib/catalog/material-usage";
import { downloadServerCsv } from "@/lib/download-export";
import { getVisiblePages } from "@/lib/pagination";
import { useCurrentUser } from "@/components/app-shell";
import { useUserPreferences } from "@/components/user-preferences-provider";
import { canManageCatalog } from "@/lib/auth/policy";

interface Material {
  canSellDirectly?: boolean;
  id: string;
  name: string;
  pricePerMeter: number;
  effectiveCoverage?: number | null;
  sku?: string | null;
  stockQuantity?: number;
  reorderLevel?: number;
  unitType?: string;
  category?: string;
  profile?: string | null;
  fulfillmentMode?: string;
  allowedColors?: string[];
  availability?: string;
  widthMm?: number | null;
  thicknessMm?: number | null;
  stockLengthMm?: number | null;
  overlapMm?: number | null;
  minimumReusableOffcutMm?: number | null;
  mouldingUsableLengthMm?: number | null;
  minimumSaleQuantity?: number | null;
  maximumSaleQuantity?: number | null;
  ffdEligible?: boolean;
  quotationItemCount?: number;
  saleItemCount?: number;
  approvedUnconvertedQuotationCount?: number;
}

export default function MaterialsPage({ initialSearch = "", initialTab = "active" }: { initialSearch?: string; initialTab?: "active" | "archived" }) {
  const currentUser = useCurrentUser();
  const canManage = canManageCatalog(currentUser.role);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const catalogRequest = useRef(0);
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [selectedFulfillment, setSelectedFulfillment] =
    useState<FulfillmentFilter>("ALL");
  const [catalogTab, setCatalogTab] = useState<"active" | "archived">(initialTab);
  const [requestedPage, setCurrentPage] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const itemsPerPage = useUserPreferences().tablePageSize;

  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [adjustmentValue, setAdjustmentValue] = useState<string>("");
  const [reasonCode, setReasonCode] = useState("");
  const [otherReason, setOtherReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<Material | null>(null);
  const [pendingLifecycle, setPendingLifecycle] = useState<
    "archive" | "restore" | null
  >(null);
  const [activeStockAlert, setActiveStockAlert] = useState<
    "low-stock" | "out-of-stock" | null
  >(null);

  const fetchMaterials = useCallback(async (background = false) => {
    const requestId = ++catalogRequest.current;
    if (!background) {
      setIsLoading(true);
      setLoadError(null);
    }
    setRefreshError(null);
    try {
      const availability =
        catalogTab === "archived" ? "UNAVAILABLE" : "AVAILABLE";
      const res = await fetch(
        `/api/materials?availability=${encodeURIComponent(availability)}`,
        { cache: "no-store" },
      );
      const result = await readJsonArrayResponse<Material>(
        res,
        "Failed to load materials database catalog",
      );
      if (requestId !== catalogRequest.current) return;
      if (result.ok) {
        setMaterials(result.data);
        setLoadError(null);
      } else {
        if (background) setRefreshError(result.error);
        else setLoadError(result.error);
        toast.error(result.error);
      }
    } catch {
      if (requestId !== catalogRequest.current) return;
      if (background) setRefreshError("Failed to refresh the catalog. Displayed products may be out of date.");
      else setLoadError("Failed to load materials database catalog");
      toast.error("Failed to load materials database catalog");
    } finally {
      if (requestId === catalogRequest.current) setIsLoading(false);
    }
  }, [catalogTab]);

  useScreenRefresh(() => fetchMaterials(true));

  useEffect(() => {
    let cancelled = false;
    const requestId = ++catalogRequest.current;

    async function loadMaterials() {
      setIsLoading(true);
      setLoadError(null);
      setRefreshError(null);
      try {
        const availability =
          catalogTab === "archived" ? "UNAVAILABLE" : "AVAILABLE";
        const res = await fetch(
          `/api/materials?availability=${encodeURIComponent(availability)}`,
          { cache: "no-store" },
        );
        const result = await readJsonArrayResponse<Material>(
          res,
          "Failed to load materials database catalog",
        );
        if (!cancelled && requestId === catalogRequest.current) {
          if (result.ok) {
            setMaterials(result.data);
          } else {
            setLoadError(result.error);
            toast.error(result.error);
          }
        }
      } catch {
        if (!cancelled && requestId === catalogRequest.current) {
          setLoadError("Failed to load materials database catalog");
          toast.error("Failed to load materials database catalog");
        }
      } finally {
        if (!cancelled && requestId === catalogRequest.current) setIsLoading(false);
      }
    }

    void loadMaterials();

    return () => {
      cancelled = true;
    };
  }, [catalogTab]);

  const filteredMaterials = useMemo(() => {
    return materials.filter((material) => {
      return matchesInventoryExport(material, { q: searchTerm, category: selectedCategory === "ALL" ? null : selectedCategory as CatalogCategory,
        fulfillment: selectedFulfillment === "ALL" ? null : selectedFulfillment });
    });
  }, [materials, searchTerm, selectedCategory, selectedFulfillment]);

  const hasActiveFilters =
    Boolean(searchTerm) ||
    selectedCategory !== "ALL" ||
    selectedFulfillment !== "ALL";

  const exportFilteredMaterials = async () => {
    if (filteredMaterials.length === 0) {
      toast.error("No products to export");
      return;
    }

    setIsExporting(true);
    try {
      const params = new URLSearchParams({ availability: catalogTab === "archived" ? "UNAVAILABLE" : "AVAILABLE",
        q: searchTerm.trim(), category: selectedCategory, fulfillment: selectedFulfillment });
      await downloadServerCsv(`/api/materials/export?${params}`, "products.csv");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not export products."); }
    finally { setIsExporting(false); }
  };

  const stats = useMemo(() => {
    const catalogItems = materials.length;
    const lowStockMaterials: Material[] = [];
    const outOfStockMaterials: Material[] = [];

    for (const material of materials) {
      if (!isStockedMaterial(material.fulfillmentMode)) {
        continue;
      }
      const stock = material.stockQuantity ?? 0;
      const baseline = material.reorderLevel ?? 10;
      if (stock === 0) {
        outOfStockMaterials.push(material);
      } else if (stock <= baseline) {
        lowStockMaterials.push(material);
      }
    }

    return {
      catalogItems,
      lowStockMaterials,
      outOfStockMaterials,
      lowStockItems: lowStockMaterials.length,
      outOfStockItems: outOfStockMaterials.length,
    };
  }, [materials]);

  const activeStockAlertMaterials =
    activeStockAlert === "low-stock"
      ? stats.lowStockMaterials
      : activeStockAlert === "out-of-stock"
        ? stats.outOfStockMaterials
        : [];

  const totalPages = Math.ceil(filteredMaterials.length / itemsPerPage);
  const currentPage = Math.min(requestedPage, Math.max(1, totalPages));
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentItems = filteredMaterials.slice(
    indexOfFirstItem,
    indexOfLastItem,
  );

  const setMaterialAvailability = async (
    id: string,
    availability: "AVAILABLE" | "UNAVAILABLE",
  ) => {
    const isArchiving = availability === "UNAVAILABLE";
    setPendingLifecycle(isArchiving ? "archive" : "restore");
    try {
      const res = await fetch(`/api/materials/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ availability }),
      });
      if (res.ok) {
        toast.success(
          isArchiving
            ? "Product archived"
            : "Product restored to the active catalog",
        );
        if (isArchiving) setArchiveTarget(null);
        fetchMaterials();
        return;
      }

      const errData = await res.json().catch(() => null);
      toast.error(
        getApiErrorMessage(
          errData,
          isArchiving
            ? "Failed to archive material"
            : "Failed to restore material",
        ),
      );
    } catch {
      toast.error("Network error while updating material");
    } finally {
      setPendingLifecycle(null);
    }
  };

  const submitStockAdjustment = async (material: Material) => {
    const rawNum = Number(adjustmentValue);
    if (!adjustmentValue || !Number.isFinite(rawNum) || rawNum === 0) {
      toast.error(
        "Please enter a valid non-zero adjustment number (e.g., +50 or -10)",
      );
      return;
    }

    setIsSubmitting(true);
    const reason = stockReasonOptions(rawNum).find((code) => code === reasonCode);
    const payload = { quantityDelta: rawNum, reasonCode: reason, ...(reason === "OTHER" ? { otherReason } : {}) };
    const parsed = parseStockAdjustmentInput(payload);
    if (!parsed.ok) {
      toast.error(parsed.error);
      setIsSubmitting(false);
      return;
    }
    try {
      const res = await fetch(
        `/api/materials/${material.id}/stock-adjustments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
      );

      if (res.ok) {
        const result: unknown = await res.json();
        const stockQuantity =
          typeof result === "object" && result !== null &&
          "stockQuantity" in result &&
          typeof result.stockQuantity === "number"
            ? result.stockQuantity
            : null;
        toast.success(
          stockQuantity === null
            ? "Inventory adjusted"
            : `Inventory adjusted to ${stockQuantity}`,
        );
        setAdjustingId(null);
        setAdjustmentValue("");
        fetchMaterials();
      } else {
        const errData = await res.json();
        toast.error(errData.error || "Database declined stock write request");
      }
    } catch {
      toast.error("Network write pipeline interface fault");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-8 text-ink-strong">
        <section className="mb-8 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold tracking-tight">
              Inventory
            </h1>
            <p className="mt-2 text-muted-foreground">
              {canManage
                ? "Manage roofing products, retail pricing, and live warehouse quantities from one catalog."
                : "View roofing products, pricing, and live warehouse quantities. Adjust active stock as needed."}
            </p>
          </div>

          {canManage ? <AddMaterialDialog onMaterialAdded={() => void fetchMaterials(true)} /> : null}
        </section>

        <section
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Inventory summary"
        >
          <Card className="gap-0 border-0 py-3 shadow-sm ring-line">
            <CardContent className="flex items-center gap-3 px-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-body">
                <Layers className="size-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-ink-muted">
                  {catalogTab === "archived"
                    ? "Archived items"
                    : "Catalog items"}
                </p>
                <p className="mt-0.5 text-xl font-semibold tracking-tight tabular-nums">
                  {stats.catalogItems}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="gap-0 border-0 py-3 shadow-sm ring-line">
            <CardContent className="flex items-center gap-3 px-4">
              <div
                className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${
                  stats.lowStockItems > 0
                    ? "bg-warning-soft text-warning-strong"
                    : "bg-surface-muted text-ink-body"
                }`}
              >
                <AlertTriangle className="size-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs font-medium ${
                    stats.lowStockItems > 0 ? "text-warning-strong" : "text-ink-muted"
                  }`}
                >
                  Low-stock items
                </p>
                <p
                  className={`mt-0.5 text-xl font-semibold tracking-tight tabular-nums ${
                    stats.lowStockItems > 0 ? "text-warning" : "text-ink-strong"
                  }`}
                >
                  {stats.lowStockItems}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="ml-auto border-line bg-surface text-ink-body"
                aria-label="View low-stock products"
                title="View low-stock products"
                onClick={() => setActiveStockAlert("low-stock")}
              >
                <List className="size-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>

          <Card className="gap-0 border-0 py-3 shadow-sm ring-line">
            <CardContent className="flex items-center gap-3 px-4">
              <div
                className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${
                  stats.outOfStockItems > 0
                    ? "bg-brand-selected text-brand-emphasis"
                    : "bg-surface-muted text-ink-body"
                }`}
              >
                <PackageX className="size-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs font-medium ${
                    stats.outOfStockItems > 0 ? "text-brand-emphasis" : "text-ink-muted"
                  }`}
                >
                  Out of stock
                </p>
                <p
                  className={`mt-0.5 text-xl font-semibold tracking-tight tabular-nums ${
                    stats.outOfStockItems > 0 ? "text-brand-emphasis" : "text-ink-strong"
                  }`}
                >
                  {stats.outOfStockItems}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="ml-auto border-line bg-surface text-ink-body"
                aria-label="View out-of-stock products"
                title="View out-of-stock products"
                onClick={() => setActiveStockAlert("out-of-stock")}
              >
                <List className="size-4" aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        </section>

        <section>
          <div className="mb-5 space-y-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-2xl font-semibold tracking-tight text-ink-strong">
                  {catalogTab === "archived" ? "Archived products" : "Active products"}
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  {catalogTab === "archived"
                    ? canManage
                      ? "Restore products to make them available again."
                      : "Archived products are available for reference."
                    : canManage
                      ? "Search the catalog, then adjust quantities and pricing."
                      : "Search products and adjust active stock quantities."}
                </p>
                <Tabs
                  value={catalogTab}
                  onValueChange={(value) => {
                    setIsLoading(true);
                    setCatalogTab(value === "archived" ? "archived" : "active");
                    setCurrentPage(1);
                    setAdjustingId(null);
                    setAdjustmentValue("");
                  }}
                  className="mt-3"
                >
                  <TabsList>
                    <TabsTrigger value="active">Active</TabsTrigger>
                    <TabsTrigger value="archived">Archived</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <Button
                type="button"
                variant="outline"
                className="h-10 shrink-0 border-line bg-surface px-4 text-ink-emphasis shadow-sm"
                onClick={exportFilteredMaterials}
                disabled={filteredMaterials.length === 0 || isExporting}
              >
                <Download className="size-4" />
                Export CSV
              </Button>
            </div>

            <div className="flex w-full flex-col gap-3 sm:flex-row sm:flex-wrap">
              <div className="relative min-w-56 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" />
                <Input
                  aria-label="Search products by name or SKU"
                  maxLength={80}
                  placeholder="Search by name or SKU..."
                  className="h-11 border-control bg-surface pl-10"
                  value={searchTerm}
                  onChange={(event) => {
                    setSearchTerm(event.target.value);
                    setCurrentPage(1);
                  }}
                />
              </div>
              <Select
                value={selectedCategory}
                onValueChange={(value) => {
                  setSelectedCategory(value);
                  setCurrentPage(1);
                }}
              >
                <SelectTrigger
                  aria-label="Filter by category"
                  className="h-11 w-full border-control bg-surface sm:w-56"
                >
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All categories</SelectItem>
                  {CATALOG_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {CATALOG_CATEGORY_LABELS[category]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={selectedFulfillment}
                onValueChange={(value) => {
                  if (value === "ALL" || isFulfillmentMode(value)) {
                    setSelectedFulfillment(value);
                    setCurrentPage(1);
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Filter by stock handling"
                  className="h-11 w-full border-control bg-surface sm:w-56"
                >
                  <SelectValue placeholder="Stock handling" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All stock handling</SelectItem>
                  {FULFILLMENT_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {FULFILLMENT_MODE_LABELS[mode]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {refreshError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
              <p>{refreshError}</p>
              <Button variant="outline" size="sm" onClick={() => void fetchMaterials(true)}>Retry refresh</Button>
            </div>
          ) : null}
          <Card className="gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-line-subtle bg-surface-subtle/80 hover:bg-surface-subtle/80">
                    <TableHead className="px-5 font-semibold text-ink-label">
                      SKU
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Material
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Price
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Cover width
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Stock
                    </TableHead>
                    <TableHead className="font-semibold text-ink-label">
                      Adjust
                    </TableHead>
                    <TableHead className="px-5 text-right font-semibold text-ink-label">
                      Actions
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-48 px-5">
                        <LoadingIndicator label="Loading materials..." className="mx-auto" />
                      </TableCell>
                    </TableRow>
                  ) : loadError ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-48 px-5 text-center">
                        <p role="alert" className="text-sm text-ink-muted">{loadError}</p>
                        <Button variant="outline" size="sm" className="mt-3" onClick={() => void fetchMaterials()}>Retry</Button>
                      </TableCell>
                    </TableRow>
                  ) : currentItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="h-48 px-5">
                        <div className="flex flex-col items-center justify-center text-center">
                          <div className="flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-ink-muted">
                            <Package className="size-5" />
                          </div>
                          <p className="mt-4 text-sm font-semibold text-ink">
                            {hasActiveFilters
                              ? "No matching materials"
                              : catalogTab === "archived"
                                ? "No archived products"
                                : "No materials yet"}
                          </p>
                          <p className="mt-1 max-w-sm text-sm text-ink-muted">
                            {hasActiveFilters
                              ? "Try a different name, SKU, category, or stock handling."
                              : catalogTab === "archived"
                                ? "Archived products stay on file for history and can be restored later."
                                : "Add your first product to start tracking inventory."}
                          </p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    currentItems.map((material) => {
                      const stock = material.stockQuantity ?? 0;
                      const minLevel = material.reorderLevel ?? 10;
                      const stocked = isStockedMaterial(material.fulfillmentMode);
                      const isOutOfStock = stocked && stock === 0;
                      const isLowStock =
                        stocked && stock > 0 && stock <= minLevel;
                      const unitSuffix = formatUnitSuffix(material.unitType);
                      const stockUnit = formatStockUnitLabel(
                        material.unitType,
                        stock,
                      );
                      const compactStockUnit =
                        unitSuffix === "pc" && stock !== 1
                          ? "pcs"
                          : unitSuffix === "box" && stock !== 1
                            ? "boxes"
                            : unitSuffix;
                      const allowedColors = material.allowedColors ?? [];

                      return (
                        <TableRow
                          key={material.id}
                          className="border-line-subtle hover:bg-surface-subtle/60"
                        >
                          <TableCell className="px-5 text-sm font-medium text-ink-muted">
                            {material.sku || "Unassigned"}
                          </TableCell>
                          <TableCell>
                            <div className="min-w-40">
                              <p className="font-semibold text-ink">
                                {material.name}
                              </p>
                              {material.category ? (
                                <p className="mt-0.5 text-xs text-ink-muted">
                                  {formatCategoryLabel(material.category)}
                                </p>
                              ) : null}
                              {allowedColors.length > 0 ? (
                                <p className="mt-0.5 text-xs text-ink-faint">
                                  Colors: {allowedColors.join(", ")}
                                </p>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="tabular-nums text-ink-label">
                            ₱{material.pricePerMeter.toFixed(2)} / {unitSuffix}
                          </TableCell>
                          <TableCell className="tabular-nums text-ink-body">
                            {material.effectiveCoverage
                              ? `${material.effectiveCoverage} m`
                              : material.category === "ROOFING" &&
                                  material.unitType === "METER"
                                ? "Needs cover width"
                                : "—"}
                          </TableCell>
                          <TableCell>
                            {stocked ? (
                              isOutOfStock ? (
                                <span className="inline-flex items-center rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand-emphasis">
                                  Out of stock
                                </span>
                              ) : isLowStock ? (
                                <span className="inline-flex items-center rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-strong">
                                  {stock} {compactStockUnit} • Low stock
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-semibold tabular-nums text-ink-strong">
                                  {stock} {stockUnit}
                                </span>
                              )
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-info-soft px-2.5 py-1 text-xs font-semibold text-info-strong">
                                {formatFulfillmentLabel(material.fulfillmentMode)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="min-w-56">
                            {catalogTab === "active" && stocked ? (
                              adjustingId === material.id ? (
                              <div className="min-w-56 space-y-2">
                                <div className="flex items-center gap-1.5">
                                  <Input
                                    type="text"
                                    aria-label={`Stock adjustment for ${material.name}`}
                                    placeholder="+1 or -1"
                                    className="h-8 w-28 border-control bg-surface text-xs"
                                    value={adjustmentValue}
                                    onChange={(event) =>
                                      setAdjustmentValue(event.target.value)
                                    }
                                    autoFocus
                                  />
                                  <Button
                                    size="sm"
                                    variant="brand" className="h-8 px-2.5 text-xs"
                                    onClick={() =>
                                      submitStockAdjustment(material)
                                    }
                                    disabled={isSubmitting}
                                  >
                                    Apply
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 px-2 text-xs text-ink-muted"
                                    onClick={() => {
                                      setAdjustingId(null);
                                      setAdjustmentValue("");
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                                <StockReasonFields id={`adjust-${material.id}`} delta={Number(adjustmentValue)}
                                  reasonCode={reasonCode} onReasonChange={setReasonCode}
                                  otherReason={otherReason} onOtherReasonChange={setOtherReason} />
                              </div>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 border-line bg-surface text-xs text-ink-body hover:border-brand-line hover:text-brand-text"
                                onClick={() => {
                                  setAdjustingId(material.id);
                                  setAdjustmentValue("");
                                  setReasonCode("");
                                  setOtherReason("");
                                }}
                              >
                                <Plus className="size-3" />
                                Adjust
                              </Button>
                            )
                            ) : catalogTab === "archived" ? (
                              <span className="text-sm text-ink-faint">—</span>
                            ) : null}
                          </TableCell>
                          <TableCell className="px-5 text-right">
                            <div className="flex items-center justify-end gap-2">
                              {canManage ? (
                                <EditMaterialDialog
                                  material={material}
                                  onUpdated={() => void fetchMaterials(true)}
                                />
                              ) : null}
                              {canManage && catalogTab === "active" ? (
                                <Button
                                  variant="outline"
                                  size="icon"
                                  aria-label={`Archive ${material.name}`}
                                  className="size-8 hover:border-brand-line hover:text-brand-text"
                                  disabled={pendingLifecycle !== null}
                                  onClick={() => setArchiveTarget(material)}
                                >
                                  <Archive className="size-4" />
                                </Button>
                              ) : canManage ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  aria-label={`Restore ${material.name}`}
                                  className="h-8 border-line bg-surface text-xs text-ink-body hover:border-brand-line hover:text-brand-text"
                                  disabled={pendingLifecycle !== null}
                                  onClick={() =>
                                    setMaterialAvailability(
                                      material.id,
                                      "AVAILABLE",
                                    )
                                  }
                                >
                                  <Undo2 className="size-3.5" />
                                  {pendingLifecycle === "restore"
                                    ? "Restoring..."
                                    : "Restore"}
                                </Button>
                              ) : null}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="flex flex-col gap-4 border-t border-line-subtle bg-surface-subtle/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-muted">
                Showing{" "}
                <span className="font-medium text-ink-label">
                  {filteredMaterials.length === 0 ? 0 : indexOfFirstItem + 1}
                </span>{" "}
                to{" "}
                <span className="font-medium text-ink-label">
                  {Math.min(indexOfLastItem, filteredMaterials.length)}
                </span>{" "}
                of{" "}
                <span className="font-medium text-ink-label">
                  {filteredMaterials.length}
                </span>{" "}
                entries
              </p>

              <nav
                aria-label="Inventory pagination"
                className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-sm"
              >
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Previous page"
                  className="size-8 rounded-full p-0"
                  onClick={() =>
                    setCurrentPage(Math.max(currentPage - 1, 1))
                  }
                  disabled={currentPage === 1}
                >
                  <ChevronLeft className="size-4" />
                </Button>

                <div className="flex items-center gap-1">
                  {getVisiblePages(currentPage, totalPages).map((page, index) =>
                    page === "ellipsis" ? (
                      <span
                        key={`ellipsis-${index}`}
                        aria-hidden="true"
                        className="px-1 text-xs font-semibold text-ink-faint"
                      >
                        …
                      </span>
                    ) : (
                      <Button
                        key={page}
                        variant={currentPage === page ? "default" : "ghost"}
                        size="sm"
                        aria-label={`Page ${page}`}
                        aria-current={currentPage === page ? "page" : undefined}
                        className={`size-8 rounded-full text-xs font-semibold ${
                          currentPage === page
                            ? "bg-brand text-brand-foreground hover:bg-brand-hover"
                            : ""
                        }`}
                        onClick={() => setCurrentPage(page)}
                      >
                        {page}
                      </Button>
                    ),
                  )}
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Next page"
                  className="size-8 rounded-full p-0"
                  onClick={() =>
                    setCurrentPage(Math.min(currentPage + 1, totalPages))
                  }
                  disabled={currentPage === totalPages || totalPages === 0}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </nav>
            </div>
          </Card>
        </section>

        <CatalogConfirmDialog
          open={archiveTarget !== null}
          pending={pendingLifecycle === "archive"}
          title="Archive product"
          description={
            archiveTarget
              ? describeArchiveConfirmation(
                  archiveTarget.name,
                  archiveTarget,
                )
              : "This product will be hidden from inventory, the estimator, and sales until restored."
          }
          confirmLabel="Archive product"
          pendingLabel="Archiving..."
          confirmClassName="bg-brand text-brand-foreground hover:bg-brand-hover"
          onOpenChange={(open) => {
            if (!open) setArchiveTarget(null);
          }}
          onConfirm={() => {
            if (archiveTarget) {
              void setMaterialAvailability(archiveTarget.id, "UNAVAILABLE");
            }
          }}
        />

        <Dialog
          open={activeStockAlert !== null}
          onOpenChange={(open) => {
            if (!open) setActiveStockAlert(null);
          }}
        >
          <DialogContent className="flex max-h-[85vh] w-full flex-col gap-0 sm:max-w-2xl">
            <DialogHeader className="mb-4 pr-8">
              <DialogTitle>
                {activeStockAlert === "low-stock"
                  ? "Low-stock products"
                  : "Out-of-stock products"}
              </DialogTitle>
              <DialogDescription>
                {activeStockAlert === "low-stock"
                  ? "Stocked products at or below their reorder level."
                  : "Stocked products that currently have no stock available."}
              </DialogDescription>
            </DialogHeader>

            {activeStockAlertMaterials.length === 0 ? (
              <p className="py-8 text-center text-sm text-ink-muted">
                {activeStockAlert === "low-stock"
                  ? "No low-stock products right now."
                  : "No out-of-stock products right now."}
              </p>
            ) : (
              <div className="max-h-[60vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead>SKU</TableHead>
                      <TableHead>Current stock</TableHead>
                      <TableHead>Reorder level</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {activeStockAlertMaterials.map((material) => {
                      const stock = material.stockQuantity ?? 0;
                      const reorderLevel = material.reorderLevel ?? 10;

                      return (
                        <TableRow key={material.id}>
                          <TableCell className="whitespace-normal">
                            <p className="font-medium text-ink-strong">
                              {material.name}
                            </p>
                            {material.category ? (
                              <p className="mt-0.5 text-xs text-ink-muted">
                                {formatCategoryLabel(material.category)}
                              </p>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-ink-muted">
                            {material.sku || "Unassigned"}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {stock}{" "}
                            {formatStockUnitLabel(material.unitType, stock)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {reorderLevel}{" "}
                            {formatStockUnitLabel(
                              material.unitType,
                              reorderLevel,
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </DialogContent>
        </Dialog>
    </div>
  );
}
