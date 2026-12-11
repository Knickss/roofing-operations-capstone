"use client";
import { RoofSheetDetails, RoofSheetQuantity } from "@/components/roof-sheet-requirement";
import { SaleItemDetails, SaleItemQuantity } from "./sale-item-order";
import { formatBillingUnit, formatRoofingMeters } from "@/lib/roof-sheet-requirements";
import { saleQuantityHint } from "@/lib/catalog/sale-minimum";

import Link from "next/link";
import { ShoppingCart, Trash2 } from "lucide-react";
import { BasketQuantityControl } from "@/components/pos/basket-quantity-control";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/length-input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency, formatDateShort, formatEstimatorDecimal } from "@/lib/formatters";
import { cartLineKey, formatCartItemName, getCartLineSubtotal } from "@/lib/pos/cart";
import type { PosCheckoutSession } from "@/components/pos/use-pos-checkout";
import { formatSalePaymentMethod } from "@/lib/sales/types";
import { CUSTOMER_MOBILE_ERROR, DEFAULT_CUSTOMER_NAME, MAX_CUSTOMER_NAME_LENGTH, isValidCustomerPhone } from "@/lib/sales/checkout";

export function CheckoutBasket({
  checkout,
  emptyDescription,
  clearHref,
}: {
  checkout: PosCheckoutSession;
  emptyDescription: string;
  clearHref?: string;
}) {
  const {
    acceptedPaymentMethods,
    paymentSettingsAvailable,
    paymentTerms,
    cart,
    quotationId,
    quotationCheckoutActive,
    customerName,
    setCustomerName,
    customerNameError,
    customerNameTouched,
    setCustomerNameTouched,
    customerPhoneTouched,
    setCustomerPhoneTouched,
    paymentMethod,
    setPaymentMethod,
    amountPaid,
    setAmountPaid,
    fulfillment,
    setFulfillment,
    deliveryFee,
    setDeliveryFee,
    isProcessing,
    controlsLocked,
    pendingCheckout,
    recoveryStorageError,
    insufficientFullCash,
    merchandiseTotal,
    deliveryAmount,
    totalAmount,
    changeDue,
    quotationPaymentPreview,
    setQuantity,
    removeFromCart,
    clearBasket,
    handleCheckout,
  } = checkout;
  const { initialPaymentActive, paymentOption, setPaymentOption, customerPhone, setCustomerPhone, requiresCustomer, customerDetailsValid, editSheets, editPanels } = checkout;
  const invalidCustomerName = Boolean(customerNameError) && (customerNameTouched || quotationCheckoutActive);
  const invalidCustomerPhone = (Boolean(customerPhone.trim()) || (requiresCustomer && customerPhoneTouched)) && !isValidCustomerPhone(customerPhone);
  const minimumPaymentMessage = `Enter at least ${formatCurrency(quotationPaymentPreview?.minimumInitialPayment ?? 0)} (${paymentOption === "FULL" ? 100 : paymentTerms.initialPaymentPercent}% of the invoice total).`;
  const cashRequirementMessage = `Enter cash received covering ${formatCurrency(totalAmount)} before finalizing the sale.`;
  const amountError = cart.length === 0 || amountPaid === "" ? null
    : insufficientFullCash ? cashRequirementMessage
    : initialPaymentActive && quotationPaymentPreview?.invalidAmount ? "Enter an amount greater than zero."
    : initialPaymentActive && quotationPaymentPreview?.belowMinimum ? minimumPaymentMessage
    : initialPaymentActive && quotationPaymentPreview?.exceedsBalance ? "GCash and bank transfer cannot exceed the remaining balance."
    : null;
  const amountHelp = cart.length > 0 && amountPaid === ""
    ? paymentOption === "FULL" && paymentMethod === "CASH" ? cashRequirementMessage : minimumPaymentMessage
    : null;

  return (
    <aside data-checkout-basket aria-label="Customer basket" className="min-w-0 [&_:is(a,button,input,[tabindex])]:scroll-mt-20 lg:[@media(min-height:40rem)]:sticky lg:[@media(min-height:40rem)]:top-24">
      {/* Short or narrow viewports keep the entire basket in the page's scroll flow. */}
      <Card className="flex min-h-0 flex-col gap-0 overflow-hidden border-0 py-0 shadow-sm ring-line lg:[@media(min-height:40rem)]:max-h-[calc(100dvh-var(--checkout-basket-offset,13rem))]">
        <div className="shrink-0 bg-summary px-4 py-4 text-summary-foreground">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-summary-muted">
                <ShoppingCart className="size-4" />
                Customer basket
              </p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(pendingCheckout?.summary.amount ?? totalAmount)}
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <p className="text-xs tabular-nums text-summary-muted">
                {cart.length} item{cart.length === 1 ? "" : "s"}
              </p>
              {clearHref && quotationId ? (
                <Button
                  asChild={!controlsLocked}
                  disabled={controlsLocked}
                  variant="outline"
                  size="sm"
                  className="h-7 border-summary-line bg-transparent px-2.5 text-xs text-summary-foreground hover:bg-summary-hover hover:text-summary-foreground"
                >
                  {controlsLocked ? "Clear" : <Link href={clearHref}>Clear</Link>}
                </Button>
              ) : cart.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 border-summary-line bg-transparent px-2.5 text-xs text-summary-foreground hover:bg-summary-hover hover:text-summary-foreground"
                  onClick={clearBasket}
                  disabled={controlsLocked}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <CardContent
          role="region"
          aria-label="Basket details"
          tabIndex={0}
          className="relative min-h-0 flex-1 scroll-py-2 p-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none lg:[@media(min-height:40rem)]:overflow-y-auto lg:[@media(min-height:40rem)]:[scrollbar-gutter:stable]"
        >
          <fieldset disabled={controlsLocked} className="min-w-0">
          {cart.length > 0 ? (
            <div
              role="region"
              aria-label="Basket items"
              className="divide-y divide-line-subtle"
            >
              {cart.map((item) => {
                const orderItem = { ...item, materialId: item.material.id, unitTypeSnapshot: item.material.unitType };
                const lineKey = cartLineKey(
                  item.material.id,
                  item.selectedColor,
                );
                return (
                  <div
                    key={item.quotationItemId ?? lineKey}
                    className="space-y-1.5 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 text-sm leading-5 font-semibold break-words text-ink">
                          {formatCartItemName(
                            item.material.name,
                            item.selectedColor,
                          )}
                        </p>
                        <p className="shrink-0 text-sm leading-5 font-semibold tabular-nums text-ink-strong">
                          <span className="sr-only">Line total: </span>
                          {formatCurrency(getCartLineSubtotal(item))}
                        </p>
                      </div>
                      {quotationCheckoutActive ? <p className="mt-0.5 break-words text-xs text-ink-muted">
                        {[item.material.sku ? `SKU ${item.material.sku}` : null, item.selectedColor ? `Color ${item.selectedColor}` : null].filter(Boolean).join(" · ")}
                      </p> : null}
                      {saleQuantityHint(item.material) ? <p className="text-xs text-ink-muted">{quotationCheckoutActive ? "At acceptance: " : ""}{saleQuantityHint(item.material)}</p> : null}
                      {!quotationCheckoutActive && checkout.minimumQuantityIssues?.filter((issue) => issue.materialId === item.material.id).map((issue) => <p key={issue.materialId} role="alert" className="text-xs text-danger-strong">{issue.message}</p>)}
                      {quotationCheckoutActive || item.panelCuts ? <SaleItemDetails item={orderItem} /> : <RoofSheetDetails requirement={item.roofSheetRequirement} quantity={item.quantity} />}
                      {item.panelCuts && !quotationCheckoutActive ? <SaleItemQuantity item={orderItem} /> : null}
                      {item.roofingCuts && !quotationCheckoutActive ? (
                        <RoofSheetQuantity requirement={item.roofSheetRequirement} quantity={item.quantity} unit={item.material.unitType} />
                      ) : null}
                      {item.material.fulfillmentMode === "MADE_TO_ORDER" ? <p className="mt-1 text-xs text-info-strong">Supplier-order</p> : null}
                      {item.roofingCuts || item.panelCuts || quotationCheckoutActive ? <p className="mt-1 flex flex-wrap gap-x-1 text-xs leading-5 tabular-nums text-ink-muted">
                        <span className="whitespace-nowrap">{formatCurrency(item.customPrice)} / {formatBillingUnit(item.material.unitType)}</span>
                        <span className="whitespace-nowrap">× {item.roofingCuts ? formatRoofingMeters(item.quantity) : formatEstimatorDecimal(item.quantity)} {formatBillingUnit(item.material.unitType, item.quantity)}</span>
                      </p> : null}
                    </div>

                    {!item.roofingCuts && !item.panelCuts && !quotationCheckoutActive ? (
                      <BasketQuantityControl
                        item={item}
                        onQuantityChange={(quantity) => setQuantity(lineKey, quantity)}
                        onRemove={() => removeFromCart(lineKey)}
                        disabled={controlsLocked}
                      />
                    ) : (
                      <div className="flex items-center justify-between gap-3">
                        {quotationCheckoutActive ? (
                          <div className="min-w-0 text-sm text-ink-body">
                            <SaleItemQuantity item={orderItem} />
                          </div>
                        ) : (
                          <div className="flex shrink-0 items-center gap-1">
                            {item.roofingCuts ? <Button size="sm" variant="outline" className="h-8" disabled={controlsLocked} onClick={() => editSheets(lineKey)}>Edit sheets</Button> : null}
                            {item.panelCuts ? <Button size="sm" variant="outline" className="h-8" disabled={controlsLocked} onClick={() => editPanels(lineKey)}>Edit panels</Button> : null}
                            <Button size="icon" variant="ghost" className="size-8 text-ink-muted hover:bg-danger-soft hover:text-danger" disabled={controlsLocked} aria-label={item.panelCuts ? "Remove panels from basket" : "Remove roofing from basket"} onClick={() => removeFromCart(lineKey)}><Trash2 className="size-4" /></Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-6 py-8 text-center">
              <p className="text-sm font-semibold text-ink">
                Basket is empty
              </p>
              <p className="mt-1 text-sm text-ink-muted">{emptyDescription}</p>
            </div>
          )}

          <div className="space-y-4 border-t border-line-subtle bg-surface-subtle/40 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="customerName" className="text-xs text-ink-label">
                Customer name{requiresCustomer ? " (required)" : ""}
              </Label>
              <Input
                id="customerName"
                className="h-8 border-control bg-surface"
                value={customerName}
                placeholder={requiresCustomer ? undefined : DEFAULT_CUSTOMER_NAME}
                maxLength={MAX_CUSTOMER_NAME_LENGTH}
                required={requiresCustomer}
                aria-invalid={invalidCustomerName}
                aria-describedby={invalidCustomerName ? "customerName-error" : undefined}
                onChange={(event) => setCustomerName(event.target.value)}
                onBlur={() => setCustomerNameTouched(true)}
                disabled={quotationCheckoutActive}
              />
              {invalidCustomerName ? <p id="customerName-error" className="text-xs text-danger">{customerNameError}</p> : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="customerPhone" className="text-xs text-ink-label">Mobile number{requiresCustomer ? " (required)" : ""}</Label>
              <Input id="customerPhone" type="tel" inputMode="numeric" maxLength={11} pattern="09[0-9]{9}" required={requiresCustomer} value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} onBlur={() => setCustomerPhoneTouched(true)} aria-invalid={invalidCustomerPhone} aria-describedby={quotationCheckoutActive ? "customerPhone-help customerPhone-sale-help" : "customerPhone-help"} className="h-8 border-control bg-surface" />
              <p id="customerPhone-help" className={invalidCustomerPhone ? "text-xs text-danger" : "text-xs text-ink-muted"}>
                {invalidCustomerPhone ? CUSTOMER_MOBILE_ERROR : "11 digits starting with 09."}
              </p>
              {quotationCheckoutActive ? <p id="customerPhone-sale-help" className="text-xs text-ink-muted">Changes apply to this sale only.</p> : null}
              {requiresCustomer ? <p className="text-xs text-ink-muted">Deliveries, downpayments, and supplier orders require a customer name and mobile number.</p> : null}
            </div>
            <div className="space-y-1.5">
              <p id="payment-option-label" className="text-xs text-ink-label">Payment option</p>
              <SegmentedControl
                aria-label="Payment option"
                className="w-full [&>button]:flex-1"
                disabled={controlsLocked}
                value={paymentOption}
                options={[{ value: "FULL", label: "Pay in full" }, { value: "DEPOSIT", label: "Downpayment" }]}
                onValueChange={(value) => { setPaymentOption(value); setAmountPaid(""); }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="paymentMethod" className="text-xs text-ink-label">
                Payment method
              </Label>
              <Select value={paymentMethod} onValueChange={setPaymentMethod} disabled={controlsLocked}>
                <SelectTrigger
                  id="paymentMethod"
                  className="h-8 w-full border-control bg-surface"
                >
                  <SelectValue placeholder="Select method" />
                </SelectTrigger>
                <SelectContent>
                  {acceptedPaymentMethods.map((method) => <SelectItem key={method} value={method}>{formatSalePaymentMethod(method)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs text-ink-label" id="fulfillment-label">
                Fulfillment
              </p>
              <SegmentedControl
                aria-label="Fulfillment"
                className="w-full [&>button]:flex-1"
                value={fulfillment}
                disabled={controlsLocked}
                options={[{ value: "PICKUP", label: "Store pickup" }, { value: "DELIVERY", label: "Delivery" }]}
                onValueChange={(value) => {
                  setFulfillment(value);
                  if (value === "PICKUP") setDeliveryFee("");
                }}
              />
              {fulfillment === "PICKUP" ? <p className="text-xs text-ink-muted">Take items now or collect them later.</p> : null}
            </div>

            {fulfillment === "DELIVERY" ? (
              <div className="space-y-1.5">
                <Label htmlFor="deliveryFee" className="text-xs text-ink-label">
                  Delivery fee
                </Label>
                <NumberInput
                  id="deliveryFee"
                  numberLabel="delivery fee"
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                  className="h-8 border-control bg-surface"
                  value={deliveryFee}
                  onValueChange={(value) =>
                    setDeliveryFee(
                      value === ""
                        ? ""
                        : Number(value),
                    )
                  }
                />
              </div>
            ) : null}

            {paymentOption === "DEPOSIT" || paymentMethod === "CASH" ? (
              <div className="space-y-1.5">
                <Label htmlFor="amountPaid" className="text-xs text-ink-label">
                  {initialPaymentActive && paymentMethod !== "CASH"
                    ? "Amount collected"
                    : "Cash received"}
                </Label>
                <NumberInput
                  id="amountPaid"
                  numberLabel="amount paid"
                  min={
                    initialPaymentActive
                      ? quotationPaymentPreview?.minimumInitialPayment
                      : undefined
                  }
                  step="0.01"
                  placeholder="0.00"
                  className="h-8 border-control bg-surface"
                  value={amountPaid}
                  aria-invalid={Boolean(amountError)}
                  aria-describedby={amountError ? "amountPaid-error" : amountHelp ? "amountPaid-help" : undefined}
                  onValueChange={(value) =>
                    setAmountPaid(
                      value === ""
                        ? ""
                        : Number(value),
                    )
                  }
                />
                {amountError ? <p id="amountPaid-error" className="text-xs text-danger">{amountError}</p> : null}
                {amountHelp ? <p id="amountPaid-help" className="text-xs text-ink-muted">{amountHelp}</p> : null}
              </div>
            ) : null}

            <div className="space-y-1.5 border-t border-line pt-3 text-xs">
              <div className="flex justify-between text-ink-body">
                <span>Subtotal</span>
                <span className="tabular-nums">
                  {formatCurrency(merchandiseTotal)}
                </span>
              </div>
              {fulfillment === "DELIVERY" ? (
                <div className="flex justify-between text-ink-body">
                  <span>Delivery fee</span>
                  <span className="tabular-nums">
                    {formatCurrency(deliveryAmount)}
                  </span>
                </div>
              ) : null}
              {initialPaymentActive && quotationPaymentPreview ? (
                <>
                  <div className="flex justify-between text-ink-body">
                    <span>{paymentOption === "FULL" ? "Full payment required" : "Minimum initial payment"}</span>
                    <span className="tabular-nums">
                      {formatCurrency(
                        quotationPaymentPreview.minimumInitialPayment,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-ink-body">
                    <span>Amount applied</span>
                    <span className="tabular-nums">
                      {formatCurrency(quotationPaymentPreview.amountApplied)}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between text-ink-body">
                    <span>Amount collected</span>
                    <span className="tabular-nums">
                      {formatCurrency(paymentMethod === "CASH" ? Math.min(Number(amountPaid) || 0, totalAmount) : totalAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between text-ink-body">
                    <span>Remaining balance</span>
                    <span className="tabular-nums">
                      {formatCurrency(paymentMethod === "CASH" ? Math.max(totalAmount - (Number(amountPaid) || 0), 0) : 0)}
                    </span>
                  </div>
                </>
              )}
              {paymentMethod === "CASH" && (
                <div className="flex justify-between text-ink-body">
                  <span>Change due</span>
                  <span className="tabular-nums text-ink-strong">
                    {formatCurrency(
                      quotationPaymentPreview?.changeDue ?? changeDue,
                    )}
                  </span>
                </div>
              )}
              {initialPaymentActive && quotationPaymentPreview ? (
                <>
                  <div className="flex justify-between text-ink-body">
                    <span>Remaining balance</span>
                    <span className="tabular-nums">
                      {formatCurrency(
                        quotationPaymentPreview.remainingBalance,
                      )}
                    </span>
                  </div>
                  {quotationPaymentPreview.remainingBalance > 0 ? (
                    <>
                      <div className="flex justify-between text-ink-body">
                        <span>Balance due</span>
                        <span className="tabular-nums">
                          {formatDateShort(
                            quotationPaymentPreview.paymentDueAt,
                          )}
                        </span>
                      </div>
                      <p className="pt-1 text-ink-muted">
                        Balance is due {paymentTerms.balanceDueDays} days after the initial payment.
                      </p>
                    </>
                  ) : (
                    <p className="pt-1 text-ink-muted">
                      This payment settles the invoice.
                    </p>
                  )}
                </>
              ) : null}
            </div>
          </div>
          </fieldset>
          <div className="space-y-3 px-4 empty:hidden [&:not(:empty)]:pb-4">
            {cart.length > 0 && !pendingCheckout && (paymentMethod === "GCASH" || paymentMethod === "BANK_TRANSFER") ? (
              <p className="text-xs text-ink-muted">
                {paymentOption === "FULL"
                  ? `Confirm receipt of ${formatCurrency(totalAmount)} before finalizing the sale.`
                  : typeof amountPaid === "number" && Number.isFinite(amountPaid) && amountPaid > 0
                    ? `Confirm receipt of ${formatCurrency(amountPaid)} before recording the downpayment.`
                    : "Confirm the payment was received before recording it."}
              </p>
            ) : null}
            {checkout.quotationBlocker ? <p role="alert" className="text-xs text-danger">{checkout.quotationBlocker}</p> : null}
            {checkout.catalogReviewNotice ? <p role="alert" className="text-xs text-danger">{checkout.catalogReviewNotice}</p> : null}
            {checkout.quotationReviewRequired ? <div role="alert" className="space-y-2 text-xs text-ink-body">
              <p>This quotation changed. Review the updated customer, items, and total before entering a new payment.</p>
              <Button variant="outline" className="w-full" onClick={checkout.acknowledgeQuotationReview} disabled={checkout.isLoadingQuotation || Boolean(checkout.quotationBlocker)}>Review updated quotation</Button>
            </div> : null}
            {!paymentSettingsAvailable ? <p role="alert" className="text-xs text-danger">Payment settings are unavailable. Refresh before checkout.</p> : null}
            {recoveryStorageError ? <p role="alert" className="text-xs text-danger">{recoveryStorageError}</p> : null}
            {pendingCheckout && !isProcessing ? <p role="alert" className="text-xs text-ink-body">A checkout for {pendingCheckout.summary.customerName} may already have saved. Recover its result before starting another sale.</p> : null}
          </div>
        </CardContent>

        <div className="shrink-0 space-y-3 border-t border-line bg-surface p-4">
          <div className="flex justify-between text-sm font-semibold text-ink-strong">
            <span>{quotationCheckoutActive ? "Invoice total" : "Total"}</span>
            <span className="tabular-nums text-brand-text">
              {formatCurrency(pendingCheckout?.summary.amount ?? totalAmount)}
            </span>
          </div>
          <Button
            variant="brand" className="h-10 w-full shadow-sm"
            onClick={handleCheckout}
            disabled={
              (!checkout.pendingCheckout && (checkout.minimumQuantityIssues?.length ?? 0) > 0) ||
              isProcessing || Boolean(recoveryStorageError) || (!pendingCheckout && (!paymentSettingsAvailable || checkout.quotationReviewRequired || insufficientFullCash ||
              !customerDetailsValid ||
              cart.length === 0 ||
              Boolean(quotationId && !quotationCheckoutActive) ||
              (fulfillment === "DELIVERY" &&
                !(typeof deliveryFee === "number" && deliveryFee > 0)) ||
              Boolean(
                initialPaymentActive &&
                  quotationPaymentPreview &&
                  (quotationPaymentPreview.missingAmount ||
                    quotationPaymentPreview.invalidAmount ||
                    quotationPaymentPreview.belowMinimum ||
                    quotationPaymentPreview.exceedsBalance),
              )))
            }
          >
            {isProcessing
              ? quotationCheckoutActive
                ? "Recording payment..."
                : "Processing sale..."
              : pendingCheckout
                ? "Recover sale"
              : quotationCheckoutActive
                ? "Collect payment"
                : "Finalize sale"}
          </Button>
        </div>
      </Card>
    </aside>
  );
}
