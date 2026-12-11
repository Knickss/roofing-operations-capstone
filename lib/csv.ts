// Spreadsheet importers may discard leading whitespace before interpreting a
// formula. Leading tab/newline cells also need protection in their own right.
const FORMULA_PREFIX = /^(?:[\s\u0000-\u001f]*[=+\-@]|[\t\r\n])/u;

export function escapeCsvCell(
  value: string | number | boolean | null | undefined,
): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safeText = typeof value !== "number" && FORMULA_PREFIX.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

export function serializeCsv(
  rows: ReadonlyArray<
    ReadonlyArray<string | number | boolean | null | undefined>
  >,
): string {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}

export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
