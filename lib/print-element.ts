/** Print an element's contents without replacing the live document. */
export function printElementById(elementId: string, documentTitle = "Receipt") {
  const source = document.getElementById(elementId);
  if (!source) return;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);

  const frameWindow = frame.contentWindow;
  const frameDocument = frame.contentDocument;
  if (!frameWindow || !frameDocument) {
    frame.remove();
    return;
  }

  const title = documentTitle.replace(/[<>&"]/g, (character) => {
    if (character === "<") return "&lt;";
    if (character === ">") return "&gt;";
    if (character === "&") return "&amp;";
    return "&quot;";
  });

  frameDocument.open();
  const printMarkup = source.hasAttribute("data-receipt-paper")
    ? `<main data-receipt-paper>${source.innerHTML}</main>` : source.innerHTML;
  frameDocument.write(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      body {
        font-family: ui-sans-serif, system-ui, sans-serif;
        color: #0f172a;
        background: #ffffff;
        color-scheme: light;
        margin: 24px;
        font-size: 14px;
        line-height: 1.5;
      }
      [data-business-logo] { display: block; margin: 0 auto 12px; max-height: 64px; max-width: 128px; object-fit: contain; }
      [data-receipt-footer] { white-space: pre-wrap; overflow-wrap: anywhere; text-align: center; font-size: 12px; }
      [data-receipt-paper] { max-width: 80mm; margin: 0 auto; font-size: 12px; }
      [data-receipt-paper] table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10px; }
      [data-receipt-paper] th:first-child { width: 45%; }
      [data-receipt-paper] th:nth-child(2) { width: 30%; }
      [data-receipt-paper] th:last-child { width: 25%; }
      [data-receipt-paper] td, [data-receipt-paper] th { padding: 4px 2px; vertical-align: top; overflow-wrap: anywhere; white-space: normal; }
      [data-receipt-paper] td:nth-child(2), [data-receipt-paper] th:nth-child(2) { text-align: center; }
      [data-receipt-paper] td:last-child, [data-receipt-paper] th:last-child { text-align: right; }
      [data-receipt-paper] td[colspan] { text-align: left; }
      [data-receipt-paper] tr, [data-receipt-totals] { break-inside: avoid; }
      [data-receipt-panel-group] td { border-bottom: 1px solid #e2e8f0; }
      [data-roof-sheet-details] { font-size: 10px; }
      [data-receipt-paper] p { margin: 2px 0; }
      @media print { body { margin: 0; } }
    </style>
  </head>
  <body>${printMarkup}</body>
</html>`);
  frameDocument.close();

  const cleanup = () => {
    frame.remove();
  };
  frameWindow.addEventListener("afterprint", cleanup);
  // Printing immediately can omit an embedded logo before it has decoded.
  void Promise.all(Array.from(frameDocument.images, (image) => image.decode().catch(() => undefined))).then(() => {
    frameWindow.focus();
    frameWindow.print();
    window.setTimeout(cleanup, 2000);
  });
}
