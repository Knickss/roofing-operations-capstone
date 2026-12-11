import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";

export function Field({ id, label, description, error, children }: { id: string; label: string; description?: string; error?: string; children: ReactNode }) {
  return <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {description ? <p id={`${id}-help`} className="text-sm text-ink-muted">{description}</p> : null}
    {error ? <p id={`${id}-error`} role="alert" className="text-sm text-danger">{error}</p> : null}
  </div>;
}

