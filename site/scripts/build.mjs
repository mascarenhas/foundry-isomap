// Invoke from the repository root after `make studio-browser` and the native stripper build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { renderPages } from "./pages.mjs";
import { scanAsset } from "./privacy.mjs";

const studio = "build/studio/browser";
const output = "build/site";
const hashPath = hash => `/studio/${hash}/`;
const pageFile = url => url.slice(1) + (url.endsWith("/") ? "index.html" : "");
const policy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "connect-src 'self'", "object-src 'none'", "worker-src 'none'",
  "base-uri 'none'", "frame-ancestors 'none'",
].join("; ");

export function headers(hash, routes) {
  const nac = new Set(["/studio/boot.mjs"]);
  for (const route of routes) {
    nac.add(route);
    nac.add("/" + pageFile(route));
  }
  return ["/*", `  Content-Security-Policy: ${policy}`, "  X-Content-Type-Options: nosniff", "  Referrer-Policy: no-referrer",
    ...[...nac].sort().flatMap(url => [url, "  Cache-Control: no-cache"]),
    `${hashPath(hash)}*`, "  Cache-Control: public, max-age=31536000, immutable", ""].join("\n");
}

function browserRuntime(stage) {
  if (existsSync(`${studio}/isostudio.worker.mjs`)) throw Error("Unexpected worker in static Studio");
  const sdk = join(execFileSync("titanc", ["--print-root"], { encoding: "utf8" }).trim(), "lib/titan-browser/0.6");
  const stripped = join(stage, "isostudio.wasm");
  execFileSync("build/native/strip_source_map/strip_source_map", [`${studio}/isostudio.wasm`, stripped]);
  const compressed = gzipSync(readFileSync(stripped), { level: 9 });
  rmSync(stripped);
  const runtime = new Map([["isostudio.wasm.bin", compressed]]);
  for (const ext of ["mjs", "wasm.trace"]) runtime.set(`isostudio.${ext}`, readFileSync(`${studio}/isostudio.${ext}`));
  for (const key of ["cui/cui", "cui/cui-panel", "cui/cui-webgl", "gpu/webgl"]) {
    const file = `${key}.bindings.mjs`;
    runtime.set(file, readFileSync(join(sdk, file)));
  }
  runtime.set("studio/webio.bindings.mjs", readFileSync("studio/src/studio/webio.bindings.mjs"));
  const digest = createHash("sha256");
  for (const name of [...runtime.keys()].sort()) {
    const bytes = runtime.get(name);
    digest.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return { runtime, hash: digest.digest("hex"), sdk };
}

export function browserLoader(hash, titles) {
  const source = readFileSync("studio/web/boot.mjs", "utf8");
  if (!source.includes('"__STUDIO_RUNTIME__"') || !source.includes('"__STUDIO_TITLES__"')) throw Error("Missing browser build markers");
  return source.replace('"__STUDIO_RUNTIME__"', JSON.stringify(hashPath(hash)))
    .replace('"__STUDIO_TITLES__"', () => JSON.stringify(JSON.stringify(titles)));
}

// These are the active rock's notices beside its published bindings, not a source checkout.
export function notices(sdk, add) {
  const cui = join(sdk, "cui");
  add("THIRD_PARTY_NOTICES.md", readFileSync(join(cui, "THIRD_PARTY_NOTICES.md")));
  add("licenses/titan-cui.txt", readFileSync(join(cui, "LICENSE")));
  add("licenses/titan-gpu.txt", readFileSync(join(sdk, "gpu/LICENSE")));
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
    if (/^(?:studio|samples|shots)(?:\/|$)/.test(name) || name === "_headers") throw Error(`Reserved public path: ${name}`);
    const file = join(dir, entry.name);
    if (entry.isDirectory()) publicFiles(file, add, `${name}/`);
    else if (entry.isFile() && /\.(?:css|js|mjs|svg|ico|png|webp|woff2?|txt)$/.test(name)) add(name, readFileSync(file));
    else throw Error(`Unsupported public file: ${name}`);
  }
}

export function checkLinks(pages, files) {
  const ids = new Map();
  for (const [url, html] of pages) {
    const targets = new Set();
    for (const [, id] of html.matchAll(/\sid=["']([^"']+)["']/gi)) {
      if (targets.has(id)) throw Error(`Duplicate id ${id} in ${url}`);
      targets.add(id);
    }
    ids.set(url, targets);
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
    const { hash, runtime, sdk } = browserRuntime(stage);
    notices(sdk, add);
    for (const [name, bytes] of runtime) add(`studio/${hash}/${name}`, bytes);
    add("studio/boot.mjs", browserLoader(hash, titles));
    add("_headers", headers(hash, pages.keys()));
    publicFiles("site/public", add);
    add("samples/arcane-library.zip", readFileSync("module/maps/arcane-library.zip"));
    add("samples/kenney-adventurer.png", readFileSync("module/tokens/kenney-adventurer.png"));
    add("samples/scifi-dungeon.zip", readFileSync("examples/scifi-dungeon/map/build/scifi-dungeon.zip"));
    for (const name of ["duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"]) {
      add(`samples/${name}.png`, readFileSync(`examples/scifi-dungeon/tokens/build/${name}.png`));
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
    console.log(`Site: ${pages.size} pages, ${files.size} files, runtime ${hash}`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) build();
