// Production estimator, draft/quotation viewers and workspace with loopback fixture APIs.
// Run with Playwright installed or set QUOTATION_PLAYWRIGHT_MODULE to its module URL.
import { build } from "esbuild";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import assert from "node:assert/strict";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const { chromium } = await import(process.env.QUOTATION_PLAYWRIGHT_MODULE ?? "playwright");
const root = process.cwd();
const outputDir = path.resolve(process.env.QUOTATION_BROWSER_OUTPUT_DIR ?? "node_modules/.cache/phase-3-quotation-browser");
await fs.mkdir(outputDir, { recursive: true });
// Bundle TS fixture builders with the repository's path aliases for the Node API fixture.
const dataBundle = await build({ stdin: { contents: `
  export {panelPreviewFixture} from "./lib/quotation-preview.test-fixtures";
  export {createEstimatorDraft} from "./app/(app)/estimator/estimator-draft";
  export {makeRoofDraft} from "./app/(app)/estimator/estimator-form";
  export {estimatorMaterial} from "./lib/estimator/test-fixtures";`, resolveDir: root },
  bundle: true, write: false, platform: "node", format: "esm" });
await fs.writeFile(path.join(outputDir, "data.mjs"), dataBundle.outputFiles[0].text);
const { panelPreviewFixture, createEstimatorDraft, makeRoofDraft, estimatorMaterial } = await import(`file:///${path.join(outputDir, "data.mjs").replaceAll("\\", "/")}`);
const materials = [estimatorMaterial({ id: "roof", name: "Rib roofing", category: "ROOFING", unitType: "METER", effectiveCoverage: 1, ffdEligible: false, allowedColors: [] })];
const draft = createEstimatorDraft({ clientName: "Persisted preview customer", clientPhone: "09123456789", nextRoofNumber: 2,
  roofTakeoffs: [{ ...makeRoofDraft(1, "roof-1"), materialId: "roof", widthM: "3", lengthM: "4", lengthMode: "SLOPE_LENGTH" }], runs: [], addOns: [], contingencies: {} });
const stubs = {
  "next/link": `import React from "react"; export default function Link({onClick,prefetch,...props}) {return React.createElement("a",{...props,onClick(event){onClick?.(event);if(event.defaultPrevented)return;event.preventDefault();history.pushState(null,"",props.href);}});}`,
  "next/navigation": `import {useSyncExternalStore,useMemo} from "react";
    for(const key of ["pushState","replaceState"]){const original=history[key].bind(history);history[key]=(...args)=>{original(...args);dispatchEvent(new PopStateEvent("popstate"));};}
    const subscribe=cb=>{addEventListener("popstate",cb);return()=>removeEventListener("popstate",cb)};
    const router={push:href=>history.pushState(null,"",href),replace:href=>history.replaceState(null,"",href)};
    export const useRouter=()=>router;
    export const useSearchParams=()=>{const search=useSyncExternalStore(subscribe,()=>location.search);return useMemo(()=>new URLSearchParams(search),[search]);};`,
  "next/dynamic": `import {lazy} from "react";export default function dynamic(load){return lazy(async()=>({default:await load()}))}`,
  "app-shell": `export const useCurrentUser=()=>({id:"fixture-staff",role:"OWNER"});`,
  "screen-refresh": `export const useScreenRefresh=()=>{};`,
  "preferences": `import {DEFAULT_USER_PREFERENCES} from "@/lib/user-preferences"; export const useUserPreferences=()=>({...DEFAULT_USER_PREFERENCES,estimatorRedirectToDrafts:sessionStorage.getItem("redirect")==="true"});`,
};
const result = await build({ entryPoints: ["scripts/quotation-preview-browser-fixture.tsx"], bundle: true, write: false,
  jsx: "automatic", platform: "browser", define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [{ name: "fixture-boundaries", setup(build) {
    build.onResolve({ filter: /^next\/(link|navigation|dynamic)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
    build.onResolve({ filter: /^@\/components\/(app-shell|screen-refresh|user-preferences-provider)$/ }, ({ path }) => ({ path: path.endsWith("user-preferences-provider") ? "preferences" : path.split("/").at(-1), namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: stubs[path], resolveDir: root }));
  } }],
});
const css = (await postcss([tailwind({ base: root })]).process(await fs.readFile("app/globals.css", "utf8"), { from: path.join(root, "app/globals.css") })).css;
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script>window.quotationFixture=${JSON.stringify({ materials, draft })}</script><script src="/fixture.js"></script></body></html>`;
const stamp = "2026-11-06T00:00:00.000Z";
let missing = false, unavailable = false, delay = 0, stale = false, previewReads = 0, creates = 0, created = null, lastBody = null;
function preview() {
  const { quotation } = panelPreviewFixture(true);
  const { totalAmount, items, calculationSnapshot, gutterRun } = quotation;
  return { clientName: draft.clientName, clientPhone: draft.clientPhone, totalAmount, items, calculationSnapshot, gutterRun, draftId: "saved-specific", updatedAt: stamp };
}
const server = http.createServer(async (req, res) => {
  if (req.url === "/fixture.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(result.outputFiles[0].text); }
  const json = (body, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url.startsWith("/api/")) {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    if (req.url.endsWith("/preview")) {
      previewReads++; if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return missing ? json({ error: "This draft is no longer available. Check Drafts and Active." }, 404)
        : unavailable ? json({ error: "This product is unavailable. Edit the saved estimate." }, 400) : json(preview());
    }
    if (req.url.endsWith("/issue")) {
      creates++; lastBody = body;
      if (stale) return json({ error: "This draft changed. Review its latest version." }, 409);
      created = panelPreviewFixture(true).quotation;
      created.clientName = draft.clientName; created.clientPhone = draft.clientPhone;
      created.id = "created-specific"; created.status = "Pending"; created.sale = null;
      created.items[0].unitPriceSnapshot += 15; created.items[0].subtotal += 15;
      created.totalAmount += 15;
      return json(created, 201);
    }
    if (req.url === "/api/estimator/calculate") return json(panelPreviewFixture(true).result);
    if (req.url === "/api/quotation-drafts" && req.method === "POST") return json({ id: "saved-specific", updatedAt: stamp }, 201);
    if (req.url.startsWith("/api/quotation-drafts?")) return json(created ? [] : [{ id: "saved-specific", clientName: draft.clientName, createdAt: stamp, updatedAt: stamp }]);
    if (req.url === "/api/quotations/created-specific") return json(created);
    if (req.url.startsWith("/api/quotations?")) return json(created ? [{ ...created, itemCount: created.items.length }] : []);
    return json({ error: "Unknown fixture API" }, 404);
  }
  res.writeHead(200, { "Content-Type": "text/html" }); res.end(html);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const errors = [];
let cases = 0;
const finishAnimations = page => page.evaluate(async () => { await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))); });
try {
  for (const redirect of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 650 } });
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(value => sessionStorage.setItem("redirect", String(value)), redirect);
    await page.goto(`${origin}/estimator?seed=1`);
    await page.getByRole("button", { name: "Calculate", exact: true }).click();
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await page.waitForURL(redirect ? "**/quotations?view=drafts" : "**/estimator");
    if (!redirect) assert.equal(await page.locator("#client-name").inputValue(), "");
    await page.locator("[data-sonner-toast]").filter({ hasText: "Draft saved." }).getByRole("button", { name: "Preview", exact: true }).click();
    await page.waitForURL("**/quotations?view=drafts&draftId=saved-specific");
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Draft — prices recalculated from the current catalog", { exact: true }).waitFor();
    await dialog.getByRole("heading", { name: draft.clientName, exact: true }).waitFor();
    await dialog.getByRole("heading", { name: "Project measurements", exact: true }).waitFor();
    assert.equal(await dialog.getByText("Date issued", { exact: true }).count(), 0);
    assert.equal(await dialog.getByRole("button", { name: /PDF|receipt/i }).count(), 0);
    assert.equal(creates, 0);
    await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    await page.getByRole("link", { name: "Preview", exact: true }).click();
    await page.getByRole("dialog").getByText("Draft total", { exact: true }).waitFor();
    await page.getByRole("dialog").getByRole("link", { name: "Edit estimate", exact: true }).click();
    await page.waitForURL("**/estimator?draftId=saved-specific");
    assert.equal(await page.locator("#client-name").inputValue(), draft.clientName);
    await page.close(); cases++;
  }
  for (const size of [{ width: 1366, height: 650 }, { width: 390, height: 568 }, { width: 320, height: 480 }]) {
    const page = await browser.newPage({ viewport: size }); page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/quotations?view=drafts&draftId=saved-specific`);
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Draft total", { exact: true }).waitFor();
    await finishAnimations(page);
    assert.equal(await dialog.locator('[data-slot="dialog-title"]').evaluate(node => node === document.activeElement), true);
    await dialog.getByRole("button", { name: "Create quotation", exact: true }).focus();
    const metrics = await dialog.evaluate(node => {
      const r = node.getBoundingClientRect(); const button = [...node.querySelectorAll("button")].find(b => b.textContent === "Create quotation").getBoundingClientRect();
      return { left: r.left, right: r.right, bottom: r.bottom, buttonBottom: button.bottom, width: innerWidth, height: innerHeight, overflow: node.scrollWidth > node.clientWidth };
    });
    assert.ok(metrics.left >= 0 && metrics.right <= size.width + 1 && metrics.bottom <= size.height + 1 && metrics.buttonBottom <= size.height, JSON.stringify(metrics));
    assert.equal(metrics.overflow, false);
    const details = dialog.locator(".overflow-y-auto");
    await details.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await dialog.getByRole("heading", { name: "Project measurements", exact: true }).scrollIntoViewIfNeeded();
    assert.equal(await dialog.getByRole("heading", { name: "Project measurements", exact: true }).isVisible(), true);
    await details.evaluate(node => { node.scrollTop = 0; });
    await page.screenshot({ path: path.join(outputDir, `draft-${size.width}.png`) });
    await page.close(); cases++;
  }
  const page = await browser.newPage({ viewport: { width: 1366, height: 650 }, acceptDownloads: true }); page.on("pageerror", error => errors.push(error.message));
  delay = 250;
  await page.goto(`${origin}/quotations?view=drafts`);
  await page.getByRole("button", { name: "Create quotation", exact: true }).click();
  await page.getByLabel("Loading draft preview").waitFor();
  await page.getByRole("dialog", { name: "Create this quotation?", exact: true }).waitFor(); delay = 0;
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(creates, 0);
  assert.equal(new URL(page.url()).searchParams.get("view"), "drafts");
  await page.getByRole("button", { name: "Create quotation", exact: true }).click();
  await page.getByRole("dialog", { name: "Create this quotation?", exact: true }).waitFor();
  stale = true;
  await page.getByRole("dialog", { name: "Create this quotation?", exact: true }).getByRole("button", { name: "Create quotation", exact: true }).click();
  await page.getByText("This draft changed. Review its latest version.", { exact: true }).waitFor();
  await page.getByRole("dialog", { name: "Create this quotation?", exact: true }).waitFor();
  assert.equal(await page.getByRole("dialog").getByText("Draft total", { exact: true }).count(), 0);
  assert.equal(creates, 1); assert.equal(created, null); stale = false;
  await page.getByRole("dialog", { name: "Create this quotation?", exact: true }).getByRole("button", { name: "Create quotation", exact: true }).click();
  await page.waitForURL("**/quotations?view=active");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.locator("[data-sonner-toast]").filter({ hasText: "Quotation created." }).getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByText("Catalog values changed since the draft preview", { exact: true }).waitFor();
  assert.equal(lastBody.expectedUpdatedAt, stamp); assert.equal(creates, 2);
  await page.getByRole("dialog").getByText("Ready for customer review", { exact: true }).waitFor();
  await finishAnimations(page);
  await page.screenshot({ path: path.join(outputDir, "created-review.png") });
  const download = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: "Download PDF", exact: true }).click();
  const file = await download; assert.ok(file.suggestedFilename().endsWith(".pdf"));
  await file.saveAs(path.join(outputDir, "created-quotation.pdf"));
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first().click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  cases++;
  for (const mode of ["missing", "unavailable"]) {
    missing = mode === "missing"; unavailable = mode === "unavailable";
    await page.goto(`${origin}/quotations?view=drafts&draftId=saved-specific`);
    await page.getByRole("dialog").getByText(mode === "missing" ? "This draft is no longer available. Check Drafts and Active." : "This product is unavailable. Edit the saved estimate.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("dialog").getByRole("button", { name: "Create quotation", exact: true }).count(), 0);
    missing = false; unavailable = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("dialog").getByText("Draft total", { exact: true }).waitFor(); cases++;
  }
  await page.close();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ cases, previewReads, creates, runtimeErrors: errors.length, outputDir }));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
