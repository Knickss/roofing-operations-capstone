"use client";
import { getApiErrorMessage } from "./fetch-json";

export async function downloadServerCsv(url: string, fallbackFilename: string, options?: {
  isCurrent?: () => boolean;
  acceptResponse?: (response: Response) => boolean;
}) {
  const isCurrent = options?.isCurrent ?? (() => true);
  const response = await fetch(url, { cache: "no-store" });
  if (!isCurrent() || (options?.acceptResponse && !options.acceptResponse(response))) return;
  if (!response.ok) throw new Error(getApiErrorMessage(await response.json().catch(() => null), "Could not generate the CSV. Please try again."));
  if (!response.headers.get("Content-Type")?.startsWith("text/csv")) throw new Error("The export response was not a CSV.");
  const filename = response.headers.get("Content-Disposition")?.match(/filename="([a-z0-9-]+\.csv)"/)?.[1] ?? fallbackFilename;
  const blob = await response.blob();
  if (!isCurrent()) return;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser time to consume the URL, including mobile Safari.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
}
