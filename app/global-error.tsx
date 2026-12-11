"use client";

import { useEffect } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import "./globals.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[global-error]", error);
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-canvas font-sans text-ink-strong antialiased">
        <ThemeProvider>
          <main className="flex min-h-screen items-center justify-center px-4 py-10">
            <div className="w-full max-w-md rounded-xl bg-surface p-8 shadow-xl ring-1 ring-line">
              <p className="text-sm font-medium text-brand-text">
                Roofing Operations
              </p>
              <h1 className="mt-2 text-2xl font-semibold">Something went wrong</h1>
              <p className="mt-3 text-sm text-ink-body">
                The application hit an unexpected error. Try again, or contact your
                administrator if the problem continues.
              </p>
              <button
                type="button"
                onClick={() => reset()}
                className="mt-6 w-full rounded-md bg-brand px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-hover"
              >
                Try again
              </button>
            </div>
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}
