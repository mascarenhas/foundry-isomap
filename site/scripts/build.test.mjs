import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crc32, deflateSync, gzipSync } from "node:zlib";
import { png, zip } from "../../tests/lib/bundle.mjs";
import { browserLoader, checkLinks, headers, notices } from "./build.mjs";
import { article, frontmatter, navManifest, rewrite, template } from "./pages.mjs";
import { scanAsset } from "./privacy.mjs";

const hash = "a".repeat(64);
const wasmName = `studio/${hash}/isostudio.wasm.bin`;

// A valid Wasm module with a single data segment, not plain text renamed .wasm.
function wasm(text) {
  const leb = n => n < 128 ? [n] : [128 | (n & 127), n >>> 7];
  const data = Buffer.from(text);
  const segment = [1, 0, 65, 0, 11, ...leb(data.length), ...data];
  return gzipSync(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 11, ...leb(segment.length), ...segment]));
}

test("only the named, standalone SDK literals in the compressed Studio image pass", () => {
  const prefix = "/tmp/luarocks_titan-browser-0.6.7-1-123456/titan/vendor/lpeglabel/lpl";
  const allowed = ["/tmp/lua_%012llx", ...["cap", "vm", "tree", "code"].map(s => `${prefix}${s}.c`)];
  const literals = `\0${allowed.join("\0")}\0`;
  scanAsset(wasmName, wasm(literals));
  for (const value of [literals + literals, `${literals}/tmp/another`, `\0${prefix}new.c\0`,
    `\0${prefix.replace("0.6.7", "0.6.8")}cap.c\0`, `\0X${allowed[0]}\0`, `\0${allowed[0]}suffix\0`, `\0${allowed[0]}`]) {
    assert.throws(() => scanAsset(wasmName, wasm(value)), /temporary path/);
  }
  for (const other of ["index.html", "studio/test.wasm.trace", "studio/other.mjs"]) {
    assert.throws(() => scanAsset(other, Buffer.from(literals)), /temporary path/);
  }
  for (const forbidden of ["tools/list", "jsonrpc"]) assert.throws(() => scanAsset(wasmName, wasm(forbidden)), /MCP/);
  assert.throws(() => scanAsset("asset", Buffer.alloc(25 * 1024 ** 2 + 1)), /Cloudflare asset limit/);
});

test("scan decompressed assets and nested PNG metadata, not just filenames", () => {
  for (const leak of ["/home/person/foo", "/var/home/person", "/tmp/file", "a@example.org", "username='guest'",
    "-----BEGIN PRIVATE KEY-----", "api_key=abcd123456789"]) {
    assert.throws(() => scanAsset(wasmName, wasm(leak)), /Private/);
    const image = png(1, 1, () => [15, 25, 35, 255], { attribution: leak });
    assert.throws(() => scanAsset("samples/map.zip", zip({ "a.zip": zip({ "art.png": image }) })), /Private/);
  }
  const clean = png(1, 1, () => [255, 0, 0, 255]);
  const body = Buffer.concat([Buffer.from("zTXtkey\0\0"), deflateSync(Buffer.from("/tmp/hidden"))]);
  const chunk = Buffer.alloc(8 + body.length);
  chunk.writeUInt32BE(body.length - 4);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), chunk.length - 4);
  assert.throws(() => scanAsset("art.png", Buffer.concat([clean.subarray(0, 33), chunk, clean.subarray(33)])), /temporary path/);
  assert.throws(() => scanAsset("art.png", clean.subarray(0, -2)), /PNG/);
  assert.throws(() => scanAsset("doc.zip", Buffer.from("invalid")), /header/);
});

test("verbatim third-party notice is pinned to both path and SHA-256", () => {
  const sdk = `${execFileSync("titanc", ["--print-root"], { encoding: "utf8" }).trim()}/lib/titan-browser/0.6`;
  const files = new Map();
  notices(sdk, (name, data) => { scanAsset(name, data); files.set(name, data); });
  const name = "licenses/LICENSE-Inter.txt";
  const license = files.get(name);
  assert.ok(license.length > 1000);
  assert.throws(() => scanAsset("LICENSE-Inter.txt", license), /email address/);
  assert.throws(() => scanAsset(name, Buffer.concat([license, Buffer.from("\n")])), /Unexpected Inter license/);
  assert.throws(() => scanAsset(name, Buffer.from("someone@example.org")), /Unexpected Inter license/);
  assert.throws(() => scanAsset("sample.zip", zip({ [name]: license })), /email address/);
});

test("_headers gives exactly one cache directive and a worker-free CSP", () => {
  const text = headers(hash, ["/", "/editor/", "/tuner/", "/404.html"]);
  const hits = url => {
    let active = false;
    const values = [];
    for (const line of text.split("\n")) {
      if (line.startsWith("/")) active = line.endsWith("*") ? url.startsWith(line.slice(0, -1)) : url === line;
      else if (active && line.startsWith("  Cache-Control: ")) values.push(line.slice(17));
    }
    return values;
  };
  for (const url of ["/", "/404.html", "/editor/", "/editor/index.html", "/studio/boot.mjs"]) assert.deepEqual(hits(url), ["no-cache"]);
  assert.deepEqual(hits(`/${wasmName}`), ["public, max-age=31536000, immutable"]);
  assert.deepEqual(hits("/studio/old/isostudio.wasm.bin"), []);
  assert.match(text, /Content-Security-Policy: .*worker-src 'none'/);
  assert.match(text, /X-Content-Type-Options: nosniff/);
  const loader = browserLoader(hash, { editor: "Art", tuner: "Credits $&" });
  assert.ok(loader.includes(`/studio/${hash}/`) && loader.includes("Credits $&") && !loader.includes("__STUDIO_"));
});

test("manifest and frontmatter reject missing, duplicate and non-reference inputs", () => {
  const source = readFileSync("site/content/nav.json", "utf8");
  const nav = navManifest(source);
  assert.equal(nav.length, 14);
  assert.throws(() => navManifest(JSON.stringify(nav.slice(1))), /Missing routes/);
  assert.throws(() => navManifest(JSON.stringify([...nav, nav[0]])), /Duplicate/);
  assert.throws(() => navManifest(JSON.stringify([{ ...nav[0], source: "../other.md" }])), /invalid/);
  const md = '---\n{"title":"Test","description":"Test & descriptions","reference":"map-format.md"}\n---\n## Header';
  assert.equal(frontmatter(md, "/docs/maps/").markdown, "## Header");
  assert.throws(() => frontmatter(md, "/docs/mcp/"), /Invalid reference/);
  assert.throws(() => frontmatter(md.replace("map-format.md", "../other.md"), "/docs/maps/"), /Invalid reference/);
  assert.throws(() => frontmatter("not frontmatter", "/"), /Missing JSON/);
});

test("GFM tables, escaped raw HTML, duplicate headings and real relative references", () => {
  const md = "## `x` and **y**\n\n<script>alert(1)</script>\n\n[a](#x-and-y)\n\n|a|b|\n|-|-|\n|c|d|\n";
  const doc = "# Reference\n\n## X and Y\n\n[format](map-format.md#cells-v1)\n\n![view](../shots/01-gm-full-map.png)";
  const { body, toc } = article(md, "site/content/test.md", "spritesheet-format.md", doc);
  assert.ok(body.includes("<table>") && !body.includes("<script>") && body.includes("&lt;script&gt;"));
  assert.match(body, /<h2 id="x-and-y-1">/);
  assert.match(body, /<h2 id="x-and-y">/);
  assert.ok(toc.includes('href="#x-and-y-1"') && body.includes('href="/docs/maps/#cells-v1"'));
  assert.match(body, /src="\/shots\/01-gm-full-map.png"/);
  assert.equal(rewrite("../README.md#installing", "doc/x.md"), "/install/#installing-in-foundry-vtt-v14");
  assert.match(rewrite("../src/isomap/model.titan", "doc/x.md"), /^https:\/\/github.com\/mascarenhas\/foundry-isomap\/blob\/main\//);
  for (const href of ["file:///bad", "//bad", "javascript:bad", "missing.md"]) assert.throws(() => rewrite(href, "doc/x.md"));
  assert.throws(() => rewrite("https://other.example/a.jpg", "doc/x.md", true), /External embed/);
});

test("template slot typing, HTML escape and cross-page fragment checks", () => {
  const html = "<title>{{title}}</title>{{{nav}}}{{{body}}}";
  const data = { title: "<&", nav: "<nav></nav>", body: '<a href="/guide/#move">go</a>' };
  const page = template(html, data, "home");
  assert.equal(page, `<title>&lt;&amp;</title><nav></nav>${data.body}`);
  assert.throws(() => template(html.replace("{{title}}", "{{{title}}}"), data, "home"), /Invalid template slot/);
  assert.throws(() => template(html.replace("{{title}}", ""), data, "home"), /Missing/);
  const pages = new Map([["/", page], ["/guide/", '<h2 id="move">Controls</h2>']]);
  checkLinks(pages, new Set());
  pages.set("/guide/", "<h2>Controls</h2>");
  assert.throws(() => checkLinks(pages, new Set()), /Broken fragment/);
  pages.delete("/guide/");
  assert.throws(() => checkLinks(pages, new Set()), /Broken URL/);
});
