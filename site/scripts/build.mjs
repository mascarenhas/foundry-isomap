// Invoke from the repository root after `make studio-browser` and the native stripper build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { SITE_ORIGIN, renderPages } from "./pages.mjs";
import { scanAsset } from "./privacy.mjs";
import { wasmBin } from "../../studio/scripts/wasm-bin.mjs";

const studio = "build/studio/browser";
const output = "build/site";
const appPath = (app, hash) => `/apps/${app}/${hash}/`;
const pageFile = url => url.slice(1) + (url.endsWith("/") ? "index.html" : "");
const policy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "connect-src 'self'", "object-src 'none'", "worker-src 'none'",
  "base-uri 'none'", "frame-ancestors 'none'",
].join("; ");

export function headers(hashes, routes) {
  if (!hashes?.map || !hashes?.token) throw Error("Expected map and token runtime hashes");
  const nac = new Set(["/apps/boot.mjs"]);
  for (const route of routes) {
    nac.add(route);
    nac.add("/" + pageFile(route));
  }
  return [
    "/*",
    `  Content-Security-Policy: ${policy}`,
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    ...[...nac].sort().flatMap(url => [url, "  Cache-Control: no-cache"]),
    `${appPath("map", hashes.map)}*`,
    "  Cache-Control: public, max-age=31536000, immutable",
    `${appPath("token", hashes.token)}*`,
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
  ].join("\n");
}

export function redirects() {
  return [
    "/tuner /tokens/ 301",
    "/tuner/* /tokens/ 301",
    "/pt-br/tuner /pt-br/tokens/ 301",
    "/pt-br/tuner/* /pt-br/tokens/ 301",
    "/samples/arcane-library.zip /samples/arcane-library.isomap.webp 301",
    "/samples/scifi-dungeon.zip /samples/scifi-dungeon.isomap.webp 301",
    ...["kenney-adventurer", "duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"]
      .map(name => `/samples/${name}.png /samples/${name}.webp 301`),
    "",
  ].join("\n");
}

function browserRuntime(stage, sdk, stem) {
  if (existsSync(`${studio}/${stem}.worker.mjs`)) throw Error(`Unexpected worker in static Studio: ${stem}`);
  const runtime = new Map([
    [`${stem}.mjs`, readFileSync(`${studio}/${stem}.mjs`)],
    [`${stem}.wasm.bin`, wasmBin(`${studio}/${stem}.wasm`, stage)],
    // titanc already gzips the trace; .bin keeps static hosts from declaring a Content-Encoding.
    [`${stem}.wasm.trace.bin`, readFileSync(`${studio}/${stem}.wasm.trace.gz`)],
  ]);
  for (const key of ["cui/cui", "cui/cui-page", "cui/cui-webgl", "gpu/webgl"]) {
    const file = `${key}.bindings.mjs`;
    runtime.set(file, readFileSync(join(sdk, file)));
  }
  runtime.set("studio/webio.bindings.mjs", readFileSync("studio/src/studio/webio.bindings.mjs"));
  const digest = createHash("sha256");
  for (const name of [...runtime.keys()].sort()) {
    const bytes = runtime.get(name);
    digest.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return { runtime, hash: digest.digest("hex") };
}

export function browserLoader(hashes, titles) {
  const source = readFileSync("studio/web/boot.mjs", "utf8");
  if (!source.includes('"__STUDIO_RUNTIMES__"') || !source.includes('"__STUDIO_TITLES__"')) {
    throw Error("Missing browser build markers");
  }
  const runtimes = {
    map: appPath("map", hashes.map),
    token: appPath("token", hashes.token),
  };
  return source
    .replace('"__STUDIO_RUNTIMES__"', () => JSON.stringify(JSON.stringify(runtimes)))
    .replace('"__STUDIO_TITLES__"', () => JSON.stringify(JSON.stringify(titles)));
}

// These are the active rock's notices beside its published bindings, not a source checkout.
export function notices(sdk, add) {
  const cui = join(sdk, "cui");
  add("THIRD_PARTY_NOTICES.md", readFileSync(join(cui, "THIRD_PARTY_NOTICES.md")));
  add("licenses/titan-cui.txt", readFileSync(join(cui, "LICENSE")));
  add("licenses/titan-gpu.txt", readFileSync(join(sdk, "gpu/LICENSE")));
  for (const name of ["COPYING", "PATENTS"]) {
    add(`licenses/libwebp-${name}.txt`, readFileSync(`packages/titan-image/vendor/libwebp/${name}`));
  }
  const dir = join(cui, "licenses");
  const licenses = readdirSync(dir);
  if (!licenses.includes("LICENSE-Inter.txt")) throw Error("Missing CUI font license");
  for (const name of licenses) {
    if (!/^[\w.-]+\.txt$/.test(name)) throw Error(`Unrecognized CUI license: ${name}`);
    add(`licenses/${name}`, readFileSync(join(dir, name)));
  }
}

function publicFiles(dir, add, prefix = "") {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink()) throw Error(`Unsupported public entry: ${entry.name}`);
    const name = prefix + entry.name;
    if (/^(?:apps|studio|samples|shots)(?:\/|$)/.test(name) || name === "_headers" || name === "_redirects") {
      throw Error(`Reserved public path: ${name}`);
    }
    const file = join(dir, entry.name);
    if (entry.isDirectory()) publicFiles(file, add, `${name}/`);
    else if (entry.isFile() && /\.(?:css|js|mjs|svg|ico|png|webp|woff2?|txt)$/.test(name)) add(name, readFileSync(file));
    else throw Error(`Unsupported public file: ${name}`);
  }
}

export function checkLinks(pages, files) {
  const ids = new Map();
  const alternates = new Map();
  for (const [url, html] of pages) {
    const targets = new Set();
    for (const [, id] of html.matchAll(/\sid=["']([^"']+)["']/gi)) {
      if (targets.has(id)) throw Error(`Duplicate id ${id} in ${url}`);
      targets.add(id);
    }
    ids.set(url, targets);
    const hreflang = new Map();
    for (const [, code, href] of html.matchAll(/<link\s+rel=["']alternate["']\s+hreflang=["']([^"']+)["']\s+href=["']([^"']+)["']/gi)) {
      if (!href.startsWith(SITE_ORIGIN)) throw Error(`Bad hreflang origin in ${url}: ${href}`);
      hreflang.set(code, href.slice(SITE_ORIGIN.length));
    }
    if (hreflang.size > 0) alternates.set(url, hreflang);
  }
  for (const [url, map] of alternates) {
    const en = map.get("en"), pt = map.get("pt-BR"), xdef = map.get("x-default");
    if (!en || !pt || xdef !== en || !pages.has(en) || !pages.has(pt)) {
      throw Error(`Incomplete hreflang set in ${url}`);
    }
    const peer = url === en ? pt : en;
    const peerMap = alternates.get(peer);
    if (peerMap?.get("en") !== en || peerMap?.get("pt-BR") !== pt) {
      throw Error(`Non-reciprocal hreflang between ${url} and ${peer}`);
    }
  }
  for (const [url, html] of pages) {
    for (const [, attr, value] of html.matchAll(/\s(href|src)=["']([^"']+)["']/gi)) {
      if (attr === "href" && /^https:\/\//i.test(value)) continue;
      if (!/^(?:\/(?!\/)|#)/.test(value)) throw Error(`Unexpected ${attr} in ${url}: ${value}`);
      const { pathname, hash } = new URL(value, `https://site.invalid${url}`);
      const target = ids.get(pathname);
      if (!target && !files.has(pathname.slice(1))) throw Error(`Broken URL from ${url}: ${value}`);
      if (hash && !target?.has(decodeURIComponent(hash.slice(1)))) throw Error(`Broken fragment from ${url}: ${value}`);
    }
  }
}

function build() {
  const { pages, titles } = renderPages();
  const files = new Set();
  const stage = mkdtempSync("build/site-stage-");
  const add = (name, content) => {
    if (files.has(name)) throw Error(`Duplicate output: ${name}`);
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    scanAsset(name, bytes);
    const file = join(stage, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes, { flag: "wx" });
    files.add(name);
  };
  try {
    const sdk = join(execFileSync("titanc", ["--print-root"], { encoding: "utf8" }).trim(), "lib/titan-browser/0.7");
    const mapRt = browserRuntime(stage, sdk, "map-editor");
    const tokenRt = browserRuntime(stage, sdk, "token-editor");
    const hashes = { map: mapRt.hash, token: tokenRt.hash };
    notices(sdk, add);
    for (const [name, bytes] of mapRt.runtime) add(`apps/map/${hashes.map}/${name}`, bytes);
    for (const [name, bytes] of tokenRt.runtime) add(`apps/token/${hashes.token}/${name}`, bytes);
    add("apps/boot.mjs", browserLoader(hashes, titles));
    add("_headers", headers(hashes, pages.keys()));
    add("_redirects", redirects());
    publicFiles("site/public", add);
    add("samples/arcane-library.isomap.webp", readFileSync("module/maps/arcane-library.isomap.webp"));
    add("samples/kenney-adventurer.webp", readFileSync("module/tokens/kenney-adventurer.webp"));
    add("samples/scifi-dungeon.isomap.webp", readFileSync("examples/scifi-dungeon/map/build/scifi-dungeon.isomap.webp"));
    for (const name of ["duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"]) {
      add(`samples/${name}.webp`, readFileSync(`examples/scifi-dungeon/tokens/build/${name}.webp`));
    }
    for (const [url, html] of pages) {
      add(pageFile(url), html);
      for (const [, path] of html.matchAll(/\s(?:href|src)=["']\/(shots\/[\w.-]+\.png)["']/g)) {
        if (!files.has(path)) add(path, readFileSync(path));
      }
    }
    checkLinks(pages, files);
    rmSync(output, { recursive: true, force: true });
    renameSync(stage, output);
    console.log(`Site: ${pages.size} pages, ${files.size} files, map=${hashes.map.slice(0, 12)} token=${hashes.token.slice(0, 12)}`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) build();
