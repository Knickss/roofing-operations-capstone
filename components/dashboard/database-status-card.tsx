import { Database } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type DatabaseHealth = {
  ok: boolean;
  latencyMs?: number;
  error?: string;
};

export function DatabaseStatusCard({
  health,
  isLoading,
}: {
  health: DatabaseHealth | null;
  isLoading: boolean;
}) {
  const isOnline = health?.ok === true;

  return (
    <Card className="gap-3 border-0 py-5 shadow-sm ring-line">
      <CardHeader className="flex-row items-start justify-between px-5">
        <div className="space-y-1">
          <CardTitle className="text-sm font-medium text-ink-body">
            Database status
          </CardTitle>
          {isLoading ? (
            <div className="h-8 w-24 animate-pulse rounded bg-surface-muted" />
          ) : (
            <div className="flex items-center gap-2">
              <span className="relative flex size-2">
                {isOnline ? (
                  <>
                    <span
                      className="absolute inline-flex size-full animate-ping rounded-full bg-success-solid opacity-75"
                    />
                    <span
                      className="relative inline-flex size-2 rounded-full bg-success-solid"
                    />
                  </>
                ) : (
                  <span className="relative inline-flex size-2 rounded-full bg-danger-solid" />
                )}
              </span>
              <p className="text-2xl font-semibold tracking-tight text-ink-strong">
                {isOnline ? "Online" : "Offline"}
              </p>
            </div>
          )}
        </div>
        <div
          className={cn(
            "flex size-9 items-center justify-center rounded-xl",
            isLoading || isOnline
              ? "bg-success-soft text-success"
              : "bg-danger-soft text-danger",
          )}
        >
          <Database className="size-4" />
        </div>
      </CardHeader>
      <CardContent className="px-5">
        {isLoading ? (
          <div className="h-4 w-40 animate-pulse rounded bg-surface-muted" />
        ) : isOnline ? (
          <p className="text-sm text-ink-muted">
            Supabase is synchronized
            {health?.latencyMs != null ? ` (${health.latencyMs}ms)` : ""}
          </p>
        ) : (
          <p className="text-sm text-danger">
            {health?.error ?? "Unable to reach the database."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
