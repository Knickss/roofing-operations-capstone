import { createRoot } from "react-dom/client";
import { TooltipProvider } from "../components/ui/tooltip";
import AnalyticsPage from "../app/(app)/analytics/analytics-client";

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="mx-auto max-w-7xl p-4 sm:p-6">
      <AnalyticsPage />
    </main>
  </TooltipProvider>,
);
