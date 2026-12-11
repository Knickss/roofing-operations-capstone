import { businessContactLines, type BusinessDocumentValues } from "@/lib/business-settings/types";

export function BusinessReceiptBranding({ document }: { document: BusinessDocumentValues }) {
  return <>
    {document.logoDataUrl ?
      // Embedded raster logos are preserved with each issued document.
      // eslint-disable-next-line @next/next/no-img-element
      <img data-business-logo src={document.logoDataUrl} alt={`${document.tradeName} logo`} className="mx-auto mb-3 max-h-16 max-w-32 object-contain" /> : null}
    <h2 className="text-lg font-semibold">{document.tradeName}</h2>
    {businessContactLines(document).map((line, index) => <p key={index} className="break-words text-xs text-slate-500">{line}</p>)}
  </>;
}
