"use client";
import { isStockedMaterial } from "@/lib/catalog/constants";
import { saleMinimum } from "@/lib/catalog/sale-minimum";

import { useEffect, useMemo, useRef, useState } from "react";
import { useScreenRefresh } from "@/components/screen-refresh";
import { toast } from "sonner";
import { useBusinessRules } from "@/components/business-rules-provider";
import { usePendingPosRequest } from "@/components/pos/use-pending-pos-request";
import { isDefinitivePosRejection } from "@/lib/pos/pending-request";
import { resolvePaymentTerms } from "@/lib/business-settings/rules";
import {
  readJsonArrayResponse,
  readJsonObjectResponse,
} from "@/lib/fetch-json";
import { canSellMaterialDirectly, supportsDirectPanelCuts, supportsRoofingCuts, isActiveMaterial } from "@/lib/catalog/constants";
import { type RoofingCut } from "@/lib/roof-sheet-requirements";
import { assertDirectPanelBasketLimits, type PanelCut } from "@/lib/direct-panel-requirements";
import { CUSTOMER_MOBILE_ERROR, DEFAULT_CUSTOMER_NAME, getCustomerNameError, isValidCustomerPhone } from "@/lib/sales/checkout";
import { roundMoney } from "@/lib/sales/money";
import { formatCurrency } from "@/lib/formatters";
import {
  buildSaleCheckoutPayload,
  cartLineKey,
  createPosCheckoutIdempotencyKey,
  formatCartItemName,
  getCartLineSubtotal,
  getCartQuantityError,
  getCartStockError,
  getCartMinimumIssues,
  getQuotationCheckoutBlocker,
  previewQuotationInitialPayment,
  quotationToCartItems,
  resolveCheckoutAmountPaid,
  toPaymentReceiptFromCompletedSale,
  upsertPanelCartLine,
  upsertRoofingCartLine,
  type CartItem,
  type CompletedSale,
  type PaymentReceipt,
  type POSMaterial,
} from "@/lib/pos/cart";
import type { Quotation } from "@/lib/quotation-types";
import type { SaleFulfillment } from "@/lib/sales/checkout";

type PanelOrder = { product: POSMaterial; lineKey?: string; cuts?: readonly PanelCut[]; color?: string | null };

export function usePosCheckout({
  quotationId,
  loadCatalog = true,
  onSaleComplete,
  onProcessingChange,
}: {
  quotationId: string | null;
  loadCatalog?: boolean;
  onProcessingChange?: (processing: boolean) => void;
  onSaleComplete?: (result: {
    sale: CompletedSale;
    paymentReceipt: PaymentReceipt | null;
    itemNames: Record<string, string>;
    wasQuotation: boolean;
  }) => void;
}) {
  const rules = useBusinessRules();
  const [materials, setMaterials] = useState<POSMaterial[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(loadCatalog);
  const [catalogLoadError, setCatalogLoadError] = useState<string | null>(null);
  const [cart, setCartValue] = useState<CartItem[]>([]);
  const cartRef = useRef<CartItem[]>([]);
  const setCart = (next: CartItem[] | ((previous: CartItem[]) => CartItem[])) => {
    const updated = typeof next === "function" ? next(cartRef.current) : next;
    cartRef.current = updated;
    setCartValue(updated);
  };
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerNameTouched, setCustomerNameTouched] = useState(false);
  const [customerPhoneTouched, setCustomerPhoneTouched] = useState(false);
  const [paymentOption, setPaymentOption] = useState<"FULL" | "DEPOSIT">("FULL");
  const [roofingOrder, setRoofingOrder] = useState<{ product: POSMaterial; lineKey?: string; cuts?: readonly RoofingCut[]; color?: string | null } | null>(null);
  const [panelOrder, setPanelOrderValue] = useState<PanelOrder | null>(null);
  const panelOrderRef = useRef<PanelOrder | null>(null);
  const setPanelOrder = (order: PanelOrder | null) => {
    panelOrderRef.current = order;
    setPanelOrderValue(order);
  };
  const [selectedPaymentMethod, setPaymentMethod] = useState("CASH");
  const acceptedPaymentMethods = rules?.acceptedPaymentMethods ?? [];
  const paymentMethod = acceptedPaymentMethods.find((method) => method === selectedPaymentMethod) ?? acceptedPaymentMethods[0] ?? "";
  const [amountPaid, setAmountPaid] = useState<number | "">("");
  const [fulfillment, setFulfillmentValue] = useState<SaleFulfillment>("PICKUP");
  const [deliveryFee, setDeliveryFee] = useState<number | "">("");
  const setFulfillment = (value: SaleFulfillment) => {
    setFulfillmentValue(value);
    setDeliveryFee(value === "DELIVERY" && rules && rules.defaultDeliveryFee > 0 ? rules.defaultDeliveryFee : "");
  };
  const [isProcessing, setIsProcessing] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [completedSale, setCompletedSale] = useState<CompletedSale | null>(
    null,
  );
  const [receiptItemNames, setReceiptItemNames] = useState<
    Record<string, string>
  >({});
  const [colorPickerProduct, setColorPickerProduct] =
    useState<POSMaterial | null>(null);
  const [pendingColor, setPendingColor] = useState("");
  const [quotationReload, setQuotationReload] = useState(0);
  const [quotationReviewRequired, setQuotationReviewRequired] = useState(false);
  const [catalogReviewNotice, setCatalogReviewNotice] = useState<string | null>(null);
  const [loadedQuotation, setLoadedQuotation] = useState<Quotation | null>(null);
  const [quotationLoadError, setQuotationLoadError] = useState<string | null>(
    null,
  );
  const checkoutInFlightRef = useRef(false);
  const quotationLoadRevisionRef = useRef(0);
  const catalogLoadRevisionRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (checkoutInFlightRef.current) onProcessingChange?.(false);
    };
  }, [onProcessingChange]);
  const pendingRequest = usePendingPosRequest(quotationId ? `quotation:${quotationId}` : "direct-checkout");
  const controlsLocked = isProcessing || Boolean(pendingRequest.pending || pendingRequest.storageError);
  const basketEditsLocked = () => {
    if (checkoutInFlightRef.current || pendingRequest.requestRef.current || pendingRequest.storageError) return true;
    // A remounted basket can receive an event before the recovery effect runs.
    try { return Boolean(pendingRequest.read()); } catch { return true; }
  };

  const isLoadingQuotation = Boolean(
    quotationId &&
      !quotationLoadError &&
      loadedQuotation?.id !== quotationId,
  );
  const quotationCheckoutActive = Boolean(
    quotationId &&
      loadedQuotation &&
      loadedQuotation.id === quotationId &&
      !getQuotationCheckoutBlocker(loadedQuotation) &&
      cart.length > 0,
  );

  useEffect(() => {
    if (!loadCatalog) return;

    const catalogRevision = ++catalogLoadRevisionRef.current;
    let cancelled = false;

    async function fetchMaterials() {
      setIsLoadingCatalog(true);
      setCatalogLoadError(null);
      try {
        const res = await fetch("/api/materials", { cache: "no-store" });
        const result = await readJsonArrayResponse<POSMaterial>(
          res,
          "Failed to load product catalog database",
        );
        if (!cancelled && catalogRevision === catalogLoadRevisionRef.current) {
          if (result.ok) {
            setMaterials(
              result.data.filter(
                (item) =>
                  isActiveMaterial(item.availability) &&
                  canSellMaterialDirectly(item),
              ),
            );
          } else {
            setCatalogLoadError(result.error);
            toast.error(result.error);
          }
        }
      } catch {
        if (!cancelled && catalogRevision === catalogLoadRevisionRef.current) {
          setCatalogLoadError("Failed to load product catalog database");
          toast.error("Failed to load product catalog database");
        }
      } finally {
        if (!cancelled && catalogRevision === catalogLoadRevisionRef.current) setIsLoadingCatalog(false);
      }
    }

    void fetchMaterials();

    return () => {
      cancelled = true;
    };
  }, [loadCatalog]);

  useEffect(() => {
    if (!quotationId) return;

    let cancelled = false;
    const loadRevision = ++quotationLoadRevisionRef.current;

    async function loadQuotation() {
      try {
        const response = await fetch(
          `/api/quotations/${encodeURIComponent(quotationId!)}`,
        );
        const result = await readJsonObjectResponse<Quotation>(
          response,
          "Failed to load quotation",
        );
        if (cancelled || loadRevision !== quotationLoadRevisionRef.current) return;
        if (!result.ok) {
          setCart([]);
          setLoadedQuotation(null);
          setQuotationLoadError(result.error);
          toast.error(result.error);
          return;
        }

        const quotation = result.data;
        setQuotationLoadError(null);
        setLoadedQuotation(quotation);

        const blocker = getQuotationCheckoutBlocker(quotation);
        if (blocker) {
          setCart([]);
          toast.error(blocker);
          return;
        }

        setCustomerName(quotation.clientName);
        setCustomerPhone(quotation.clientPhone ?? "");
        setCustomerNameTouched(false);
        setCustomerPhoneTouched(false);
        setAmountPaid("");
        setFulfillmentValue("PICKUP");
        setDeliveryFee("");
        setPaymentMethod("CASH");
        setCart(quotationToCartItems(quotation));
      } catch {
        if (!cancelled && loadRevision === quotationLoadRevisionRef.current) {
          setCart([]);
          setLoadedQuotation(null);
          setQuotationLoadError("Failed to load quotation");
          toast.error("Failed to load quotation");
        }
      }
    }

    void loadQuotation();

    return () => {
      cancelled = true;
    };
  }, [quotationId, quotationReload]);

  const addToCart = (
    product: POSMaterial,
    selectedColor: string | null = null,
  ) => {
    if (quotationId || basketEditsLocked()) return;
    if (!isActiveMaterial(product.availability)) {
      toast.error("This product is archived and cannot be sold.");
      return;
    }
    if (!canSellMaterialDirectly(product)) {
      toast.error(
        "This product is disabled for direct POS sales.",
      );
      return;
    }
    if (supportsDirectPanelCuts(product)) {
      orderPanels(product);
      return;
    }
    if (supportsRoofingCuts(product)) {
      setRoofingOrder({ product });
      return;
    }
    const colors = product.allowedColors ?? [];
    if (colors.length > 0 && !selectedColor) {
      setPendingColor(colors[0] ?? "");
      setColorPickerProduct(product);
      return;
    }

    const prevCart = cartRef.current;
    const lineKey = cartLineKey(product.id, selectedColor);
    const existingIndex = prevCart.findIndex(
      (item) => cartLineKey(item.material.id, item.selectedColor) === lineKey,
    );
    if (existingIndex > -1 && prevCart[existingIndex].panelCuts) {
      toast.error("Edit panel counts and lengths through the panel order.");
      return;
    }
    const firstProductLine = !prevCart.some((line) => line.material.id === product.id);
    const initialQuantity = firstProductLine ? saleMinimum(product) ?? 1 : 1;
    if (firstProductLine && isStockedMaterial(product.fulfillmentMode) && (product.stockQuantity ?? 0) < initialQuantity) {
      toast.error(`${product.name}: minimum ${initialQuantity}; available stock ${product.stockQuantity ?? 0}.`); return;
    }
    const nextCart = existingIndex > -1
      ? prevCart.map((item, idx) =>
        idx === existingIndex
          ? { ...item, quantity: item.quantity + 1 }
          : item,
      )
      : [
        ...prevCart,
        {
          material: product,
          quantity: initialQuantity,
          customPrice: product.pricePerMeter,
          selectedColor,
        },
      ];
    try { assertDirectPanelBasketLimits(nextCart); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Check basket limits."); return; }
    const stockError = getCartStockError(nextCart);
    if (stockError) { toast.error(stockError); return; }
    const maximumIssue = getCartMinimumIssues(nextCart).find((issue) => issue.code === "ABOVE_SALE_MAXIMUM");
    if (maximumIssue) { toast.error(maximumIssue.message); return; }
    setCart(nextCart);
    toast.success(
      `Added ${formatCartItemName(product.name, selectedColor)} to basket`,
    );
  };

  const confirmColorSelection = () => {
    if (!colorPickerProduct) return;
    if (!pendingColor) {
      toast.error("Select a color before adding this product.");
      return;
    }
    addToCart(colorPickerProduct, pendingColor);
    setColorPickerProduct(null);
    setPendingColor("");
  };

  const setQuantity = (lineKey: string, quantity: number): string | null => {
    if (basketEditsLocked()) return "Wait for the checkout result before changing quantities.";
    if (quotationId) return "Quoted quantities cannot be edited.";
    const error = getCartQuantityError(cartRef.current, lineKey, quantity);
    if (error) return error;
    setCart((prevCart) => prevCart.map((item) =>
      cartLineKey(item.material.id, item.selectedColor) === lineKey
        ? { ...item, quantity }
        : item,
    ));
    return null;
  };

  const removeFromCart = (lineKey: string) => {
    if (quotationId || basketEditsLocked()) return;
    setCart((prevCart) =>
      prevCart.filter(
        (item) => cartLineKey(item.material.id, item.selectedColor) !== lineKey,
      ),
    );
    toast.info("Item removed from basket");
  };

  const clearBasket = () => {
    if (quotationId || basketEditsLocked()) return;
    if (cart.length === 0) return;
    setCart([]);
    setPanelOrder(null);
    setAmountPaid("");
    setFulfillmentValue("PICKUP");
    setDeliveryFee("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerNameTouched(false);
    setCustomerPhoneTouched(false);
    setPaymentOption("FULL");
    toast.info("Basket cleared");
  };

  const merchandiseTotal = useMemo(() => {
    return cart.reduce(
      (sum, item) => sum + getCartLineSubtotal(item),
      0,
    );
  }, [cart]);

  const deliveryAmount =
    fulfillment === "DELIVERY" && typeof deliveryFee === "number"
      ? deliveryFee
      : 0;
  const totalAmount = roundMoney(merchandiseTotal + deliveryAmount);
  const requiresCustomer = fulfillment === "DELIVERY" || paymentOption === "DEPOSIT" || cart.some((item) => item.material.fulfillmentMode === "MADE_TO_ORDER");
  const customerNameError = getCustomerNameError(customerName, requiresCustomer);
  const customerDetailsValid = !customerNameError &&
    (customerPhone.trim() || requiresCustomer ? isValidCustomerPhone(customerPhone) : true);
  const paymentTerms = quotationCheckoutActive ? resolvePaymentTerms(loadedQuotation?.paymentTermsSnapshot) : rules ?? resolvePaymentTerms(null);
  const initialPaymentActive = quotationCheckoutActive || paymentOption === "DEPOSIT";
  const checkoutAmountPaid = resolveCheckoutAmountPaid({
    invoiceTotal: totalAmount,
    paymentMethod,
    paymentOption,
    amountPaid,
  });
  const insufficientFullCash = cart.length > 0 && paymentOption === "FULL" && paymentMethod === "CASH" &&
    (amountPaid === "" || !Number.isFinite(amountPaid) || roundMoney(amountPaid) <= 0 || roundMoney(amountPaid) < totalAmount);

  const changeDue = useMemo(() => {
    const change = Number(amountPaid) - totalAmount;
    return change > 0 ? change : 0;
  }, [amountPaid, totalAmount]);

  const quotationPaymentPreview = useMemo(() => {
    if (!initialPaymentActive) return null;
    return previewQuotationInitialPayment({
      invoiceTotal: totalAmount,
      paymentMethod,
      amountPaid: checkoutAmountPaid,
      paymentTerms,
      paymentOption,
    });
  }, [checkoutAmountPaid, paymentMethod, initialPaymentActive, totalAmount, paymentTerms, paymentOption]);

  const refreshCatalog = async (reconcileCart = false) => {
    if (!loadCatalog) return;
    const catalogRevision = ++catalogLoadRevisionRef.current;
    try {
      const updatedRes = await fetch("/api/materials", { cache: "no-store" });
      const updatedResult = await readJsonArrayResponse<POSMaterial>(
        updatedRes,
        "Failed to refresh product catalog",
      );
      if (!mountedRef.current || catalogRevision !== catalogLoadRevisionRef.current) return;
      if (updatedResult.ok) {
        setCatalogLoadError(null);
        setMaterials(
          updatedResult.data.filter(
            (item) =>
              isActiveMaterial(item.availability) &&
              canSellMaterialDirectly(item),
          ),
        );
        if (!reconcileCart && !quotationId) {
          const latest = new Map(updatedResult.data.map((item) => [item.id, item]));
          setCart((previous) => previous.map((line) => {
            const minimum = latest.get(line.material.id)?.minimumSaleQuantity;
            const maximum = latest.get(line.material.id)?.maximumSaleQuantity;
            return minimum === line.material.minimumSaleQuantity && maximum === line.material.maximumSaleQuantity ? line : { ...line, material: { ...line.material, minimumSaleQuantity: minimum, maximumSaleQuantity: maximum } };
          }));
        }
        if (reconcileCart) {
          const latest = new Map(updatedResult.data.map((item) => [item.id, item]));
          setCart((previous) => previous.filter((item) => {
            const material = latest.get(item.material.id);
            if (material && material.unitType !== item.material.unitType) {
              setCatalogReviewNotice("Products whose units changed were removed. Re-add them and enter quantities in the current unit.");
              return false;
            }
            return true;
          }).map((item) => {
            const material = latest.get(item.material.id);
            return material ? { ...item, material, customPrice: material.pricePerMeter } : item;
          }));
        }
      } else {
        toast.error(updatedResult.error);
      }
    } finally {
      if (mountedRef.current && catalogRevision === catalogLoadRevisionRef.current) setIsLoadingCatalog(false);
    }
  };

  useScreenRefresh(async () => {
    if (controlsLocked) throw new Error("Checkout is still processing.");
    await refreshCatalog();
    if (!quotationId || !loadedQuotation) return;
    const revision = ++quotationLoadRevisionRef.current;
    const response = await fetch(`/api/quotations/${encodeURIComponent(quotationId)}`, { cache: "no-store" });
    const result = await readJsonObjectResponse<Quotation>(response, "Failed to refresh quotation");
    if (!mountedRef.current || revision !== quotationLoadRevisionRef.current) return;
    if (!result.ok) throw new Error(result.error);
    // Keep customer/payment inputs. Quotation lines are server-owned and must
    // show the updated quote for review before checkout.
    if (JSON.stringify(result.data) !== JSON.stringify(loadedQuotation)) {
      setCart(quotationToCartItems(result.data));
      setQuotationReviewRequired(true);
    }
    setLoadedQuotation(result.data);
    setQuotationLoadError(null);
  });

  const handleCheckout = async () => {
    if (checkoutInFlightRef.current || isProcessing) return;
    let saved;
    try { saved = pendingRequest.read(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Payment recovery is unavailable."); return; }
    if (!saved) {
      if (quotationId && (quotationReviewRequired || !quotationCheckoutActive)) {
        toast.error(loadedQuotation ? getQuotationCheckoutBlocker(loadedQuotation) ?? "Review the updated quotation before checkout." : "Reload the quotation before checkout.");
        return;
      }
      if (!rules || !paymentMethod) { toast.error("Payment settings are unavailable. Refresh the page before checkout."); return; }
      const minimumError = getCartMinimumIssues(cart)[0]?.message;
      if (minimumError) { toast.error(minimumError); return; }
      if (cart.length === 0) {
        toast.error("Add items before checkout");
        return;
      }
      setCustomerNameTouched(true);
      setCustomerPhoneTouched(true);
      if (customerNameError) { toast.error(customerNameError); return; }
      if (customerPhone.trim() && !isValidCustomerPhone(customerPhone)) { toast.error(CUSTOMER_MOBILE_ERROR); return; }
      if (!customerDetailsValid) { toast.error(`Deliveries, downpayments, and supplier orders require a customer name and mobile number. ${CUSTOMER_MOBILE_ERROR}`); return; }
      if (
        fulfillment === "DELIVERY" &&
        !(typeof deliveryFee === "number" && deliveryFee > 0)
      ) {
        toast.error("Enter a delivery fee before finalizing this sale.");
        return;
      }

      if (initialPaymentActive) {
        const preview =
          quotationPaymentPreview ??
          previewQuotationInitialPayment({
            invoiceTotal: totalAmount,
            paymentMethod,
            amountPaid: checkoutAmountPaid,
            paymentTerms,
            paymentOption,
          });
        if (preview.missingAmount || preview.invalidAmount) {
          toast.error("Enter the amount being collected.");
          return;
        }
        if (preview.exceedsBalance) {
          toast.error(
            "GCash and bank transfer cannot exceed the remaining balance.",
          );
          return;
        }
        if (preview.belowMinimum) {
          toast.error(
            paymentOption === "FULL"
              ? `Full payment must cover the invoice total (${formatCurrency(totalAmount)}).`
              : `Initial payment must be at least ${paymentTerms.initialPaymentPercent}% of the invoice total (${formatCurrency(preview.minimumInitialPayment)}).`,
          );
          return;
        }
      } else if (insufficientFullCash) {
        toast.error("Cash received must cover the total");
        return;
      }
    }

    checkoutInFlightRef.current = true;
    setIsProcessing(true);
    onProcessingChange?.(true);
    try {
      // Saved bodies (including pre-panel scalar requests) must bypass new payload validation.
      let request = saved;
      if (!request) {
        const payload = buildSaleCheckoutPayload({
          quotationCheckoutActive,
          quotationId,
          expectedUpdatedAt: loadedQuotation?.updatedAt,
          paymentMethod,
          amountPaid: checkoutAmountPaid,
          fulfillment,
          deliveryFee,
          customerName,
          customerPhone,
          paymentOption,
          cart,
        });
        const idempotencyKey = createPosCheckoutIdempotencyKey();
        request = {
          idempotencyKey,
          body: JSON.stringify({ ...payload, idempotencyKey }),
          summary: { customerName: customerName.trim() || DEFAULT_CUSTOMER_NAME, paymentMethod, amount: totalAmount },
        };
        pendingRequest.save(request);
      }

      const res = await fetch("/api/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: request.body,
      });
      const result = await readJsonObjectResponse<CompletedSale>(
        res,
        "Backend validation declined sale processing sequence",
      );

      if (result.ok) {
        // Recovery can finish before the quotation's initial GET. Keep that
        // older response from refilling a basket we have just completed.
        quotationLoadRevisionRef.current += 1;
        const saleRecord = result.data;
        const wasQuotation = Boolean(saleRecord.quotationId);
        const initialPayment = saleRecord.payments?.find((payment) => payment.sequence === 1);
        const needsPaymentReceipt = wasQuotation || initialPaymentActive || (saleRecord.remainingBalance ?? 0) > 0 ||
          (initialPayment !== undefined && initialPayment.amountApplied < saleRecord.totalAmount) || (saleRecord.payments?.length ?? 0) > 1;
        const paymentReceipt = needsPaymentReceipt ? toPaymentReceiptFromCompletedSale(saleRecord) : null;

        if (needsPaymentReceipt && !paymentReceipt) {
          toast.error("Sale recovered, but its initial payment receipt is unavailable. Open invoice history for the current balance.");
        }
        toast.success(
          wasQuotation
            ? "Initial payment recorded."
            : "Sale completed",
        );

        const namesById = Object.fromEntries(
          saleRecord.items.map((item) => [
            cartLineKey(item.materialId, item.selectedColor),
            formatCartItemName(item.nameSnapshot ?? "Purchased item", item.selectedColor),
          ]),
        );
        setReceiptItemNames(namesById);
        setCompletedSale(saleRecord);
        setShowReceipt(true);

        setCart([]);
        setPanelOrder(null);
        setAmountPaid("");
        setFulfillmentValue("PICKUP");
        setDeliveryFee("");
        setCustomerName("");
        setCustomerPhone("");
        setCustomerNameTouched(false);
        setCustomerPhoneTouched(false);
        setPaymentOption("FULL");
        pendingRequest.clear(request.idempotencyKey);
        setLoadedQuotation(null);
        setQuotationLoadError(null);

        if (mountedRef.current) onSaleComplete?.({
          sale: saleRecord,
          paymentReceipt,
          itemNames: namesById,
          wasQuotation,
        });

        try { await refreshCatalog(); } catch { toast.error("Sale recorded. Refresh the page to reload the product catalog."); }
      } else {
        if (isDefinitivePosRejection(result.status)) {
          pendingRequest.clear(request.idempotencyKey);
          if (quotationId && ["QUOTATION_CHANGED", "CHECKOUT_RELOAD_REQUIRED", "QUOTATION_ALREADY_CONVERTED", "QUOTATION_NOT_APPROVED", "QUOTATION_ACCEPTANCE_REQUIRED", "QUOTATION_ARCHIVED", "QUOTATION_EXPIRED", "QUOTATION_UNIT_MISMATCH", "INVALID_QUOTED_QUANTITY", "BELOW_SALE_MINIMUM", "ABOVE_SALE_MAXIMUM"].includes(result.code ?? "")) {
            setQuotationReviewRequired(true);
            setAmountPaid("");
            setCustomerPhone("");
            setCustomerName("");
            setCart([]);
            setLoadedQuotation(null);
            setQuotationLoadError(null);
            setQuotationReload((revision) => revision + 1);
          }
          if (result.code === "PRICE_CHANGED" || result.code === "INSUFFICIENT_STOCK" || result.code === "MATERIAL_UNIT_CHANGED" || result.code === "BELOW_SALE_MINIMUM" || result.code === "ABOVE_SALE_MAXIMUM" || (!quotationId && result.code === "CHECKOUT_RELOAD_REQUIRED")) {
            try { await refreshCatalog(result.code !== "BELOW_SALE_MINIMUM" && result.code !== "ABOVE_SALE_MAXIMUM"); } catch { toast.error("Refresh the page to load current catalog prices and stock."); }
          }
        }
        toast.error(result.error);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Checkout response unavailable. Recover the pending sale before starting another.");
    } finally {
      checkoutInFlightRef.current = false;
      setIsProcessing(false);
      if (mountedRef.current) onProcessingChange?.(false);
    }
  };

  const editSheets = (lineKey: string) => {
    if (basketEditsLocked()) return;
    const item = cart.find((line) => cartLineKey(line.material.id, line.selectedColor) === lineKey);
    if (item?.roofingCuts) setRoofingOrder({ product: item.material, cuts: item.roofingCuts, color: item.selectedColor, lineKey });
  };
  const saveSheets = (cuts: readonly RoofingCut[], color: string | null) => {
    if (basketEditsLocked()) return;
    if (!roofingOrder) return;
    const { product, lineKey } = roofingOrder;
    try {
      const next = upsertRoofingCartLine(cartRef.current, product, cuts, color, lineKey);
      const stockError = getCartStockError(next);
      if (stockError) { toast.error(stockError); return; }
      setCart(next);
      setRoofingOrder(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Check the sheet order.");
    }
  };

  const orderPanels = (product: POSMaterial) => {
    if (quotationId || basketEditsLocked()) return;
    if (!isActiveMaterial(product.availability) || !canSellMaterialDirectly(product) || !supportsDirectPanelCuts(product)) {
      toast.error("This product is unavailable for direct panel orders.");
      return;
    }
    // Switching products starts a fresh entry; it never carries another product's groups.
    setPanelOrder({ product });
  };
  const editPanels = (lineKey: string) => {
    if (quotationId || basketEditsLocked()) return;
    const item = cartRef.current.find((line) => cartLineKey(line.material.id, line.selectedColor) === lineKey);
    if (item?.panelCuts) setPanelOrder({ product: item.material, cuts: item.panelCuts, color: item.selectedColor, lineKey });
  };
  const closePanels = () => {
    if (basketEditsLocked()) return;
    setPanelOrder(null);
  };
  const savePanels = (cuts: readonly PanelCut[], color: string | null): string | null => {
    if (quotationId || basketEditsLocked()) return "Panel changes are locked. Resolve the pending checkout before editing.";
    if (!panelOrderRef.current) return "Open a panel order before saving.";
    const { product, lineKey } = panelOrderRef.current;
    try {
      setCart(upsertPanelCartLine(cartRef.current, product, cuts, color, lineKey));
      setPanelOrder(null);
      return null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Check the panel order.";
      toast.error(message);
      return message;
    }
  };

  return {
    minimumQuantityIssues: getCartMinimumIssues(cart),
    quotationReviewRequired,
    acknowledgeQuotationReview: () => { if (!isLoadingQuotation && loadedQuotation && !getQuotationCheckoutBlocker(loadedQuotation)) setQuotationReviewRequired(false); },
    quotationBlocker: loadedQuotation ? getQuotationCheckoutBlocker(loadedQuotation) : quotationLoadError,
    catalogReviewNotice,
    controlsLocked,
    pendingCheckout: pendingRequest.pending,
    recoveryStorageError: pendingRequest.storageError,
    insufficientFullCash,
    acceptedPaymentMethods,
    paymentSettingsAvailable: Boolean(rules),
    paymentTerms,
    initialPaymentActive,
    customerPhone, setCustomerPhone, paymentOption, setPaymentOption, requiresCustomer, customerDetailsValid,
    customerNameError, customerNameTouched, setCustomerNameTouched, customerPhoneTouched, setCustomerPhoneTouched,
    roofingOrder, setRoofingOrder, editSheets, saveSheets,
    panelOrder, orderPanels, editPanels, closePanels, savePanels,
    materials,
    isLoadingCatalog,
    catalogLoadError,
    cart,
    customerName,
    setCustomerName,
    paymentMethod,
    setPaymentMethod,
    amountPaid,
    setAmountPaid,
    fulfillment,
    setFulfillment,
    deliveryFee,
    setDeliveryFee,
    isProcessing,
    showReceipt,
    setShowReceipt,
    completedSale,
    receiptItemNames,
    colorPickerProduct,
    setColorPickerProduct,
    pendingColor,
    setPendingColor,
    loadedQuotation,
    quotationLoadError,
    isLoadingQuotation,
    quotationCheckoutActive,
    quotationId,
    addToCart,
    confirmColorSelection,
    setQuantity,
    removeFromCart,
    clearBasket,
    merchandiseTotal,
    deliveryAmount,
    totalAmount,
    changeDue,
    quotationPaymentPreview,
    handleCheckout,
  };
}

export type PosCheckoutSession = ReturnType<typeof usePosCheckout>;
