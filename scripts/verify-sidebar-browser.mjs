// Verifies the production app shell, toolbar, and sidebar with isolated fixture APIs.
// Run with Playwright installed, or set SIDEBAR_PLAYWRIGHT_MODULE to its module URL.
import { build } from "esbuild";
import fs from "node:fs/promises";
import http from "node:http";
import assert from "node:assert/strict";
import path from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";

const { chromium } = await import(process.env.SIDEBAR_PLAYWRIGHT_MODULE ?? "playwright");
const root = process.cwd();
const outputDir = path.resolve(process.env.SIDEBAR_BROWSER_OUTPUT_DIR ?? "node_modules/.cache/phase-2-sidebar-browser");
await fs.mkdir(outputDir, { recursive: true });
const stubs = {
  "next/link": `import React from "react"; export default function Link({onClick,prefetch,...props}) {
    return React.createElement("a",{...props,onClick(event){onClick?.(event);event.preventDefault();history.pushState(null,"",props.href);dispatchEvent(new PopStateEvent("popstate"));}});
  }`,
  "next/navigation": `import {useSyncExternalStore} from "react";
    const subscribe = callback => {addEventListener("popstate", callback);return () => removeEventListener("popstate", callback)};
    export const usePathname = () => useSyncExternalStore(subscribe, () => location.pathname, () => "/manual");
    const navigate = href => {history.pushState(null,"",href);dispatchEvent(new PopStateEvent("popstate"));};
    const router = {refresh(){},push:navigate,replace:navigate};
    export const useRouter = () => router;`,
  "next/image": 'import React from "react"; export default function Image(props){return React.createElement("img",props)}',
};
const result = await build({
  entryPoints: ["scripts/sidebar-browser-fixture.tsx"], bundle: true, write: false,
  jsx: "automatic", platform: "browser",
  define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
  plugins: [{ name: "fixture-boundaries", setup(build) {
    build.onResolve({ filter: /^next\/(link|image|navigation)$/ }, ({ path }) => ({ path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({ contents: stubs[path], resolveDir: root }));
  } }],
});
const css = (await postcss([tailwind({ base: root })]).process(await fs.readFile("app/globals.css", "utf8"), { from: path.join(root, "app/globals.css") })).css;
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script src="/fixture.js"></script></body></html>`;
const server = http.createServer(async (req, res) => {
  if (req.url === "/fixture.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(result.outputFiles[0].text); }
  if (req.url === "/blank_profilepic.svg") { res.writeHead(200, { "Content-Type": "image/svg+xml" }); return res.end(await fs.readFile("public/blank_profilepic.svg")); }
  if (req.url.startsWith("/api/recent-activity")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ category: new URL(req.url, "http://fixture").searchParams.get("category"), items: [] }));
  }
  if (req.url.startsWith("/api/search")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ results: [], unavailableGroups: [] }));
  }
  res.writeHead(200, { "Content-Type": "text/html" }); res.end(html);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const errors = [];
let cases = 0;

async function verify(page, { width, height, role, collapsed, zoom = 1 }) {
  const mobile = width < 768;
  const label = `${role} ${collapsed ? "collapsed" : "expanded"} ${width}x${height} zoom=${zoom}`;
  const toolbar = page.locator("[data-app-toolbar]");
  const help = toolbar.getByRole("link", { name: "Help", exact: true });
  const drawerTrigger = toolbar.getByRole("button", { name: "Toggle Sidebar", exact: true });
  const sidebar = page.locator(mobile ? '[data-slot="sidebar"][data-mobile="true"]' : '[data-slot="sidebar-inner"]');
  const content = sidebar.getByRole("navigation", { name: "Main navigation" });
  const footer = sidebar.locator('[data-slot="sidebar-footer"]');
  await help.waitFor();
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
  });
  assert.equal(await page.locator('a[href="/manual"]').count(), 1, `${label}: one Help link`);
  assert.equal(await help.getAttribute("aria-current"), "page", label);
  assert.equal(await help.getAttribute("data-active"), "true", label);

  // Use the real search, activity, refresh, account, and Help controls to catch toolbar crowding.
  const toolbarMetrics = await toolbar.evaluate(node => {
    const controls = [...node.querySelectorAll("button,input,a,summary")].filter(element => element.checkVisibility()).map(element => {
      const rect = element.getBoundingClientRect();
      return { label: element.getAttribute("aria-label") ?? element.textContent, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    }).filter(rect => rect.width && rect.height);
    const help = node.querySelector('a[href="/manual"]');
    const actions = [...help.parentElement.children].filter(element => element.matches("a,button,details"));
    const helpIndex = actions.indexOf(help);
    return { controls, height: node.getBoundingClientRect().height, width: innerWidth,
      ordered: actions[helpIndex - 1]?.getAttribute("aria-label") === "Refresh page data" && actions[helpIndex + 1]?.tagName === "DETAILS",
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  assert.equal(toolbarMetrics.height, 64, `${label}: existing header height`);
  assert.ok(toolbarMetrics.ordered, `${label}: Help between Refresh and account`);
  assert.equal(toolbarMetrics.horizontalOverflow, false, `${label}: no page overflow`);
  for (const rect of toolbarMetrics.controls) {
    assert.ok(rect.left >= 0 && rect.right <= toolbarMetrics.width + 1 && rect.top >= 0 && rect.bottom <= 65, `${label}: toolbar control in view ${JSON.stringify(rect)}`);
    assert.ok(rect.width >= 44 && rect.height >= 44, `${label}: usable toolbar target ${rect.label}`);
  }
  const ordered = toolbarMetrics.controls.toSorted((a, b) => a.left - b.left);
  for (let i = 1; i < ordered.length; i++) assert.ok(ordered[i - 1].right <= ordered[i].left + 1, `${label}: no overlapping toolbar controls`);
  await help.hover();
  await page.getByRole("tooltip", { name: "Help", exact: true }).waitFor();
  await page.mouse.move(width - 1, 80);
  await toolbar.getByRole("button", { name: "Refresh page data", exact: true }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await help.evaluate(node => node === document.activeElement && node.matches(":focus-visible") && getComputedStyle(node).boxShadow !== "none"), true, `${label}: keyboard reaches Help from Refresh`);
  await page.keyboard.press("Tab");
  assert.equal(await toolbar.locator("summary").evaluate(node => node === document.activeElement), true, `${label}: account follows Help`);
  // Activate Help with the keyboard and verify active state changes without involving the sidebar.
  await help.focus(); await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/manual`);

  if (width < 640) {
    await toolbar.getByRole("button", { name: "Search the system", exact: true }).click();
    await page.getByRole("dialog", { name: "Search the system", exact: true }).waitFor();
    await page.getByRole("button", { name: "Close search", exact: true }).click();
  }
  await toolbar.getByRole("button", { name: "Recent activity", exact: true }).click();
  await page.getByRole("button", { name: "Close recent activity", exact: true }).click();
  await toolbar.getByRole("button", { name: "Refresh page data", exact: true }).click();

  if (mobile) await drawerTrigger.click();
  await content.waitFor();
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
  });
  assert.equal(await sidebar.locator('a[href="/manual"]').count(), 0, `${label}: Help removed from sidebar`);
  const metrics = await sidebar.evaluate(node => {
    const body = node.querySelector('[data-slot="sidebar-content"]');
    const footer = node.querySelector('[data-slot="sidebar-footer"]');
    const rect = node => { const { x, y, width, height, bottom, right } = node.getBoundingClientRect(); return { x, y, width, height, bottom, right }; };
    return {
      body: rect(body), footer: rect(footer),
      overflow: getComputedStyle(body).overflowY, scrollbar: getComputedStyle(body).scrollbarWidth,
      scrollbarGutter: body.offsetWidth - body.clientWidth,
      scrolls: body.scrollHeight > body.clientHeight + 1,
      horizontalOverflow: body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth,
      viewportHeight: innerHeight,
    };
  });
  assert.equal(metrics.overflow, "auto", `${label}: scroll enabled`);
  assert.notEqual(metrics.scrollbar, "none", `${label}: discoverable scrollbar`);
  assert.ok(metrics.scrollbarGutter > 0, `${label}: space reserved for a visible scrollbar`);
  assert.equal(metrics.horizontalOverflow, false, `${label}: no horizontal clipping`);
  assert.ok(metrics.body.bottom <= metrics.footer.y + 1, `${label}: no footer overlap`);
  assert.ok(metrics.footer.y >= 0 && metrics.footer.bottom <= metrics.viewportHeight + 1, `${label}: footer in viewport`);

  // Traverse the real tab order, including offscreen items; focus must scroll them into view.
  await sidebar.locator('[data-slot="sidebar-trigger"]').focus();
  const expected = await content.locator("a").evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
  assert.equal(expected.length, role === "EMPLOYEE" ? 6 : 9, label);
  assert.equal(expected.includes("/admin/users"), role !== "EMPLOYEE", label);
  for (const href of expected) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const node = document.activeElement;
      const { top, bottom, left, right } = node.getBoundingClientRect();
      const body = node.closest('[data-slot="sidebar-content"]');
      const box = body?.getBoundingClientRect();
      return { href: node.getAttribute("href"), visible: node.matches(":focus-visible") && getComputedStyle(node).boxShadow !== "none",
        inView: top >= (box?.top ?? 0) - 1 && bottom <= (box?.bottom ?? innerHeight) + 1 && left >= 0 && right <= innerWidth };
    });
    assert.equal(focused.href, href, `${label}: tab order`);
    assert.ok(focused.visible && focused.inView, `${label}: visible keyboard focus ${href}`);
  }
  await page.keyboard.press("Tab");
  assert.ok((await page.evaluate(() => document.activeElement.getAttribute("aria-label")))?.startsWith("Appearance:"), `${label}: Appearance reachable`);

  if (metrics.scrolls) {
    await content.evaluate(node => { node.scrollTop = 0; });
    await content.hover(); await page.mouse.wheel(0, 500);
    await page.waitForFunction(() => document.querySelector('[data-slot="sidebar-content"]').scrollTop > 0);
  }
  // Exercise Appearance in its final footer position.
  await footer.getByRole("button", { name: /^Appearance:/ }).click();
  await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
  await page.getByRole("menu").waitFor({ state: "hidden" });
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})));
  });
  if (mobile) await sidebar.getByRole("button", { name: "Toggle Sidebar", exact: true }).click();
  if (mobile) await sidebar.waitFor({ state: "hidden" });
  assert.ok(await help.isVisible(), `${label}: Help available after closing the drawer`);
  if (role === "OWNER" && ([620, 568, 310, 480].includes(height) || zoom !== 1)) {
    await page.screenshot({ path: path.join(outputDir, `sidebar-${collapsed ? "collapsed" : "expanded"}-${width}x${height}-zoom${zoom}.png`) });
  }
  if (mobile) await drawerTrigger.click();
  await content.locator('a[href="/materials"]').click();
  await page.waitForURL(`${origin}/materials`);
  if (mobile) {
    await sidebar.waitFor({ state: "hidden" });
    assert.ok(await help.isVisible(), `${label}: Help remains available after mobile navigation`);
  }
  assert.equal(await help.getAttribute("aria-current"), null, `${label}: inactive Help`);
  if (mobile) await drawerTrigger.click();
  assert.equal(await content.locator('a[href="/materials"]').getAttribute("aria-current"), "page", `${label}: active sidebar destination`);
  if (mobile) {
    await sidebar.getByRole("button", { name: "Toggle Sidebar", exact: true }).click();
    await sidebar.waitFor({ state: "hidden" });
  }
  await help.focus(); await page.keyboard.press("Enter");
  await page.waitForURL(`${origin}/manual`);
  assert.equal(await help.getAttribute("aria-current"), "page", `${label}: Help reactivates`);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await page.evaluate(() => scrollY > 0), `${label}: fixture exercises page scrolling`);
  const stickyHelp = await help.boundingBox();
  assert.ok(stickyHelp.y >= 0 && stickyHelp.y + stickyHelp.height <= 65, `${label}: Help stays visible when the page scrolls`);
  await page.evaluate(() => scrollTo(0, 0));
  cases++;
  if (process.env.SIDEBAR_BROWSER_DEBUG) console.log(`PASS ${label}`);
}

try {
  // 150% and 200% CSS viewport equivalents of 1366x620 are included.
  for (const [width, height] of process.env.SIDEBAR_BROWSER_ZOOM_ONLY ? [] : [[1366, 900], [1366, 620], [1366, 568], [1366, 420], [1366, 320], [1280, 568], [1279, 568], [1024, 568], [768, 568], [640, 568], [639, 568], [390, 844], [390, 568], [320, 480], [910, 413], [683, 310]]) {
    for (const role of ["OWNER", "ADMIN", "EMPLOYEE"]) {
      for (const collapsed of [false, true]) {
        const context = await browser.newContext({ viewport: { width: Math.max(1024, width), height } });
        const page = await context.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(`${origin}/manual?role=${role}`);
        await page.locator('[data-slot="sidebar-inner"]').waitFor();
        if (collapsed) {
          await page.locator('[data-slot="sidebar-header"]').getByRole("button", { name: "Toggle Sidebar" }).click();
          await page.locator('[data-state="collapsed"][data-slot="sidebar"]').waitFor();
        }
        await page.setViewportSize({ width, height });
        await verify(page, { width, height, role, collapsed });
        await context.close();
      }
    }
    console.log(`PASS ${width}x${height}: all roles/states, toolbar fit, Help, scrollbar, keyboard, search/activity/refresh, appearance, mobile navigation`);
  }

  // Use Chrome's actual persisted page-zoom preference in a disposable profile.
  // This changes devicePixelRatio and the layout viewport, unlike pinch zoom.
  // Preference: https://github.com/chromium/chromium/blob/main/chrome/common/pref_names.h
  for (const zoom of [1.5, 2]) {
    const profile = await fs.mkdtemp(path.join(outputDir, `zoom-${zoom}-`));
    await fs.mkdir(path.join(profile, "Default"));
    await fs.writeFile(path.join(profile, "Default", "Preferences"), JSON.stringify({
      partition: { default_zoom_level: { x: Math.log(zoom) / Math.log(1.2) } },
    }));
    const context = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: true, viewport: { width: 2048, height: 620 } });
    try {
      for (const role of ["OWNER", "ADMIN", "EMPLOYEE"]) {
        for (const collapsed of [false, true]) {
          const page = await context.newPage();
          page.on("pageerror", error => errors.push(error.message));
          await page.setViewportSize({ width: 2048, height: 620 });
          await page.goto(`${origin}/manual?role=${role}`);
          if (collapsed) await page.locator('[data-slot="sidebar-header"]').getByRole("button", { name: "Toggle Sidebar" }).click();
          await page.setViewportSize({ width: 1366, height: 620 });
          const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }));
          assert.ok(Math.abs(viewport.dpr - zoom) < 0.01, "Actual Chrome page zoom applied");
          assert.ok(Math.abs(viewport.width - 1366 / zoom) <= 1, "Zoom reduced the CSS layout viewport");
          await verify(page, { ...viewport, role, collapsed, zoom });
          await page.close();
        }
      }
      console.log(`PASS actual ${zoom * 100}% Chrome zoom at 1366x620: all roles and sidebar states`);
    } catch (error) {
      const page = context.pages().at(-1);
      if (page) await page.screenshot({ path: path.join(outputDir, "zoom-failure.png") });
      throw error;
    } finally {
      await context.close();
      // Only remove the generated profile inside this run's output directory.
      assert.ok(path.resolve(profile).startsWith(outputDir + path.sep));
      await fs.rm(profile, { recursive: true, force: true });
    }
  }
  assert.deepEqual(errors, []);
  console.log(`PASS ${cases} sidebar cases; zero browser runtime errors. Screenshots: ${outputDir}`);
} catch (error) {
  const page = browser.contexts().at(-1)?.pages().at(-1);
  if (page) {
    await page.screenshot({ path: path.join(outputDir, "failure.png") });
    await fs.writeFile(path.join(outputDir, "failure.html"), await page.content());
    console.log("Browser errors:", errors);
  }
  throw error;
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
}
