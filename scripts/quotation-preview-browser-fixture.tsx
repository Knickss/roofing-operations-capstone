import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { EstimatorClient } from "../app/(app)/estimator/estimator-client";
import QuotationsPage from "../app/(app)/quotations/quotations-client";
import { saveEstimatorDraft } from "../app/(app)/estimator/estimator-draft";
import type { EstimatorDraft } from "../app/(app)/estimator/estimator-draft";
import type { EstimatorMaterial } from "../lib/estimator/types";

declare global {
  interface Window { quotationFixture: { materials: EstimatorMaterial[]; draft: EstimatorDraft } }
}
if (new URLSearchParams(location.search).has("seed")) saveEstimatorDraft(window.quotationFixture.draft);
const subscribe = (callback: () => void) => { addEventListener("popstate", callback); return () => removeEventListener("popstate", callback); };
function Fixture() {
  const href = useSyncExternalStore(subscribe, () => location.href);
  const params = new URL(href).searchParams;
  return <main className="mx-auto max-w-6xl p-4 sm:p-6">
    {location.pathname === "/estimator" ? <EstimatorClient key={params.get("draftId") ?? "new"} materials={window.quotationFixture.materials}
      {...(params.has("draftId") ? { serverDraft: window.quotationFixture.draft, serverDraftId: params.get("draftId") } : {})} /> : <QuotationsPage />}
    <Toaster />
  </main>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
