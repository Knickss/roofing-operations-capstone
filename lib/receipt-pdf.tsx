import type { ReactNode } from "react";
import { Document, Image, Page, StyleSheet, Text, View, pdf } from "@react-pdf/renderer";

const styles = StyleSheet.create({
  page: { padding: 30, alignItems: "center", fontFamily: "Helvetica", color: "#1e293b" },
  receipt: { width: 227, fontSize: 10, lineHeight: 1.4 },
  section: { marginBottom: 12 },
  divider: { borderBottomWidth: 0.5, borderBottomColor: "#cbd5e1", paddingBottom: 10 },
  paragraph: { marginBottom: 3 },
  title: { fontSize: 14, fontWeight: "bold", marginBottom: 4 },
  logo: { alignSelf: "center", objectFit: "contain", maxWidth: 96, maxHeight: 48, marginBottom: 9 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#e2e8f0", paddingVertical: 6 },
  batch: { fontSize: 8.5, paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: "#e2e8f0" },
  pageNumber: { position: "absolute", bottom: 15, left: 30, right: 30, fontSize: 8, textAlign: "center" },
  cell: { fontSize: 8.5, paddingHorizontal: 2 },
  footer: { borderTopWidth: 0.5, borderTopColor: "#cbd5e1", paddingTop: 10, fontSize: 9 },
});

// Helvetica's built-in PDF encoding has no peso glyph. Match quotation PDFs
// by spelling out PHP rather than allowing the currency symbol to disappear.
function pdfText(value: string) {
  return value.replaceAll("₱", "PHP ");
}

function alignment(element: Element): "left" | "center" | "right" {
  const value = window.getComputedStyle(element).textAlign;
  return value === "center" || value === "right" ? value : "left";
}

function inlineContent(node: Node): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return pdfText(node.textContent ?? "");
  if (!(node instanceof HTMLElement)) return null;
  return <Text style={node.tagName === "STRONG" ? { fontWeight: "bold" } : {}}>
    {Array.from(node.childNodes, (child, index) => <Text key={index}>{inlineContent(child)}</Text>)}
  </Text>;
}

/** Translate the displayed receipt so downloads retain exactly the same data. */
function receiptBlock(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const value = node.textContent?.trim();
    return value ? <Text key={key} style={styles.paragraph}>{pdfText(value)}</Text> : null;
  }
  if (!(node instanceof HTMLElement)) return null;
  if (node instanceof HTMLImageElement) {
    // react-pdf's Image embeds the saved raster business logo.
    // eslint-disable-next-line jsx-a11y/alt-text
    return <Image key={key} src={node.src} style={styles.logo} />;
  }
  if (node.tagName === "TABLE") {
    const table = node as HTMLTableElement;
    return <View key={key} style={styles.section}>
      {Array.from(table.rows, (row, rowIndex) => {
        const details = Array.from(row.cells[0]?.querySelectorAll("[data-panel-details] > p, [data-roof-sheet-details] > p") ?? []);
        // A merged panel order may contain 32 batches. Flow each batch on its
        // own, retaining material identity when it continues on another page.
        const identity = Array.from(row.cells[0]?.childNodes ?? []).filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent).join("").trim();
        return <View key={rowIndex}>
        <View style={styles.row} wrap={false}>
        {Array.from(row.cells, (cell, cellIndex) => <View key={cellIndex} style={[
          styles.cell,
          { width: cell.colSpan === 3 ? "100%" : cellIndex === 0 ? "45%" : cellIndex === 1 ? "30%" : "25%", textAlign: cellIndex === 1 ? "center" : cellIndex === 2 ? "right" : "left" },
          cell.tagName === "TH" ? { fontWeight: "bold" } : {},
        ]}>
          {Array.from(cell.childNodes).filter((node) => !(node instanceof HTMLElement &&
            (node.hasAttribute("data-panel-details") || node.hasAttribute("data-roof-sheet-details"))))
            .map(receiptBlock)}
        </View>)}
        </View>
        {details.map((detail, index) => <View key={index} style={styles.batch} wrap={false}>
          <Text>{pdfText(identity)}</Text><Text>{pdfText(detail.textContent ?? "")}</Text>
        </View>)}
        </View>;
      })}
    </View>;
  }
  if (node.tagName === "P" || node.tagName === "H2") {
    return <Text key={key} style={[
      styles.paragraph,
      node.tagName === "H2" ? styles.title : {},
      node.hasAttribute("data-receipt-footer") ? styles.footer : {},
      { textAlign: alignment(node) },
    ]}>{inlineContent(node)}</Text>;
  }
  return <View key={key} wrap={!node.hasAttribute("data-receipt-totals")} style={[
    node.parentElement?.hasAttribute("data-receipt-paper") ? styles.section : {},
    node.classList.contains("border-b") ? styles.divider : {},
  ]}>{Array.from(node.childNodes, receiptBlock)}</View>;
}

export function buildReceiptPdf(source: HTMLElement, title: string) {
  return <Document title={title}>
    <Page size="A4" style={styles.page}>
      <View style={styles.receipt}>{Array.from(source.childNodes, receiptBlock)}</View>
      <Text fixed style={styles.pageNumber} render={({ pageNumber, totalPages }) => `${title} | Page ${pageNumber} of ${totalPages}`} />
    </Page>
  </Document>;
}

export async function downloadReceiptPdf(elementId: string, filename: string) {
  const source = document.getElementById(elementId);
  if (!source) throw new Error("The receipt is unavailable. Reopen it and try again.");
  const blob = await pdf(buildReceiptPdf(source, filename.replace(/\.pdf$/i, ""))).toBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-");
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  // Keep the blob available while the browser begins downloading it.
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}
