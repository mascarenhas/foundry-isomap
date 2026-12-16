import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "../../tests/lib/png.mjs";
import { scanAsset } from "../scripts/privacy.mjs";
import { SITE_ORIGIN, navManifest } from "../scripts/pages.mjs";
import { client, root, withSite, renderer } from "./host.mjs";

const nav = navManifest(readFileSync("site/content/nav.json", "utf8"));
const manifest = "https://github.com/mascarenhas/foundry-isomap/releases/latest/download/module.json";
const hash = data => createHash("sha256").update(data).digest("hex");
const read = name => readFileSync(join(root, name));
const evidence = "build/verify/site";
mkdirSync(evidence, { recursive: true });

async function crawl({ origin, assets }) {
  const types = { png: /image\/png/, webp: /image\/webp/, mjs: /javascript/, css: /text\/css/, html: /text\/html/ };
  const samples = [...assets].filter(f => f.startsWith("samples/") && f !== "samples/index.html");
  assert.deepEqual(samples, ["arcane-library.isomap.webp", "doc.webp", "duster.webp", "kenney-adventurer.webp",
    "preserved.webp", "preserved_mercenary.webp", "scifi-dungeon.isomap.webp", "smoca.webp", "sparky.webp", "wraith.webp"].map(f => `samples/${f}`));
  assert.ok(![...assets].some(name => /(?:\.worker\.mjs|\.wasm$|\.wasm\.map|\.rockspec|\.titan(?:-|$)|capture\.bindings|^(?:module|examples|tests|build|packages|\.agent)\/)/.test(name)));
  // Verify app shells share identical minimal full-viewport structure (zero <header>, empty #studio-panel).
  for (const rel of ["editor/index.html", "pt-br/editor/index.html", "tokens/index.html", "pt-br/tokens/index.html"]) {
    const html = read(rel).toString("utf8");
    assert.ok(!html.includes("<header"), `${rel}: app must not include HTML header`);
    assert.match(html, /<main id="studio-panel" class="studio-panel"><\/main>/);
    assert.equal(html.includes('id="map-viewport-guard"'), rel.includes("editor/"));
  }
  for (const name of assets) {
    const expected = read(name);
    scanAsset(name, expected);
    if (name === "_headers" || name === "_redirects") continue;
    const path = `/${name}`.replace(/\/index\.html$/, "/");
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    const mime = types[name.split(".").at(-1)];
    if (mime) assert.match(response.headers.get("content-type"), mime, path);
    const actual = Buffer.from(await response.arrayBuffer());
    assert.equal(hash(actual), hash(expected), `Public bytes changed at ${path}`);
  }
  console.log(`Verified all ${assets.size - 2} public responses against staged bytes; two-app shells & bilingual parity OK`);
}

async function sampleImages(browser, site) {
  const { page, close } = await client(browser, site);
  try {
    await page.goto("/samples/");
    const samples = [...site.assets].filter(name => name.startsWith("samples/") && name.endsWith(".webp"));
    const decoded = await page.evaluate(async names => {
      const results = [];
      const text = new TextDecoder();
      const decodeImage = async (bytes, name) => {
        const blob = new Blob([bytes], { type: "image/webp" });
        const bitmap = await createImageBitmap(blob);
        const url = URL.createObjectURL(blob);
        try {
          const image = new Image();
          image.src = url;
          await image.decode();
          if (image.naturalWidth !== bitmap.width || image.naturalHeight !== bitmap.height) {
            throw Error(`Standard readers disagree on ${name}`);
          }
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          if (text.decode(bytes.subarray(12, 16)) === "VP8X") {
            const side = at => 1 + bytes[at] + (bytes[at + 1] << 8) + (bytes[at + 2] << 16);
            if (bitmap.width !== side(24) || bitmap.height !== side(27)) throw Error(`Wrong WebP canvas in ${name}`);
          }
          results.push({ name, width: bitmap.width, height: bitmap.height });
          for (let at = 12; at < bytes.length;) {
            const size = view.getUint32(at + 4, true), start = at + 8;
            if (text.decode(bytes.subarray(at, at + 4)) === "ISOF") {
              const len = view.getUint16(start + 2, true);
              const file = text.decode(bytes.subarray(start + 8, start + 8 + len));
              if (file.endsWith(".webp")) {
                if (bytes[start + 1] !== 0) throw Error(`Compressed nested image in ${name}/${file}`);
                await decodeImage(bytes.subarray(start + 8 + len, start + size), `${name}/${file}`);
              }
            }
            at = start + size + (size & 1);
          }
        } finally {
          URL.revokeObjectURL(url);
          bitmap.close();
        }
      };
      for (const name of names) {
        const response = await fetch(`/${name}`);
        if (!response.ok) throw Error(`Missing sample ${name}: ${response.status}`);
        await decodeImage(new Uint8Array(await response.arrayBuffer()), name);
      }
      return results;
    }, samples);
    for (const name of samples) assert.ok(decoded.some(image => image.name === name), `Undecoded sample ${name}`);
    console.log(`Chromium <img> and createImageBitmap decoded ${decoded.length} published WebP images, including nested sheets`);
  } finally { await close(); }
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

async function inspection(page, row, width) {
  const result = await page.evaluate(async () => {
    const bad = [];
    await document.fonts.ready;
    const links = Array.from(document.querySelectorAll("a[href]"), link => link.href);
    const ids = Array.from(document.querySelectorAll("[id]"), element => element.id);
    const navLinks = Array.from(document.querySelectorAll('nav.site-nav a'), e => e.pathname);
    const hreflang = Object.fromEntries(
      Array.from(document.querySelectorAll('link[rel="alternate"][hreflang]'), el => [el.hreflang, el.getAttribute("href")]),
    );
    const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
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
    for (const cta of document.querySelectorAll(".hero-actions a, .copy-btn, .nav-toggle, .map-viewport-guard-actions a")) {
      if (!cta.getClientRects().length) continue;
      cta.scrollIntoView({ behavior: "instant", block: "center", inline: "center" });
      const r = cta.getBoundingClientRect();
      if (r.width < 18 || r.height < 18 || !cta.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) {
        bad.push(`CTA obscured: ${cta.textContent.trim()}`);
      }
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    return { bad, content, navLinks, ids, links, hreflang, canonical, htmlLang: document.documentElement.lang };
  });
  assert.deepEqual(result.bad, [], `${width} ${row.path}`);
  assert.equal(result.htmlLang, row.lang, `html lang on ${row.path}`);
  assert.equal(result.canonical, `${SITE_ORIGIN}${row.path}`, `canonical on ${row.path}`);
  assert.ok(result.hreflang.en && result.hreflang["pt-BR"] && result.hreflang["x-default"] === result.hreflang.en, `hreflang on ${row.path}`);
  if (row.layout !== "app") {
    assert.deepEqual(
      result.navLinks,
      nav.filter(entry => entry.lang === row.lang && entry.group !== "hidden").map(entry => entry.path),
      `navigation on ${row.path}`,
    );
  }
  if (["/", "/pt-br/", "/install/", "/pt-br/install/"].includes(row.path)) {
    assert.ok(result.content.includes(manifest), `${row.path}: install manifest`);
  }
  return result;
}

async function viewports(browser, site) {
  for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
    const { page, gets, close } = await client(browser, site, { viewport: { width, height }, reducedMotion: "reduce" });
    const ids = new Map(), links = new Set();
    try {
      for (const row of nav) {
        const beforeGets = gets.length;
        const response = await page.goto(row.path);
        assert.equal(response.status(), 200, row.path);
        if (row.layout === "app") {
          const isMap = row.path.endsWith("/editor/");
          const expectGuard = isMap && (width < 768 || height < 500 || (width < 900 && height > width));
          if (expectGuard) {
            await page.waitForSelector("[data-guarded=true]", { timeout: 10000 });
            const pageGets = gets.slice(beforeGets);
            assert.equal(pageGets.filter(p => p.endsWith(".wasm.bin")).length, 0, `${row.path}: guarded phone must not fetch Wasm`);
          } else {
            await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
            await renderer(page);
            const pageGets = gets.slice(beforeGets);
            assert.equal(pageGets.filter(p => p.includes(".wasm.trace")).length, 0, `${row.path}: 0 B cold trace`);
          }
        }
        const result = await inspection(page, row, width);
        ids.set(row.path, new Set(result.ids));
        for (const href of result.links) links.add(href);
        if (["/", "/pt-br/", "/editor/", "/tokens/", "/pt-br/tokens/", "/gallery/"].includes(row.path)) {
          await screenshot(page, `${width}-${row.path.split("/").filter(Boolean).join("-") || "home"}`);
        }
        if (row.path === "/" || row.path === "/pt-br/") await keyboard(page, width);
        if (row.path === "/gallery/" || row.path === "/pt-br/gallery/") await gallery(page);
      }
      for (const link of links) {
        const url = new URL(link);
        if (url.origin !== site.origin) { assert.equal(url.protocol, "https:"); continue; }
        const pageIds = ids.get(url.pathname);
        assert.ok(pageIds || site.assets.has(url.pathname.slice(1)), `Broken public link: ${link}`);
        if (url.hash) assert.ok(pageIds?.has(decodeURIComponent(url.hash.slice(1))), `Missing public fragment: ${link}`);
      }
      console.log(`Site ${width}×${height}: ${nav.length} pages, ${links.size} distinct links; focus, lightbox, CTAs, hreflang and scroll OK`);
    } finally { await close(); }
  }
}

async function localeSwitching(browser, site) {
  // Explicit click on PT-BR saves isomap.lang and root `/` then auto-redirects to `/pt-br/`.
  const { page, close } = await client(browser, site, { viewport: { width: 1440, height: 900 } });
  try {
    await page.goto("/guide/#pointer-controls");
    await page.locator('.lang-switch a[data-set-lang="pt-BR"]').click();
    await page.waitForURL("**/pt-br/guide/#pointer-controls");
    assert.equal(await page.evaluate(() => localStorage.getItem("isomap.lang")), "pt-BR");
    await page.goto("/");
    await page.waitForURL("**/pt-br/");
    await page.locator('.lang-switch a[data-set-lang="en"]').click();
    await page.waitForURL(url => new URL(url).pathname === "/");
    assert.equal(await page.evaluate(() => localStorage.getItem("isomap.lang")), "en");
  } finally { await close(); }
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
  await sampleImages(browser, site);
  await viewports(browser, site);
  await localeSwitching(browser, site);
  if (!site.live) dryRuns(site.assets);
});
console.log("PUBLIC_SITE_VERIFIED");
