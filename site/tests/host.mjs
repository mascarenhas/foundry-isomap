import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright-core";

export const root = "build/site";
const mime = {
  ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".png": "image/png", ".zip": "application/zip", ".svg": "image/svg+xml", ".md": "text/markdown", ".txt": "text/plain",
};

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
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    const path = new URL(req.url, "http://localhost").pathname;
    const file = path.slice(1) + (path.endsWith("/") ? "index.html" : "");
    if (assets.has(`${file}/index.html`)) return res.writeHead(308, { location: path + "/" }).end();
    const found = file !== "_headers" && assets.has(file);
    const target = found ? file : "404.html";
    const body = readFileSync(join(root, target));
    res.writeHead(found ? 200 : 404, {
      ...headers(path), "content-type": mime[extname(target)] ?? "application/octet-stream", "content-length": body.length,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { origin: `http://127.0.0.1:${server.address().port}`, assets, live: false, server };
}

export async function checkHeaders({ origin, assets }) {
  const bin = [...assets].filter(file => /^studio\/[0-9a-f]{64}\/isostudio\.wasm\.bin$/.test(file));
  assert.equal(bin.length, 1);
  for (const path of ["/editor/", "/tuner/", "/studio/boot.mjs", `/${bin[0]}`]) {
    const response = await fetch(origin + path, { method: "HEAD", redirect: "error" });
    assert.equal(response.status, 200, path);
    const header = key => response.headers.get(key);
    assert.equal(header("cache-control"), path.endsWith(".bin") ? "public, max-age=31536000, immutable" : "no-cache", path);
    assert.equal(header("x-content-type-options"), "nosniff");
    assert.equal(header("referrer-policy"), "no-referrer");
    const csp = header("content-security-policy");
    for (const rule of ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'none'", "object-src 'none'", "connect-src 'self'", "frame-ancestors 'none'"]) {
      assert.ok(csp?.split(/;\s*/).includes(rule), `Missing ${rule} in ${csp}`);
    }
    if (path.endsWith(".mjs")) assert.match(header("content-type"), /javascript/);
    if (path.endsWith(".bin")) assert.equal(header("content-encoding"), null);
  }
  for (const bad of ["/_headers", "/missing-studio-asset.js"]) {
    const r = await fetch(origin + bad);
    assert.equal(r.status, 404, bad);
    assert.match(await r.text(), /Page Not Found/);
  }
  for (const path of ["editor", "tuner", "docs/maps"]) {
    const r = await fetch(`${origin}/${path}`, { redirect: "manual" });
    assert.ok([301, 302, 307, 308].includes(r.status), `Expected canonical redirect: ${path}`);
    assert.equal(new URL(r.headers.get("location"), origin).pathname, `/${path}/`);
  }
}

export async function chromiumHardware() {
  const executablePath = process.env.TITAN_CHROME;
  assert.ok(executablePath, "TITAN_CHROME is required");
  return chromium.launch({ executablePath, headless: true, args: ["--enable-gpu", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] });
}

export async function renderer(page) {
  const hardware = await page.evaluate(() => {
    const gl = document.querySelector("#studio-canvas").getContext("webgl2");
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    return debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  });
  assert.ok(hardware && !/swiftshader|virtualbox|llvmpipe|software|softpipe|lavapipe/i.test(hardware), `Hardware WebGL2 required: ${hardware}`);
  return hardware;
}

export async function client(browser, site, options = {}) {
  const { origin, assets } = site;
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 900 }, ...options });
  const errors = [], gets = [];
  context.on("weberror", error => errors.push(String(error.error()?.stack || error.error())));
  context.on("console", msg => {
    if (["warning", "error"].includes(msg.type())) errors.push(`${msg.type()}: ${msg.text()}`);
  });
  await context.addInitScript(() => {
    window.addEventListener("unhandledrejection", e => console.error("unhandled rejection", e.reason));
    window.addEventListener("securitypolicyviolation", e => console.error("CSP", e.violatedDirective, e.blockedURI));
  });
  // Allow navigation and GET of the staged bytes only, including on a live-origin run.
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return route.continue();
    const file = url.pathname.slice(1) + (url.pathname.endsWith("/") ? "index.html" : "");
    if (url.origin !== origin || !assets.has(file) || request.method() !== "GET" || request.postDataBuffer()
        || (url.search && !(url.pathname === "/editor/" || url.pathname === "/tuner/"))) {
      errors.push(`Non-static request: ${request.method()} ${url.pathname}`);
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
      const persistent = await page.evaluate(async () => ({
        local: localStorage.length, session: sessionStorage.length, databases: (await indexedDB.databases()).length,
        caches: (await caches.keys()).length, workers: (await navigator.serviceWorker.getRegistrations()).length,
      }));
      assert.deepEqual(persistent, { local: 0, session: 0, databases: 0, caches: 0, workers: 0 });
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
