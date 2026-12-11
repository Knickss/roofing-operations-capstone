import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { QuotationRowActions } from "../components/quotation-row-actions";
import { QuotationCustomerHistory } from "../components/quotation-customer-actions";
import { customerQuotationLabel } from "../lib/quotations/customer-decision";
import type { Quotation } from "../lib/quotation-types";
declare global { interface Window { customerFixture: Quotation } }
function Fixture() {
  const [q, setQuote] = useState(window.customerFixture);
  return <main className="mx-auto max-w-4xl space-y-6 p-5"><h1 className="text-2xl font-semibold">Quotation customer workflow</h1>
    <p>{customerQuotationLabel(q)}</p><QuotationRowActions quotation={q} onUpdated={() => { void fetch(`/api/quotations/${q.id}`).then((r) => r.json()).then(setQuote); }} />
    <QuotationCustomerHistory quotation={q} /><Toaster /></main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
