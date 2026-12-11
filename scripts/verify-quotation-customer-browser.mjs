// Production customer-action dialogs, row actions and history against isolated fixture APIs.
import { build } from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
const { chromium } = await import(process.env.QUOTATION_PLAYWRIGHT_MODULE ?? "playwright");
const root = process.cwd(), out = path.resolve(process.env.QUOTATION_CUSTOMER_BROWSER_OUTPUT_DIR ?? "node_modules/.cache/phase-4-customer-browser");
await fs.mkdir(out, { recursive: true });
const built = await build({ entryPoints: ["scripts/quotation-customer-browser-fixture.tsx"], bundle: true, write: false, jsx: "automatic", platform: "browser",
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [{ name: "navigation-boundary", setup(b) {
    b.onResolve({ filter: /^next\/(link|navigation|dynamic)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
    b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: path === "next/link"
      ? 'import React from "react";export default function Link({prefetch,...props}){return React.createElement("a",props)}'
      : path === "next/dynamic" ? 'import {lazy} from "react";export default function dynamic(load){return lazy(async()=>({default:await load()}))}'
      : 'export const useRouter=()=>({push:href=>history.pushState(null,"",href)});', resolveDir: root }));
  } }],
});
const css = (await postcss([tailwind({ base: root })]).process(await fs.readFile("app/globals.css", "utf8"), { from: path.join(root, "app/globals.css") })).css;
let q, posts = [], failNext = false, loseNext = false, delay = 0;
function fixture(mode = "standard") {
  const stamp = new Date(Date.now() - 60_000).toISOString();
  return { id: `quote-${mode}`, clientName: "Customer reviewing saved quotation", clientPhone: "09123456789", status: mode === "legacy" ? "Approved" : "Pending",
    totalAmount: 200, createdAt: stamp, updatedAt: stamp, roofLength: 0, roofWidth: 0, pitchDegrees: 15, gutterRun: 0, customerEvents: [],
    items: [{ id: "line", materialId: "product", quantity: 2, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE", subtotal: 200,
      material: { id: "product", name: "Saved quoted product", category: "HARDWARE", unitType: "PIECE", minimumSaleQuantity: mode === "below-minimum" ? 100 : null, pricePerMeter: 999, fulfillmentMode: mode === "custom" ? "MADE_TO_ORDER" : "STOCKED" } }] };
}
const server = http.createServer(async (req, res) => {
  if (req.url === "/favicon.ico") { res.writeHead(204); return res.end(); }
  const json = (data, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
  if (req.url === "/fixture.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(built.outputFiles[0].text); }
  if (req.url.startsWith("/api/")) {
    if (req.method === "GET") { if (delay) await new Promise((resolve) => setTimeout(resolve, delay)); return json(q); }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString()); posts.push(body);
    if (failNext) { failNext = false; return json({ error: "This quotation changed. Refresh and review." }, 409); }
    if (["SIGNED", "WRITTEN", "PHONE", "PDF_SHARED"].includes(body.method) && !body.reference) return json({ error: "Record the confirmation reference." }, 400);
    const event = { id: `event-${posts.length}`, sequence: posts.length, ...body, quotationId: q.id, quotationVersion: q.updatedAt,
      recordedAt: new Date().toISOString(), recordedByUserId: "staff", staffName: "Recording staff", staffRole: "EMPLOYEE" };
    if (!q.customerEvents.some((e) => e.requestId === body.requestId)) {
      if (body.type === "PRESENTED") q.customerPresentedAt = body.happenedAt;
      if (body.type === "ACCEPTED") { q.status = "Approved"; q.effectiveAcceptanceId = event.id; q.customerPresentedAt ??= body.happenedAt; }
      if (body.type === "WITHDRAWN") { q.status = "Pending"; q.effectiveAcceptanceId = null; q.customerPresentedAt = null; }
      if (body.type === "DECLINED") q.status = "Rejected";
      if (body.type === "REOPENED") { q.status = "Pending"; q.customerPresentedAt = null; }
      q.customerEvents.push(event); q.updatedAt = new Date().toISOString();
    }
    if (loseNext) { loseNext = false; return req.socket.destroy(); }
    return json({ quotation: q, ...(body.type === "REVISION_STARTED" ? { draftId: "revision-specific" } : {}) });
  }
  const mode = new URL(req.url, "http://fixture").searchParams.get("mode") ?? "standard";
  q = fixture(mode); posts = [];
  res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script>window.customerFixture=${JSON.stringify(q)}</script><script src="/fixture.js"></script></body></html>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`, errors = [];
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 650 } }); page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => { await page.getByRole("button", { name: "Customer actions", exact: true }).click(); await page.locator("#customer-action").waitFor(); };
  for (const [width, height] of [[1366, 650], [390, 568], [320, 480]]) {
    await page.setViewportSize({ width, height }); await page.goto(base); await open();
    await page.locator("#customer-action").selectOption("ACCEPTED");
    await page.locator("#customer-method").selectOption("VERBAL"); await page.locator("#accepting-customer").fill("Customer representative");
    const submit = page.getByRole("button", { name: "Record customer acceptance", exact: true }); assert.equal(await submit.isDisabled(), true);
    await page.getByRole("checkbox").check(); assert.equal(await submit.isEnabled(), true);
    const bounds = await page.getByRole("dialog").evaluate((node) => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight }; });
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.w + 1 && bounds.bottom <= bounds.h + 1);
    await submit.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(out, `acceptance-${width}.png`) });
    await submit.click(); await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(posts[0].confirmed, true); assert.equal(posts[0].presentationMethod, "IN_PERSON"); assert.equal(posts[0].method, "VERBAL");
    await page.getByRole("link", { name: "Proceed to POS" }).waitFor();
  }
  await page.setViewportSize({ width: 1366, height: 650 }); await page.goto(`${base}?mode=legacy`);
  assert.equal(await page.getByRole("link", { name: "Proceed to POS" }).count(), 0); await open(); await page.getByRole("button", { name: "Close", exact: true }).first().click(); assert.equal(posts.length, 0);
  await page.goto(`${base}?mode=custom`); await open(); await page.locator("#customer-action").selectOption("ACCEPTED");
  assert.deepEqual(await page.locator("#customer-method option").evaluateAll((options) => options.map((o) => o.value)), ["SIGNED", "WRITTEN"]);
  await page.locator("#accepting-customer").fill("Authorized customer"); await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Record customer acceptance", exact: true }).click(); await page.getByRole("alert").filter({ hasText: "reference" }).waitFor();
  await page.locator("#customer-reference").fill("Signed copy in customer file"); failNext = true;
  await page.getByRole("button", { name: "Record customer acceptance", exact: true }).click(); await page.getByRole("alert").filter({ hasText: "Close and reopen" }).waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).first().click();
  await page.goto(base); await open(); await page.locator("#customer-action").selectOption("ACCEPTED"); await page.locator("#customer-method").selectOption("PHONE");
  await page.locator("#customer-reference").fill("Phone call following PDF sharing"); await page.locator("#accepting-customer").fill("Phone customer"); await page.getByRole("checkbox").check();
  let loseResponse = true;
  await page.route("**/customer-events", async (route) => {
    if (loseResponse) { loseResponse = false; await route.fetch(); await route.abort("failed"); }
    else await route.continue();
  });
  await page.getByRole("button", { name: "Record customer acceptance", exact: true }).click(); await page.getByRole("alert").filter({ hasText: "Retry the same details" }).waitFor();
  await page.getByRole("button", { name: "Record customer acceptance", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(posts[0].requestId, posts[1].requestId); assert.equal(q.customerEvents.length, 1);
  await page.unroute("**/customer-events");
  await open(); await page.locator("#customer-action").selectOption("WITHDRAWN"); await page.locator("#customer-reason").fill("Customer changed requirements");
  await page.getByRole("button", { name: "Withdraw acceptance", exact: true }).click(); await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("link", { name: "Proceed to POS" }).count(), 0);
  await open(); await page.locator("#customer-action").selectOption("REVISION_STARTED"); await page.locator("#customer-reason").fill("Different quantities requested");
  await page.getByRole("button", { name: "Create revision draft", exact: true }).click(); await page.waitForURL(/estimator\?draftId=revision-specific/);
  await page.goto(base); delay = 400; await page.getByRole("button", { name: "Customer actions", exact: true }).click(); await page.getByText("Loading saved quotation…").waitFor(); await page.locator("#customer-action").waitFor(); delay = 0;
  await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Customer actions", exact: true }).waitFor({ state: "visible" });
  for (const [width, height] of [[1366, 650], [390, 568], [320, 480]]) {
    await page.setViewportSize({ width, height }); await page.goto(`${base}/?mode=below-minimum`); await open();
    await page.getByRole("alert").filter({ hasText: "Needs revision — quantity below current minimum" }).waitFor();
    await page.locator("#customer-action").selectOption("ACCEPTED");
    await page.locator("#accepting-customer").fill("Customer"); await page.getByRole("checkbox").check();
    assert.equal(await page.getByRole("button", { name: "Record customer acceptance", exact: true }).isDisabled(), true);
    assert.equal(posts.length, 0);
    await page.getByRole("alert").filter({ hasText: "Needs revision — quantity below current minimum" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(out, `minimum-revision-${width}.png`), fullPage: true });
    await page.locator("#customer-action").selectOption("REVISION_STARTED"); await page.locator("#customer-reason").fill("Correct quantities for current minimum");
    await page.getByRole("button", { name: "Create revision draft", exact: true }).click(); await page.waitForURL(/estimator\?draftId=revision-specific/);
  }
  assert.deepEqual(errors, []); console.log("Passed customer-action desktop/mobile, evidence, legacy, stale/retry, withdrawal/revision and loading/focus scenarios; no browser runtime errors.");
} finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
