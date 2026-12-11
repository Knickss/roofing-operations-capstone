// Production Analytics UI/report builder with isolated loopback fixture APIs.
// PostgreSQL queries, authorization and audit persistence are verified by exports.integration.test.ts.
// Run with Playwright installed or set ANALYTICS_PLAYWRIGHT_MODULE to its module URL.
import { build } from "esbuild";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const { chromium } = await import(process.env.ANALYTICS_PLAYWRIGHT_MODULE ?? "playwright");
const root = process.cwd();
const outputDir = path.resolve(process.env.ANALYTICS_BROWSER_OUTPUT_DIR ?? "node_modules/.cache/phase-6-analytics/browser");
await fs.mkdir(outputDir, { recursive: true });
const dataBundle = await build({ stdin: { contents: `
  export {buildAnalyticsResponse} from "./lib/analytics-reporting";
  export {buildAnalyticsCsv,analyticsCsvFilename} from "./lib/analytics-export";`, resolveDir: root },
  bundle: true, write: false, platform: "node", format: "esm" });
await fs.writeFile(path.join(outputDir, "data.mjs"), dataBundle.outputFiles[0].text);
const { buildAnalyticsResponse, buildAnalyticsCsv, analyticsCsvFilename } = await import(pathToFileURL(path.join(outputDir, "data.mjs")).href);
const stubs = {
  "next/link": `import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props)}`,
  "next/navigation": `export const useRouter=()=>({refresh(){}});`,
  "@/components/app-shell": `export const useCurrentUser=()=>({id:"analytics-fixture",role:"OWNER"});`,
};
const result = await build({ entryPoints: ["scripts/analytics-browser-fixture.tsx"], bundle: true, write: false,
  jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [{ name: "fixture-boundaries", setup(build) {
    build.onResolve({ filter: /^(next\/(link|navigation)|@\/components\/app-shell)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: stubs[path], resolveDir: root }));
  } }],
});
const css = (await postcss([tailwind({ base: root })]).process(await fs.readFile("app/globals.css", "utf8"), { from: path.join(root, "app/globals.css") })).css;
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script src="/fixture.js"></script></body></html>`;
let delay = 0, exportDelay = 0, failure = false;
const exports = [];
function data(from, to) {
  const items = Array.from({ length: 12 }, (_, i) => ({ materialId: `material-${i}`, quantity: 2, subtotal: 20, unitTypeSnapshot: "PIECE",
    material: { id: `material-${i}`, name: i === 0 ? ' =SUM(1,2) "Ñ"' : `Product ${i + 1}`, sku: `SKU-${i}`, category: "HARDWARE" } }));
  items.push({ ...items[0], quantity: 1.125, subtotal: 11.25, unitTypeSnapshot: "METER" });
  return { from, to, asOf: new Date(),
    currentSales: [{ id: "invoice", invoiceNumber: "INV-test", customerName: "Customer", createdAt: new Date(`${from}T08:00:00+08:00`),
      paymentMethod: "CASH", totalAmount: 256.25, deliveryFee: 5, items }],
    previousSales: [], previousCollections: [],
    currentCollections: [{ id: "deposit", saleId: "invoice", amountApplied: 100, paidAt: new Date(`${from}T09:00:00+08:00`), paymentMethod: "CASH" }],
    outstanding: [{ id: "old-invoice", invoiceNumber: "INV-old", customerName: "Customer from August", quotationId: "quote", quotation: null,
      createdAt: "2026-08-01T00:00:00Z", totalAmount: 500, amountPaid: 100, remainingBalance: 400, paymentDueAt: "2026-09-01T00:00:00Z",
      collectionState: "OVERDUE", fulfillment: "PICKUP", deliveryFee: 0 }],
  };
}
const server = http.createServer(async (req, res) => {
  if (req.url === "/fixture.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(result.outputFiles[0].text); }
  const url = new URL(req.url, "http://fixture.local");
  const json = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/api/analytics/export") {
    const from = url.searchParams.get("from"), to = url.searchParams.get("to");
    exports.push({ from, to });
    if (exportDelay) await new Promise(resolve => setTimeout(resolve, exportDelay));
    if (failure) return json({ error: "Could not generate the complete CSV. Try again." }, 503);
    const { csv, rowCount } = buildAnalyticsCsv(data(from, to));
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${analyticsCsvFilename(from, to)}"`,
      "X-Account-Id": "analytics-fixture", "X-Account-Role": "OWNER", "X-Export-Row-Count": String(rowCount), "Cache-Control": "no-store" });
    return res.end(`\uFEFF${csv}`);
  }
  if (url.pathname === "/api/analytics") {
    const payload = buildAnalyticsResponse(data(url.searchParams.get("from"), url.searchParams.get("to")));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    return json(payload);
  }
  if (url.pathname === "/api/sales/outstanding") return json({ items: data("2026-11-01", "2026-11-06").outstanding });
  res.writeHead(200, { "Content-Type": "text/html" }); res.end(html);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const errors = [];
let cases = 0;
async function downloaded(page, click, label) {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const file = path.join(outputDir, `${label}.csv`);
  await download.saveAs(file);
  const bytes = await fs.readFile(file);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const csv = bytes.toString("utf8");
  const rows = csv.slice(1).split("\r\n");
  assert.equal(rows.filter(row => row.startsWith('"PRODUCT"')).length, 13);
  assert(csv.includes('"ALL_DATES_AS_OF_EXPORT","",""'));
  assert(csv.includes("' =SUM(1,2)"));
  assert(download.suggestedFilename().startsWith("sales-performance-"));
  return download.suggestedFilename();
}
try {
  for (const [width, height] of [[1366, 650], [390, 568], [320, 480]]) {
    delay = 0; exportDelay = 0; failure = false;
    const page = await browser.newPage({ viewport: { width, height } });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await page.getByRole("heading", { name: "Top products", exact: true }).waitFor();
    const button = page.getByRole("button", { name: "Export CSV", exact: true });
    const controls = await page.locator("header").evaluate(header => {
      const tabs = header.querySelector('[role="tablist"]').getBoundingClientRect();
      const exportButton = header.querySelector('button[aria-describedby="analytics-export-scope"]').getBoundingClientRect();
      return { overlap: tabs.left < exportButton.right && tabs.right > exportButton.left && tabs.top < exportButton.bottom && tabs.bottom > exportButton.top };
    });
    assert.equal(controls.overlap, false, `Date controls and export do not overlap at ${width}px`);
    await button.focus();
    await downloaded(page, () => page.keyboard.press("Enter"), `export-${width}`);
    assert.equal(await page.getByRole("tab", { name: "Today", exact: true }).isEnabled(), true);
    assert(await button.getAttribute("aria-describedby"));
    await page.screenshot({ path: path.join(outputDir, `analytics-${width}.png`), fullPage: true });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `No horizontal overflow at ${width}`);
    cases++;
    console.log(`Passed ${width}px initial download`);

    // Keep the previous chart on screen while selecting a new custom range, then export that new range.
    delay = 1800;
    await page.getByRole("tab", { name: /Custom/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#analytics-from").fill("2026-10-01");
    await dialog.locator("#analytics-to").fill("2026-10-03");
    await dialog.getByRole("button", { name: "Apply range", exact: true }).click();
    exportDelay = 600;
    const download = downloaded(page, () => button.click(), `changed-range-${width}`);
    download.catch(() => {});
    await page.getByRole("button", { name: "Exporting…", exact: true }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Today", exact: true }).isDisabled(), true);
    assert.equal(await download, "sales-performance-2026-10-01-to-2026-10-03.csv");
    assert.deepEqual(exports.at(-1), { from: "2026-10-01", to: "2026-10-03" });
    cases++;
    console.log(`Passed ${width}px changed-range download`);

    failure = true; exportDelay = 0;
    await button.click();
    await page.getByRole("alert").filter({ hasText: "Could not generate the complete CSV" }).waitFor();
    assert.equal(await button.isEnabled(), true);
    failure = false;
    await downloaded(page, () => button.click(), `retry-${width}`);
    assert.equal(await page.getByRole("alert").count(), 0);
    cases++;
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ cases, exports: exports.length, runtimeErrors: errors, outputDir }));
} catch (error) {
  for (const [index, page] of browser.contexts().flatMap(context => context.pages()).entries()) {
    await page.screenshot({ path: path.join(outputDir, `failure-${index}.png`), fullPage: true });
    console.error((await page.locator("body").innerText()).slice(0, 1800));
  }
  console.error(JSON.stringify({ exports, errors }));
  throw error;
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
