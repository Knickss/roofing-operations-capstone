"use client";

import { useRef, useState } from "react";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function ReceiptDownloadButton({ elementId, filename, disabled }: {
  elementId: string;
  filename: string;
  disabled: boolean;
}) {
  const [isDownloading, setIsDownloading] = useState(false);
  const downloading = useRef(false);

  async function download() {
    if (disabled || downloading.current) return;
    downloading.current = true;
    setIsDownloading(true);
    try {
      const { downloadReceiptPdf } = await import("@/lib/receipt-pdf");
      await downloadReceiptPdf(elementId, filename);
      toast.success("Receipt PDF download started.");
    } catch (error) {
      console.error("Receipt PDF generation failed", error);
      toast.error("Could not download the receipt. Please try again.");
    } finally {
      downloading.current = false;
      setIsDownloading(false);
    }
  }

  return <Button variant="brand" disabled={disabled || isDownloading} onClick={download} aria-busy={isDownloading}>
    <Printer />
    Print receipt
  </Button>;
}
