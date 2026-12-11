import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BusinessRulesProvider } from "../components/business-rules-provider";
import { DEFAULT_BUSINESS_RULES } from "../lib/business-settings/rules";
import { usePosCheckout } from "../components/pos/use-pos-checkout";
import { CheckoutBasket } from "../components/pos/checkout-basket";
import { Toaster } from "sonner";
function Fixture() {
  const [result, setResult] = useState<unknown>(null);
  const params = new URLSearchParams(location.search);
  const direct = params.get("mode") === "direct";
  const quotationId = direct || params.has("empty") ? null : "quote";
  const checkout = usePosCheckout({ quotationId, loadCatalog: direct, onSaleComplete: setResult });
  const basket = <CheckoutBasket checkout={params.has("notices") ? {
    ...checkout,
    catalogReviewNotice: "Products need review. ".repeat(30),
    quotationReviewRequired: true,
    recoveryStorageError: "Payment recovery storage is unavailable. Keep this checkout open and recover the saved result before recording another payment. ".repeat(12),
  } : checkout} emptyDescription="Choose products" />;
  const catalog = <section>
    {checkout.materials.map(material => <button key={material.id} disabled={checkout.controlsLocked} onClick={() => checkout.addToCart(material)}>Add {material.name}</button>)}
    <pre id="result">{result ? JSON.stringify(result) : ""}</pre>
  </section>;
  if (params.has("layout")) return <>
    <header className="sticky top-0 z-40 h-16 bg-canvas">POS fixture shell</header>
    <main className="mx-auto max-w-6xl p-4 sm:p-6 lg:px-8 lg:pb-8">
      <section className="mb-8"><h1 className="text-3xl font-semibold">{direct ? "Point of sale" : "Quotes sales & balances"}</h1>
        <p className="mt-2">Checkout basket layout verification</p></section>
      {!direct ? <div className="mb-4 h-10">Approved quotations / Outstanding balances</div> : null}
      <div className={`grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem] ${direct ? "" : "[--checkout-basket-offset:16rem]"}`}>
        {catalog}{basket}
      </div>
    </main><Toaster />
  </>;
  return <><div className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-[1fr_24rem]">
    <section><h1 className="text-2xl font-semibold">POS verification fixture</h1>
      {catalog}
    </section>{basket}</div><Toaster /></>;
}
createRoot(document.getElementById("root")!).render(<BusinessRulesProvider rules={DEFAULT_BUSINESS_RULES}><Fixture /></BusinessRulesProvider>);
