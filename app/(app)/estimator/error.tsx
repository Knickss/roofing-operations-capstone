"use client";

import { CircleAlert, RefreshCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function EstimatorError({
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  return (
    <Card className="mx-auto max-w-2xl" role="alert">
      <CardHeader>
        <div className="flex items-start gap-3">
          <CircleAlert className="mt-0.5 size-5 text-destructive" aria-hidden />
          <div>
            <CardTitle>Estimator catalog could not be loaded</CardTitle>
            <CardDescription>
              The eligible material query failed. Retry the route after checking
              the database connection.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Button type="button" onClick={reset}>
          <RefreshCcw aria-hidden />
          Try again
        </Button>
      </CardContent>
    </Card>
  );
}
