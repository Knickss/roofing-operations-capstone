// Exercises the real POS hook and basket against an isolated fixture API.
// PostgreSQL invariants are covered by the required integration suites.

import { build } from "esbuild";
import fs from "node:fs/promises";
import http from "node:http";
import assert from "node:assert/strict";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import os from "node:os";
import path from "node:path";
const { chromium } = await import(process.env.POS_PLAYWRIGHT_MODULE ?? "playwright");
const outputDir = process.env.POS_BROWSER_OUTPUT_DIR ?? path.join(os.tmpdir(), "roofing-pos-browser-verification");
await fs.mkdir(outputDir, { recursive: true });
const root = process.cwd();
// Browser dependencies can inspect process.env; keep the fixture environment empty.
const result = await build({ entryPoints: ["scripts/pos-checkout-browser-fixture.tsx"], bundle: true, write: false, jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" }, plugins: [{ name: "fixtures", setup(build) {
  build.onResolve({ filter: /^@\/components\/app-shell$/ }, () => ({ path: "app-shell", namespace: "fixture" }));
  build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "fixture" }));
  build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: path === "app-shell" ? 'export function useCurrentUser(){return {id:"fixture-cashier"}}' : 'import React from "react"; export default function Link(props){return React.createElement("a",props)}', resolveDir: root }));
} }] });
const js = result.outputFiles[0].text;
const css = (await postcss([tailwind({ base: root })]).process(await fs.readFile("app/globals.css", "utf8"), { from: root + "/app/globals.css" })).css;
const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>' + css + '</style></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script src="/fixture.js"></script></body></html>';
let scenario, version, converted, sales, posts, lose;
const product = { id: "product", name: "Fixture hardware", unitType: "PIECE", category: "HARDWARE", pricePerMeter: 100, stockQuantity: 100, fulfillmentMode: "STOCKED", availability: "AVAILABLE", canSellDirectly: true, allowedColors: [] };
function reset(name) { scenario = name; version = 1; converted = false; sales = new Map(); posts = []; lose = true; }
function products() { if (["minimum", "minimum-stale", "minimum-accepted"].includes(scenario)) return [{ ...product, stockQuantity: 150, minimumSaleQuantity: scenario === "minimum-stale" && version === 1 ? 1 : 100 }]; return scenario === "layout" ? Array.from({ length: 24 }, (_, i) => ({ ...product, id: `product-${i}`, name: `Fixture hardware ${i + 1}` })) : [product]; }
function quote() {
  const quantity = scenario === "layout" ? 1 : version === 1 ? 10 : 20;
  const items = products().map((material, i) => ({ id: `line-${i}`, materialId: material.id, material, quantity, subtotal: quantity * 100, unitPriceSnapshot: 100, unitTypeSnapshot: "PIECE" }));
  return { id: "quote", clientName: version === 1 ? "Original buyer" : "Updated buyer", status: converted ? "Converted to Sale" : "Approved", effectiveAcceptanceId: "acceptance-fixture", createdAt: "2026-10-06T00:00:00Z", updatedAt: `2026-10-06T0${version}:00:00.000Z`, totalAmount: items.reduce((total, item) => total + item.subtotal, 0), roofLength: 0, roofWidth: 0, pitchDegrees: 15, gutterRun: 0, items };
}
function sale(body) { const total = version === 1 ? 1000 : 2000; const initial = { id: "pay-1", sequence: 1, paymentNumber: "PAY-INITIAL", paymentMethod: "CASH", amountTendered: body.amountPaid, amountApplied: body.paymentOption === "DEPOSIT" ? 500 : total, changeDue: 0, paidAt: "2026-10-06T03:00:00Z", recordedBy: { userId: "fixture-cashier", displayName: "Initial cashier" } };
  return { id: "sale-1", quotationId: body.quotationId, invoiceNumber: "INV-FIXTURE", createdAt: initial.paidAt, customerName: "Original buyer", paymentMethod: "CASH", totalAmount: total, amountPaid: initial.amountApplied, remainingBalance: total - initial.amountApplied, changeDue: 0, payments: [initial], items: [{ materialId: product.id, nameSnapshot: product.name, unitTypeSnapshot: "PIECE", quantity: total / 100, subtotal: total }] }; }
const server = http.createServer(async (req, res) => {
  const send = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url.startsWith("/api/quotations")) return send(quote());
  if (req.url === "/api/materials") return send(products().map(material => ({ ...material, unitType: scenario === "units" && posts.length ? "BOX" : "PIECE" })));
  if (req.url === "/api/sales") {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks).toString()); posts.push(body);
    if (scenario === "stale" && posts.length === 1) { version = 2; return send({ code: "QUOTATION_CHANGED", error: "Quotation changed" }, 409); }
    if (scenario === "minimum-stale" && posts.length === 1) { version = 2; return send({ code: "BELOW_SALE_MINIMUM", error: "Minimum changed to 100" }, 409); }
    if (scenario === "units") return send({ code: "MATERIAL_UNIT_CHANGED", error: "Unit changed" }, 409);
    if (sales.has(body.idempotencyKey)) return send(sales.get(body.idempotencyKey), 201);
    if (converted) return send({ code: "QUOTATION_ALREADY_CONVERTED", error: "Already converted" }, 409);
    converted = true; const record = sale(body); sales.set(body.idempotencyKey, record);
    if (scenario === "lost" && lose) { lose = false; record.amountPaid = 750; record.remainingBalance = 250; record.payments.push({ ...record.payments[0], id: "pay-2", sequence: 2, paymentNumber: "PAY-LATER", paymentMethod: "GCASH", amountApplied: 250, amountTendered: 250, paidAt: "2026-10-06T04:00:00Z", recordedBy: { userId: "later", displayName: "Later cashier" } }); res.writeHead(201, { "Content-Type": "application/json" }); return res.end("{"); }
    return send(record, 201);
  }
  res.writeHead(200, { "Content-Type": req.url === "/fixture.js" ? "text/javascript" : "text/html" }); res.end(req.url === "/fixture.js" ? js : html);
});
await new Promise(resolve => server.listen(55448, "127.0.0.1", resolve));
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const errors = [];
const open = async (width, mode = "quote", { height = 900, query = "" } = {}) => { const context = await browser.newContext({ viewport: { width, height } }); const page = await context.newPage(); page.on("pageerror", error => errors.push(error.message)); await page.goto(`http://127.0.0.1:55448/?mode=${mode}${query}`); return { context, page }; };
const final = page => page.getByRole("button", { name: "Collect payment", exact: true });
async function verifyBasketLayout() {
  // Include short desktop, tablet, mobile, and a 200%-zoom-equivalent CSS viewport.
  for (const [width, height] of [[1366, 900], [1366, 650], [1366, 568], [1366, 420], [1024, 650], [768, 650], [390, 844], [390, 568], [320, 480], [683, 325]]) {
    for (const mode of ["direct", "quote"]) {
      for (const state of ["empty", "long", "notices"]) {
        reset("layout");
        const { context, page } = await open(width, mode, { height, query: `&layout=1${state === "empty" ? "&empty=1" : ""}${state === "notices" ? "&notices=1" : ""}` });
        const basket = page.getByRole("complementary", { name: "Customer basket" });
        const details = page.getByRole("region", { name: "Basket details", exact: true });
        await details.waitFor();
        if (mode === "direct" && state !== "empty") {
          await page.getByRole("button", { name: "Add Fixture hardware 24", exact: true }).waitFor();
          for (const add of await page.getByRole("button", { name: /^Add Fixture hardware / }).all()) await add.click();
        }
        if (state !== "empty") await page.getByRole("region", { name: "Basket items", exact: true }).waitFor();
        await page.evaluate(() => scrollTo(0, 0));
        const metrics = await basket.evaluate(element => {
          const details = element.querySelector('[aria-label="Basket details"]');
          const scrollers = [...element.querySelectorAll("*")].filter(node => /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1);
          const card = details.parentElement;
          return {
            scrollers: scrollers.map(node => node.getAttribute("aria-label")),
            bodyHeight: details.clientHeight,
            footerBottom: card.lastElementChild.getBoundingClientRect().bottom,
            headerTop: card.firstElementChild.getBoundingClientRect().top,
            horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
            excessPageOverflow: document.documentElement.scrollHeight > Math.max(innerHeight, Math.ceil(document.querySelector("main").getBoundingClientRect().bottom)) + 1,
          };
        });
        const constrained = width >= 1024 && height >= 640;
        const label = `${mode} ${state} ${width}x${height}`;
        assert.deepEqual(metrics.scrollers, constrained ? ["Basket details"] : [], label);
        assert.equal(metrics.horizontalOverflow, false, label);
        assert.equal(metrics.excessPageOverflow, false, `${label}: no escaped content or blank page overflow`);
        if (constrained) {
          assert.ok(metrics.bodyHeight >= 128, `${label}: usable body height`);
          assert.ok(metrics.headerTop >= 64 && metrics.footerBottom <= height, `${label}: visible summary and action`);
          await details.focus();
          await page.keyboard.press("Tab");
          await page.keyboard.press("Shift+Tab");
          assert.equal(await details.evaluate(node => node.matches(":focus-visible") && getComputedStyle(node).boxShadow !== "none"), true, `${label}: visible keyboard focus`);
          await page.keyboard.press("PageDown");
          await page.waitForFunction(() => document.querySelector('[aria-label="Basket details"]').scrollTop > 0);
          await details.evaluate(node => { node.scrollTop = 0; });
          await details.hover();
          await page.mouse.wheel(0, 300);
          await page.waitForFunction(() => document.querySelector('[aria-label="Basket details"]').scrollTop > 0);
        }
        if (state === "long") {
          // Both payment options and fulfillment forms stay reachable after all 24 products.
          await page.getByRole("radio", { name: "Downpayment", exact: true }).click();
          await page.getByRole("radio", { name: "Delivery", exact: true }).click();
          if (mode === "direct") await page.locator("#customerName").fill("Layout buyer");
          await page.locator("#customerPhone").fill("bad");
          await page.locator("#customerPhone").blur();
          assert.equal(await page.locator("#customerPhone").getAttribute("aria-invalid"), "true", label);
          await page.locator("#customerPhone").fill("09123456789");
          await page.locator("#deliveryFee").fill("25");
          await page.locator("#amountPaid").fill("1");
          await page.locator("#amountPaid-error").scrollIntoViewIfNeeded();
          assert.equal(await page.locator("#amountPaid").getAttribute("aria-invalid"), "true", label);
          await page.locator("#amountPaid").fill("1000");
          const action = page.getByRole("button", { name: mode === "direct" ? "Finalize sale" : "Collect payment", exact: true });
          assert.equal(await action.isEnabled(), true, label);
          assert.ok((await basket.textContent()).includes("2,425.00"), `${label}: subtotal plus delivery`);
          assert.ok((await details.textContent()).includes("1,425.00"), `${label}: remaining balance`);
          await page.locator("#amountPaid").focus();
          await page.keyboard.press("Tab");
          assert.equal(await action.evaluate(node => node === document.activeElement), true, `${label}: keyboard reaches checkout`);
          await page.getByRole("radio", { name: "Pay in full", exact: true }).click();
          await page.locator("#amountPaid").fill("2500");
          assert.equal(await action.isEnabled(), true, label);
          await page.getByRole("radio", { name: "Store pickup", exact: true }).click();
          assert.equal(await page.locator("#deliveryFee").count(), 0, label);
          assert.equal(await action.isEnabled(), true, label);
        } else if (state === "notices") {
          const notice = page.getByRole("alert").filter({ hasText: "Payment recovery storage is unavailable." });
          await notice.scrollIntoViewIfNeeded();
          const review = page.getByRole("button", { name: "Review updated quotation" });
          await review.focus();
          const bounds = await review.boundingBox();
          if (bounds.y < 64 || bounds.y + bounds.height > height) await page.screenshot({ path: path.join(outputDir, "focus-failure.png"), fullPage: true });
          assert.ok(bounds.y >= 64 && bounds.y + bounds.height <= height, `${label}: recovery review reachable ${JSON.stringify(bounds)}`);
        }
        const action = page.getByRole("button", { name: mode === "direct" || state === "empty" ? "Finalize sale" : "Collect payment", exact: true });
        await action.scrollIntoViewIfNeeded();
        const bounds = await action.boundingBox();
        assert.ok(bounds.y >= 64 && bounds.y + bounds.height <= height, `${label}: pointer reaches checkout`);
        if (width === 1366 && height === 650 || width === 390 && height === 568 && state === "long") {
          await page.screenshot({ path: path.join(outputDir, `basket-${mode}-${state}-${width}x${height}.png`), fullPage: true });
        }
        await context.close();
      }
    }
    console.log(`PASS basket ${width}x${height}: direct/quote, empty/24 lines/long notices, single scroll, keyboard, payment and fulfillment fields`);
  }
}
try {
  for (const width of [1366, 390, 320]) {
    reset("minimum"); const direct = await open(width, "direct", { height: 650 }); const page = direct.page;
    await page.getByRole("button", { name: "Add Fixture hardware" }).click();
    const quantity = page.getByRole("textbox", { name: "Quantity for Fixture hardware", exact: true });
    assert.equal(await quantity.inputValue(), "100");
    await page.locator("#amountPaid").fill("20000");
    await quantity.fill("80"); await quantity.press("Tab");
    await page.getByRole("alert").filter({ hasText: "minimum 100 pieces; entered 80" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Finalize sale", exact: true }).isDisabled(), true);
    await page.screenshot({ path: path.join(outputDir, `minimum-${width}.png`), fullPage: true });
    await quantity.fill("101"); await quantity.press("Tab");
    assert.equal(await page.getByRole("button", { name: "Finalize sale", exact: true }).isEnabled(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await direct.context.close();
    reset("minimum-stale"); const stale = await open(width, "direct", { height: 650 });
    await stale.page.getByRole("button", { name: "Add Fixture hardware" }).click();
    await stale.page.locator("#amountPaid").fill("100"); await stale.page.getByRole("button", { name: "Finalize sale", exact: true }).click();
    await stale.page.getByRole("alert").filter({ hasText: "minimum 100 pieces; entered 1" }).waitFor();
    assert.equal(await stale.page.getByRole("textbox", { name: "Quantity for Fixture hardware", exact: true }).inputValue(), "1");
    assert.equal(posts.length, 1); await stale.context.close();
    reset("minimum-accepted"); const accepted = await open(width);
    await accepted.page.locator("#amountPaid").fill("1000"); await accepted.page.locator("#customerPhone").fill("09123456789");
    assert.equal(await final(accepted.page).isEnabled(), true);
    await final(accepted.page).click(); await accepted.page.waitForFunction(() => document.querySelector("#result").textContent.includes("INV-FIXTURE"));
    await accepted.context.close();
    console.log(`PASS minimum ${width}: initial 100, correctable shortfall, free quantity 101, stale server minimum, authentic earlier acceptance`);
  }
  await verifyBasketLayout();
  for (const width of [1280, 390]) {
    reset("stale"); const { context, page } = await open(width);
    await page.locator("#customerName").waitFor(); await page.locator("#amountPaid").fill("1000"); await page.locator("#customerPhone").fill("09123456789"); await final(page).click();
    await page.getByRole("button", { name: "Review updated quotation" }).waitFor();
    await page.waitForFunction(() => document.querySelector("#customerName").value === "Updated buyer");
    assert.equal(await page.locator("#customerPhone").inputValue(), ""); assert.equal(await page.locator("#amountPaid").inputValue(), ""); assert.equal(posts.length, 1); assert.equal(await final(page).isDisabled(), true);
    await page.screenshot({ path: path.join(outputDir, `review-${width}.png`), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("button", { name: "Review updated quotation" }).click(); await page.locator("#amountPaid").fill("2000"); await final(page).click(); await page.waitForFunction(() => document.querySelector("#result").textContent.includes("INV-FIXTURE")); assert.equal(posts.length, 2); assert.notEqual(posts[0].idempotencyKey, posts[1].idempotencyKey); assert.equal(posts[1].expectedUpdatedAt, "2026-10-06T02:00:00.000Z"); assert.equal(posts[1].amountPaid, 2000); await context.close();

    reset("lost"); const recovery = await open(width); const p = recovery.page;
    await p.getByRole("radio", { name: "Downpayment", exact: true }).click(); await p.locator("#customerPhone").fill("09123456789"); await p.locator("#amountPaid").fill("500"); await final(p).click(); await p.getByRole("button", { name: "Recover sale", exact: true }).waitFor();
    await p.reload(); await p.getByRole("button", { name: "Recover sale", exact: true }).click(); await p.waitForFunction(() => document.querySelector("#result").textContent.includes("PAY-INITIAL"));
    const result = JSON.parse(await p.locator("#result").textContent()); assert.equal(result.paymentReceipt.paymentNumber, "PAY-INITIAL"); assert.equal(result.paymentReceipt.staffName, "Initial cashier"); assert.equal(result.paymentReceipt.cumulativePaid, 750); assert.equal(result.paymentReceipt.remainingBalance, 250); assert.deepEqual(posts[0], posts[1]); assert.equal(await p.evaluate(() => sessionStorage.length), 0); await recovery.context.close();

    reset("units"); const direct = await open(width, "direct"); await direct.page.getByRole("button", { name: "Add Fixture hardware" }).click(); await direct.page.locator("#amountPaid").fill("100"); await direct.page.getByRole("button", { name: "Finalize sale", exact: true }).click(); await direct.page.getByText("Products whose units changed were removed.", { exact: false }).waitFor(); assert.equal(await direct.page.getByRole("button", { name: "Finalize sale", exact: true }).isDisabled(), true); await direct.context.close();
    console.log(`PASS desktop/mobile ${width}: stale review, immutable lost-response recovery, unit refresh`);
  }
  reset("concurrent"); const a = await open(1280); const b = await open(390);
  await a.page.locator("#amountPaid").fill("1000"); await b.page.locator("#amountPaid").fill("1000");
  await Promise.all([final(a.page).click(), final(b.page).click()]);
  await new Promise(resolve => setTimeout(resolve, 500)); assert.equal(sales.size, 1); assert.equal(posts.length, 2); assert.equal([await a.page.locator("#result").textContent(), await b.page.locator("#result").textContent()].filter(Boolean).length, 1);
  await a.context.close(); await b.context.close(); assert.deepEqual(errors, []); console.log("PASS two isolated sessions: one conversion; zero browser runtime errors");
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
