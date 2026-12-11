import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import { AppShell } from "../components/app-shell";
import { TooltipProvider } from "../components/ui/tooltip";

const role = new URLSearchParams(location.search).get("role");
createRoot(document.getElementById("root")!).render(
  <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
    <TooltipProvider>
      <AppShell currentUser={{
        id: "sidebar-fixture", email: "fixture@example.test", displayName: "A long account display name that fills the available label width",
        role: role === "ADMIN" || role === "EMPLOYEE" ? role : "OWNER",
      }}>
        <h1 className="text-2xl font-semibold">Help navigation verification</h1>
        <p className="mt-2">Isolated app shell with production sidebar and appearance controls.</p>
        <div aria-hidden="true" className="min-h-[120vh]" />
      </AppShell>
    </TooltipProvider>
  </ThemeProvider>,
);
