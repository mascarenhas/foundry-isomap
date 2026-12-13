import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "../../tests/lib/png.mjs";
import { scanAsset } from "../scripts/privacy.mjs";
import { navManifest } from "../scripts/pages.mjs";
import { client, root, withSite, renderer } from "./host.mjs";

const nav = navManifest(readFileSync("site/content/nav.json", "utf8"));
const manifest = "https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json";
const hash = data => createHash("sha256").update(data).digest("hex");
const read = name => readFileSync(join(root, name));
const evidence = "build/verify/site";
mkdirSync(evidence, { recursive: true });

async function crawl({ origin, assets }) {
  const types = { png: /image\/png/, zip: /(?:zip|octet-stream)/, mjs: /javascript/, css: /text\/css/, html: /text\/html/ };
  const samples = [...assets].filter(f => f.startsWith("samples/") && f !== "samples/index.html");
  assert.deepEqual(samples, ["arcane-library.zip", "doc.png", "duster.png", "kenney-adventurer.png",
    "preserved.png", "preserved_mercenary.png", "scifi-dungeon.zip", "smoca.png", "sparky.png", "wraith.png"].map(f => `samples/${f}`));
  assert.ok(![...assets].some(name => /(?:\.worker\.mjs|\.wasm$|\.wasm\.map|\.rockspec|\.titan(?:-|$)|capture\.bindings|^(?:module|examples|tests|build|packages|\.agent)\/)/.test(name)));
  const normalized = mode => read(`${mode}/index.html`).toString().replace(/<title>.*?<\/title>/, "").replace(`data-studio="${mode}"`, "");
  assert.equal(normalized("editor"), normalized("tuner"), "Editor and Tuner must share the same shell");
  for (const name of assets) {
    const expected = read(name);
    scanAsset(name, expected);
    if (name === "_headers") continue;
    const path = `/${name}`.replace(/\/index\.html$/, "/");
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    const mime = types[name.split(".").at(-1)];
    if (mime) assert.match(response.headers.get("content-type"), mime, path);
    const actual = Buffer.from(await response.arrayBuffer());
    assert.equal(hash(actual), hash(expected), `Public bytes changed at ${path}`);
  }
  console.log(`Verified all ${assets.size - 1} public responses against staged bytes; Studio shells match`);
}

async function screenshot(page, label) {
  const bytes = await page.screenshot({ path: `${evidence}/${label}.png` });
  const image = decode(bytes);
  const tones = new Set();
  for (let i = 0; i < image.pixels.length; i += 4 * 97) tones.add(image.pixels.readUInt32BE(i));
  assert.ok(tones.size > 64, `${label}: screenshot lacks visible content`);
}

async function keyboard(page, width) {
  await page.keyboard.press("Tab");
  assert.ok(await page.evaluate(() => document.activeElement.matches("a.skip-link:focus-visible")));
  await page.keyboard.press("Enter");
  assert.equal(new URL(page.url()).hash, "#main");
  if (width < 820) {
    const toggle = page.locator(".nav-toggle");
    await toggle.focus();
    await page.keyboard.press("Enter");
    await page.locator(".nav-open nav").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  }
}

async function gallery(page) {
  const first = page.locator(".gallery-card img").first();
  await first.focus();
  await page.keyboard.press("Enter");
  const enlarged = page.locator("dialog[open] img");
  await enlarged.waitFor({ state: "visible" });
  const src = await enlarged.getAttribute("src");
  assert.ok(src.endsWith("55-scifi-overview.png"));
  await page.keyboard.press("ArrowRight");
  assert.notEqual(await enlarged.getAttribute("src"), src);
  await page.keyboard.press("ArrowLeft");
  assert.equal(await enlarged.getAttribute("src"), src);
  await page.keyboard.press("Escape");
  await enlarged.waitFor({ state: "hidden" });
  assert.ok(await first.evaluate(element => element.matches(":focus")));
}

async function inspection(page, path, width) {
  const result = await page.evaluate(async () => {
    const bad = [];
    await document.fonts.ready;
    const links = Array.from(document.querySelectorAll("a[href]"), link => link.href);
    const ids = Array.from(document.querySelectorAll("[id]"), element => element.id);
    const nav = Array.from(document.querySelectorAll('nav[aria-label="Site"] a'), e => e.pathname);
    const content = document.body.innerText;
    await Promise.all([...document.images].filter(image => !image.closest("dialog")).map(async image => {
      image.loading = "eager";
      await image.decode();
      const box = image.getBoundingClientRect();
      if (image.alt.trim().length < 12 || image.naturalWidth < 160 || box.width < 120 || box.height < 64) bad.push(image.src);
    }));
    const wide = document.documentElement.scrollWidth - innerWidth;
    if (wide > 1) bad.push(`horizontal overflow ${wide}`);
    for (const pre of document.querySelectorAll("pre")) {
      const r = pre.getBoundingClientRect();
      if (r.right > innerWidth + 1 || r.left < -1) bad.push("code beyond viewport");
      if (pre.scrollWidth > pre.clientWidth + 1) {
        pre.scrollLeft = 20;
        if (pre.scrollLeft < 1) bad.push("long code is clipped");
        pre.scrollLeft = 0;
      }
    }
    for (const cta of document.querySelectorAll(".hero-actions a, .copy-btn, .studio-btn, [data-mode], .nav-toggle")) {
      if (!cta.getClientRects().length) continue;
      cta.scrollIntoView({ behavior: "instant", block: "center", inline: "center" });
      const r = cta.getBoundingClientRect();
      if (r.width < 18 || r.height < 18 || !cta.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
        bad.push(`CTA obscured: ${cta.textContent.trim()}`);
      }
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    return { bad, content, nav, ids, links };
  });
  assert.deepEqual(result.bad, [], `${width} ${path}`);
  assert.deepEqual(result.nav, nav.filter(entry => entry.group !== "hidden").map(entry => entry.path), `navigation on ${path}`);
  if (path === "/" || path === "/install/") assert.ok(result.content.includes(manifest), `${path}: install manifest`);
  return result;
}

async function viewports(browser, site) {
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
    const { page, close } = await client(browser, site, { viewport: { width, height }, reducedMotion: "reduce" });
    const ids = new Map(), links = new Set();
    try {
      for (const row of nav) {
        const response = await page.goto(row.path);
        assert.equal(response.status(), 200, row.path);
        if (row.layout === "studio") {
          await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
          await renderer(page);
        }
        const result = await inspection(page, row.path, width);
        ids.set(row.path, new Set(result.ids));
        for (const href of result.links) links.add(href);
        if (["/", "/editor/", "/tuner/", "/gallery/", "/docs/maps/"].includes(row.path)) {
          await screenshot(page, `${width}-${row.path.split("/").filter(Boolean).join("-") || "home"}`);
        }
        if (row.path === "/") await keyboard(page, width);
        if (row.path === "/gallery/") await gallery(page);
      }
      for (const link of links) {
        const url = new URL(link);
        if (url.origin !== site.origin) { assert.equal(url.protocol, "https:"); continue; }
        const pageIds = ids.get(url.pathname);
        assert.ok(pageIds || site.assets.has(url.pathname.slice(1)), `Broken public link: ${link}`);
        if (url.hash) assert.ok(pageIds?.has(decodeURIComponent(url.hash.slice(1))), `Missing public fragment: ${link}`);
      }
      console.log(`Site ${width}×${height}: ${nav.length} pages, ${links.size} distinct links; focus, lightbox, CTAs and scroll OK`);
    } finally { await close(); }
  }
}

function dryRuns(assets) {
  const run = args => execFileSync("cf", ["deploy", ...args, "--dry-run"], { cwd: "site", stdio: "inherit", timeout: 90000 });
  run(["../build/site"]);
  const worker = "site/.cloudflare/output/v1/workers/default";
  const config = JSON.parse(readFileSync(join(worker, "worker.config.json")));
  assert.equal(config.workersDev, false);
  assert.equal(config.previewUrls, false);
  assert.equal(config.name, "foundry-isomap");
  assert.deepEqual(config.domains, ["foundry-isomap.mascarenhas.site"]);
  assert.equal(config.entrypoint, undefined);
  assert.equal(Object.keys(config.bindings ?? {}).length, 0);
  for (const file of assets) assert.equal(hash(readFileSync(join(worker, "assets", file))), hash(read(file)), `cf staging: ${file}`);
  run(["--prebuilt"]);
}

await withSite(async (browser, site) => {
  await crawl(site);
  await viewports(browser, site);
  if (!site.live) dryRuns(site.assets);
});
console.log("PUBLIC_SITE_VERIFIED");
