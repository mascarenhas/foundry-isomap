import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright-core";

export const root = "build/site";
const mime = {
  ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".png": "image/png", ".webp": "image/webp", ".zip": "application/zip", ".svg": "image/svg+xml", ".md": "text/markdown", ".txt": "text/plain",
};
const TRACE_UNAVAILABLE_WARNING = "Titan browser trace: trace table is unavailable";

export function inventory() {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => join(f.parentPath, f.name).slice(root.length + 1)).sort();
}

// Apply every matching rule in order. Don't silently pick one of two overlapping
// cache rules: Cloudflare combines values, which the assertions below must catch.
function parseRules(source) {
  const rules = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (line.startsWith("/")) {
      assert.match(line, /^\/[^:*\s]*\*?$/);
      rules.push({ path: line, entries: [] });
      continue;
    }
    const entry = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    assert.ok(entry && rules.length, `Unsupported _headers directive: ${line}`);
    rules.at(-1).entries.push([entry[1].toLowerCase(), entry[2]]);
  }
  return url => {
    const result = {};
    for (const { path, entries } of rules) {
      if (path.endsWith("*") ? url.startsWith(path.slice(0, -1)) : path === url) {
        for (const [key, value] of entries) result[key] = result[key] ? `${result[key]}, ${value}` : value;
      }
    }
    return result;
  };
}

function parseRedirects(source) {
  const rules = [];
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^(\/\S+)\s+(\/\S+)\s+(301|302|307|308)$/.exec(trimmed);
    assert.ok(match, `Unsupported _redirects line: ${line}`);
    rules.push({ from: match[1], to: match[2], status: Number(match[3]) });
  }
  return pathname => {
    for (const rule of rules) {
      if (rule.from.endsWith("/*")) {
        const prefix = rule.from.slice(0, -1);
        if (pathname.startsWith(prefix)) return { status: rule.status, location: rule.to };
      } else if (pathname === rule.from) {
        return { status: rule.status, location: rule.to };
      }
    }
    return null;
  };
}

export async function host() {
  const assets = new Set(inventory());
  const live = process.env.SITE_ORIGIN;
  if (live) {
    const origin = new URL(live);
    assert.equal(origin.protocol, "https:");
    assert.equal(origin.host, "foundry-isomap.mascarenhas.site");
    return { origin: origin.origin, assets, live: true };
  }
  const headers = parseRules(readFileSync(join(root, "_headers"), "utf8"));
  const redirectPath = join(root, "_redirects");
  const matchRedirect = existsSync(redirectPath) ? parseRedirects(readFileSync(redirectPath, "utf8")) : () => null;
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname;
    const redir = matchRedirect(pathname);
    if (redir) {
      return res.writeHead(redir.status, { ...headers(pathname), location: redir.location + url.search }).end();
    }
    const file = pathname.slice(1) + (pathname.endsWith("/") ? "index.html" : "");
    if (assets.has(`${file}/index.html`)) {
      return res.writeHead(308, { ...headers(pathname), location: pathname + "/" + url.search }).end();
    }
    const found = file !== "_headers" && file !== "_redirects" && assets.has(file);
    const target = found ? file : "404.html";
    const body = readFileSync(join(root, target));
    res.writeHead(found ? 200 : 404, {
      ...headers(pathname),
      "content-type": mime[extname(target)] ?? "application/octet-stream",
      "content-length": body.length,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { origin: `http://127.0.0.1:${server.address().port}`, assets, live: false, server };
}

export async function checkHeaders({ origin, assets }) {
  const mapBins = [...assets].filter(file => /^apps\/map\/[0-9a-f]{64}\/map-editor\.wasm\.bin$/.test(file));
  const tokenBins = [...assets].filter(file => /^apps\/token\/[0-9a-f]{64}\/token-editor\.wasm\.bin$/.test(file));
  const mapTraces = [...assets].filter(file => /^apps\/map\/[0-9a-f]{64}\/map-editor\.wasm\.trace\.bin$/.test(file));
  const tokenTraces = [...assets].filter(file => /^apps\/token\/[0-9a-f]{64}\/token-editor\.wasm\.trace\.bin$/.test(file));
  assert.equal(mapBins.length, 1, "expected 1 hashed map-editor.wasm.bin");
  assert.equal(tokenBins.length, 1, "expected 1 hashed token-editor.wasm.bin");
  assert.equal(mapTraces.length, 1, "expected 1 hashed map-editor.wasm.trace.bin");
  assert.equal(tokenTraces.length, 1, "expected 1 hashed token-editor.wasm.trace.bin");

  for (const path of ["/editor/", "/pt-br/editor/", "/tokens/", "/pt-br/tokens/", "/apps/boot.mjs",
    `/${mapBins[0]}`, `/${tokenBins[0]}`, `/${mapTraces[0]}`, `/${tokenTraces[0]}`]) {
    const response = await fetch(origin + path, { method: "HEAD", redirect: "error" });
    assert.equal(response.status, 200, path);
    const header = key => response.headers.get(key);
    assert.equal(header("cache-control"), path.endsWith(".bin") ? "public, max-age=31536000, immutable" : "no-cache", path);
    assert.equal(header("x-content-type-options"), "nosniff");
    assert.equal(header("referrer-policy"), "no-referrer");
    const csp = header("content-security-policy");
    for (const rule of ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'none'",
      "object-src 'none'", "connect-src 'self'", "frame-ancestors 'none'"]) {
      assert.ok(csp?.split(/;\s*/).includes(rule), `Missing ${rule} in ${csp}`);
    }
    if (path.endsWith(".mjs")) assert.match(header("content-type"), /javascript/);
    if (path.endsWith(".bin")) assert.equal(header("content-encoding"), null);
  }
  for (const bad of ["/_headers", "/_redirects", "/missing-studio-asset.js"]) {
    const r = await fetch(origin + bad);
    assert.equal(r.status, 404, bad);
    assert.match(await r.text(), /Page Not Found/);
  }
  for (const path of ["editor", "tokens", "docs/maps", "pt-br/editor", "pt-br/tokens"]) {
    const r = await fetch(`${origin}/${path}`, { redirect: "manual" });
    assert.ok([301, 302, 307, 308].includes(r.status), `Expected canonical redirect: ${path}`);
    assert.equal(new URL(r.headers.get("location"), origin).pathname, `/${path}/`);
  }
  for (const [legacy, dest] of [
    ["/tuner", "/tokens/"],
    ["/tuner/", "/tokens/"],
    ["/tuner/legacy", "/tokens/"],
    ["/pt-br/tuner", "/pt-br/tokens/"],
    ["/pt-br/tuner/", "/pt-br/tokens/"],
    ...["arcane-library", "scifi-dungeon"].map(name => [`/samples/${name}.zip`, `/samples/${name}.isomap.webp`]),
    ...["kenney-adventurer", "duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"]
      .map(name => [`/samples/${name}.png`, `/samples/${name}.webp`]),
  ]) {
    const r = await fetch(`${origin}${legacy}`, { redirect: "manual" });
    assert.equal(r.status, 301, `Expected 301 redirect for ${legacy}`);
    assert.equal(new URL(r.headers.get("location"), origin).pathname, dest);
  }
}

export async function chromiumHardware() {
  const executablePath = process.env.TITAN_CHROME;
  assert.ok(executablePath, "TITAN_CHROME is required");
  return chromium.launch({ executablePath, headless: true, args: ["--enable-gpu", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] });
}

export async function renderer(page) {
  const hardware = await page.evaluate(() => {
    const canvas = document.querySelector("#studio-panel canvas");
    const gl = canvas?.getContext("webgl2");
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    return debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  });
  assert.ok(hardware && !/swiftshader|virtualbox|llvmpipe|software|softpipe|lavapipe/i.test(hardware), `Hardware WebGL2 required: ${hardware}`);
  return hardware;
}

const appQueryRoutes = new Set(["/editor/", "/pt-br/editor/", "/tokens/", "/pt-br/tokens/"]);
const legacyRedirectPaths = /^\/(?:pt-br\/)?tuner(?:\/.*)?$/;

export async function client(browser, site, options = {}) {
  const { origin, assets } = site;
  const { debugTrace = false, hasTouch = false, ...contextOptions } = options;
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1440, height: 900 },
    hasTouch: Boolean(hasTouch),
    ...contextOptions,
  });
  const errors = [], gets = [];
  context.on("weberror", error => errors.push(String(error.error()?.stack || error.error())));
  context.on("console", msg => {
    if (!["warning", "error"].includes(msg.type())) return;
    // B4: exact narrow allowlist for normal traceBytes:null cold boot only (never under ?debug=trace).
    if (!debugTrace && msg.type() === "warning" && msg.text().trim() === TRACE_UNAVAILABLE_WARNING) return;
    errors.push(`${msg.type()}: ${msg.text()}`);
  });
  await context.addInitScript(() => {
    window.addEventListener("unhandledrejection", e => console.error("unhandled rejection", e.reason));
    window.addEventListener("securitypolicyviolation", e => console.error("CSP", e.violatedDirective, e.blockedURI));
  });
  // Allow navigation and GET of the staged bytes (and static _redirects) only.
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return route.continue();
    const isRedirect = legacyRedirectPaths.test(url.pathname);
    const file = url.pathname.slice(1) + (url.pathname.endsWith("/") ? "index.html" : "");
    const allowedSearch = !url.search || appQueryRoutes.has(url.pathname) || isRedirect;
    if (url.origin !== origin || (!assets.has(file) && !isRedirect) || request.method() !== "GET"
        || request.postDataBuffer() || !allowedSearch) {
      errors.push(`Non-static request: ${request.method()} ${url.pathname}${url.search}`);
      return route.abort();
    }
    gets.push(url.pathname);
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("websocket", () => errors.push("Unexpected WebSocket"));
  page.on("worker", () => errors.push("Unexpected Web Worker"));
  context.on("serviceworker", () => errors.push("Unexpected service worker"));
  const close = async () => {
    try {
      const persistent = await page.evaluate(async () => {
        const localKeys = Object.keys(localStorage).sort();
        const langVal = localStorage.getItem("isomap.lang");
        return {
          localKeys,
          langVal,
          session: sessionStorage.length,
          databases: (await indexedDB.databases()).length,
          caches: (await caches.keys()).length,
          workers: (await navigator.serviceWorker.getRegistrations()).length,
        };
      });
      // B4: allow ONLY zero keys OR the single locale preference key `isomap.lang` ("en"|"pt-BR").
      const allowedLocal = persistent.localKeys.length === 0
        || (persistent.localKeys.length === 1 && persistent.localKeys[0] === "isomap.lang"
            && (persistent.langVal === "en" || persistent.langVal === "pt-BR"));
      assert.ok(allowedLocal, `Unexpected localStorage state: ${JSON.stringify(persistent)}`);
      assert.deepEqual(
        { session: persistent.session, databases: persistent.databases, caches: persistent.caches, workers: persistent.workers },
        { session: 0, databases: 0, caches: 0, workers: 0 },
      );
    } finally {
      await context.close();
    }
    assert.deepEqual(errors, [], "No warnings, errors, unhandled rejections, uploads or side channels");
  };
  return { context, page, gets, errors, close };
}

export async function withSite(run) {
  const site = await host();
  let browser;
  try {
    await checkHeaders(site);
    browser = await chromiumHardware();
    await run(browser, site);
  } finally {
    await browser?.close();
    if (site.server) {
      site.server.closeAllConnections();
      await new Promise(resolve => site.server.close(resolve));
    }
  }
}
