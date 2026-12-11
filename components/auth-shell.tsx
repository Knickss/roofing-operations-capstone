import { Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { AppearanceSelector } from "@/components/appearance-selector";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function AuthShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <Warehouse aria-hidden="true" className="size-6" />
          </span>
          <div>
            <p className="font-semibold text-ink-strong">Roofing Operations</p>
            <p className="text-sm text-ink-muted">Estimator and inventory</p>
          </div>
        </div>
        <Card className="border-0 shadow-xl ring-1 ring-line">
          <CardHeader>
            <CardTitle className="text-2xl text-ink-strong">{title}</CardTitle>
            {description ? <CardDescription>{description}</CardDescription> : null}
          </CardHeader>
          <CardContent>{children}</CardContent>
        </Card>
        <div className="mx-auto mt-4 w-52"><AppearanceSelector /></div>
      </div>
    </main>
  );
}
