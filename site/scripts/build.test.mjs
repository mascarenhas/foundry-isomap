import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crc32, deflateSync, gzipSync } from "node:zlib";
import { png, zip } from "../../tests/lib/bundle.mjs";
import { browserLoader, checkLinks, headers, notices, redirects } from "./build.mjs";
import { article, frontmatter, navManifest, renderPages, rewrite, template } from "./pages.mjs";
import { scanAsset } from "./privacy.mjs";

const mapHash = "a".repeat(64);
const tokenHash = "b".repeat(64);
const hashes = { map: mapHash, token: tokenHash };
const mapWasmName = `apps/map/${mapHash}/map-editor.wasm.bin`;
const tokenWasmName = `apps/token/${tokenHash}/token-editor.wasm.bin`;
const mapTraceName = `apps/map/${mapHash}/map-editor.wasm.trace.bin`;
const tokenTraceName = `apps/token/${tokenHash}/token-editor.wasm.trace.bin`;

// A valid Wasm module with a single data segment, not plain text renamed .wasm.
function wasm(text) {
  const leb = n => n < 128 ? [n] : [128 | (n & 127), n >>> 7];
  const data = Buffer.from(text);
  const segment = [1, 0, 65, 0, 11, ...leb(data.length), ...data];
  return gzipSync(Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 0, 1, 11, ...leb(segment.length), ...segment]));
}

function webpChunk(kind, data) {
  const body = Buffer.from(data);
  const chunk = Buffer.alloc(8 + body.length + (body.length & 1));
  chunk.write(kind, 0, 4, "latin1");
  chunk.writeUInt32LE(body.length, 4);
  body.copy(chunk, 8);
  return chunk;
}

function webp(chunks = [], beforeImage = []) {
  const body = Buffer.concat([
    Buffer.from("WEBP"), webpChunk("VP8X", Buffer.alloc(10)), ...beforeImage,
    // Canonical transparent 1×1 lossless bitstream.
    webpChunk("VP8L", Buffer.from("2f00000010071011118888fe0700", "hex")), ...chunks,
  ]);
  const header = Buffer.alloc(8);
  header.write("RIFF");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function iso(kind, data, { name = "", codec = 0, size = Buffer.byteLength(data), trailing = Buffer.alloc(0) } = {}) {
  const file = Buffer.from(name);
  const header = Buffer.alloc(8);
  header[0] = 1;
  header[1] = codec;
  header.writeUInt16LE(file.length, 2);
  header.writeUInt32LE(size, 4);
  const body = codec === 1 ? deflateSync(data) : Buffer.from(data);
  return webpChunk(kind, Buffer.concat([header, file, body, trailing]));
}

function iccProfile(text, unicode = false) {
  const value = unicode ? Buffer.from(text, "utf16le").swap16() : Buffer.from(`${text}\0`);
  const record = Buffer.alloc(unicode ? 28 : 12);
  record.write(unicode ? "mluc" : "desc");
  if (unicode) {
    record.writeUInt32BE(1, 8);
    record.writeUInt32BE(12, 12);
    record.write("enUS", 16);
    record.writeUInt32BE(value.length, 20);
    record.writeUInt32BE(record.length, 24);
  } else record.writeUInt32BE(value.length, 8);
  const header = Buffer.alloc(144);
  header.writeUInt32BE(header.length + record.length + value.length);
  header.write("acsp", 36);
  header.writeUInt32BE(1, 128);
  header.write(unicode ? "mluc" : "desc", 132);
  header.writeUInt32BE(header.length, 136);
  header.writeUInt32BE(record.length + value.length, 140);
  return webpChunk("ICCP", Buffer.concat([header, record, value]));
}

test("only the named, standalone SDK literals pass in both compressed Wasm images, and cross-app/MCP symbols fail closed", () => {
  const prefix = "/tmp/luarocks_titan-browser-0.6.7-1-123456/titan/vendor/lpeglabel/lpl";
  const allowed = ["/tmp/lua_%012llx", ...["cap", "vm", "tree", "code"].map(s => `${prefix}${s}.c`)];
  const literals = `\0${allowed.join("\0")}\0`;
  scanAsset(mapWasmName, wasm(literals));
  scanAsset(tokenWasmName, wasm(literals));

  for (const name of [mapWasmName, tokenWasmName]) {
    for (const value of [literals + literals, `${literals}/tmp/another`, `\0${prefix}new.c\0`,
      `\0${prefix.replace("0.6.7", "0.6.8")}cap.c\0`, `\0X${allowed[0]}\0`, `\0${allowed[0]}suffix\0`, `\0${allowed[0]}`]) {
      assert.throws(() => scanAsset(name, wasm(value)), /temporary path/);
    }
    for (const forbidden of ["tools/list", "jsonrpc"]) assert.throws(() => scanAsset(name, wasm(forbidden)), /MCP/);
    for (const foundry of ["isomap.state", "isomap.bridge", "isomap.authority"]) {
      assert.throws(() => scanAsset(name, wasm(foundry)), /Forbidden/);
    }
  }
  for (const mapLeak of ["studio.tuner", "studio.analysis", "studio.token_app"]) {
    assert.throws(() => scanAsset(mapWasmName, wasm(mapLeak)), /Forbidden map symbol/);
  }
  for (const tokenLeak of ["isomap.model", "isomap.renderer", "archive.zip", "studio.maps", "studio.map_app"]) {
    assert.throws(() => scanAsset(tokenWasmName, wasm(tokenLeak)), /Forbidden token symbol/);
  }
  // Mismatched app/stem path is refused.
  assert.throws(() => scanAsset(`apps/map/${mapHash}/token-editor.wasm.bin`, wasm(literals)), /Unexpected compressed runtime/);
  // Compressed traces are gunzipped and scanned with ZERO /tmp/ exceptions.
  scanAsset(mapTraceName, gzipSync(Buffer.from("map_editor.titan:42\n")));
  scanAsset(tokenTraceName, gzipSync(Buffer.from("token_editor.titan:18\n")));
  assert.throws(() => scanAsset(mapTraceName, gzipSync(Buffer.from("/tmp/lua_%012llx"))), /temporary path/);
  assert.throws(() => scanAsset(tokenTraceName, gzipSync(Buffer.from("/home/person/foo.titan"))), /Private local path/);

  for (const other of ["index.html", "apps/other.mjs"]) {
    assert.throws(() => scanAsset(other, Buffer.from(literals)), /temporary path/);
  }
  assert.throws(() => scanAsset("asset", Buffer.alloc(25 * 1024 ** 2 + 1)), /Cloudflare asset limit/);
});

test("scan decompressed assets and nested PNG metadata, not just filenames", () => {
  for (const leak of ["/home/person/foo", "/var/home/person", "/tmp/file", "a@example.org", "username='guest'",
    "-----BEGIN PRIVATE KEY-----", "api_key=abcd123456789"]) {
    assert.throws(() => scanAsset(mapWasmName, wasm(leak)), /Private/);
    assert.throws(() => scanAsset(tokenWasmName, wasm(leak)), /Private/);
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

test("WebP sheet metadata, nested tilesets, entry names and ancillary bodies cannot leak private text", () => {
  for (const codec of [0, 1]) {
    assert.throws(() => scanAsset("sheet.webp", webp([iso("ISOS", '{"source":"/home/person/art"}', { codec })])), /Private local path/);
    const sheet = webp([iso("ISOT", '{"author":"artist@example.org"}', { codec })]);
    assert.throws(() => scanAsset("map.webp", webp([iso("ISOM", "{}"), iso("ISOF", sheet, { name: "sheets/a.webp" })])), /Private email address/);
    assert.throws(() => scanAsset("map.webp", webp([iso("ISOF", "license", { name: "/home/person/LICENSE.txt", codec })])), /Private local path/);
    assert.throws(() => scanAsset("map.webp", webp([iso("ISOF", "/home/person/art", { name: "LICENSE.txt", codec })])), /Private local path/);
  }
  for (const kind of ["ISOM", "EXIF", "XMP ", "TEST"]) {
    const chunk = kind === "ISOM" ? iso(kind, "/home/person/art") : webpChunk(kind, "/home/person/art");
    assert.throws(() => scanAsset("map.webp", webp([chunk])), /Private local path/);
  }
});

test("WebP ICC profile descriptions and multilingual UTF-16BE text are scanned at every level", () => {
  for (const unicode of [false, true]) {
    const sheet = webp([], [iccProfile("/home/person/profile.icc", unicode)]);
    assert.throws(() => scanAsset("sheet.webp", sheet), /Private local path/);
    assert.throws(() => scanAsset("map.webp", webp([iso("ISOF", sheet, { name: "sheets/a.webp" })])), /Private local path/);
  }
});

test("WebP image entropy is not text-scanned", () => {
  for (const kind of ["VP8 ", "VP8L"]) {
    const image = webp();
    const endOfVp8x = 30;
    const chunks = [image.subarray(12, endOfVp8x)];
    if (kind === "VP8 ") chunks.push(webpChunk("ALPH", "/home/person/alpha"));
    chunks.push(webpChunk(kind, "/home/person/pixels artist@example.org"));
    const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
    const header = Buffer.from(image.subarray(0, 8));
    header.writeUInt32LE(body.length, 4);
    scanAsset("entropy.webp", Buffer.concat([header, body]));
  }
});

test("WebP framing rejects odd RIFF size, nonzero padding, truncation and trailing bytes", () => {
  const clean = webp([webpChunk("TEST", "x")]);
  const odd = Buffer.from(clean);
  odd.writeUInt32LE(odd.readUInt32LE(4) - 1, 4);
  const badPad = Buffer.from(clean);
  badPad[badPad.length - 1] = 1;
  const truncated = Buffer.from(clean.subarray(0, -2));
  truncated.writeUInt32LE(truncated.length - 8, 4);
  for (const broken of [odd, badPad, truncated, Buffer.concat([clean, Buffer.alloc(2)])]) {
    assert.throws(() => scanAsset("bad.webp", broken), /WebP framing/);
  }
  assert.throws(() => scanAsset("bad.webp", Buffer.from("invalid")), /Invalid file header/);
  assert.throws(() => scanAsset("bad.webp", png(1, 1, () => [0, 0, 0, 0])), /Invalid file header/);
  // Magic, not extension, controls scanning.
  assert.throws(() => scanAsset("asset.bin", badPad), /WebP framing/);
});

test("WebP envelopes reject unsupported formats/codecs, invalid names and mismatched stored sizes", () => {
  const envelope = iso("ISOS", "{}");
  for (const [offset, value] of [[8, 2], [9, 2], [10, 1], [12, 3]]) {
    const broken = Buffer.from(envelope);
    broken[offset] = value;
    assert.throws(() => scanAsset("bad.webp", webp([broken])), /WebP (?:envelope|decoded size)/);
  }
  assert.throws(() => scanAsset("bad.webp", webp([iso("ISOF", "x", { name: "../x" })])), /entry name/);
  assert.throws(() => scanAsset("bad.webp", webp([iso("ISOM", "{}", { size: 16 * 1024 ** 2 + 1 })])), /WebP envelope/);
});

test("WebP zlib inflation is bounded by the declared size and consumes exactly one full stream", () => {
  assert.throws(() => scanAsset("bomb.webp", webp([iso("ISOS", "x".repeat(1024), { codec: 1, size: 8 })])), /larger than|size|length/i);
  assert.throws(() => scanAsset("tail.webp", webp([iso("ISOS", "{}", { codec: 1, trailing: Buffer.from("tail") })])), /Trailing WebP zlib data/);
  assert.throws(() => scanAsset("short.webp", webp([iso("ISOS", "{}", { codec: 1, size: 3 })])), /WebP decoded size/);
  scanAsset("clean.webp", webp([iso("ISOS", "{}", { codec: 1 })]));
});

test("WebP nested image entries cannot contain maps or further file entries", () => {
  for (const nested of [iso("ISOM", "{}"), iso("ISOF", "license", { name: "LICENSE.txt" })]) {
    const sheet = webp([nested]);
    assert.throws(() => scanAsset("map.webp", webp([iso("ISOF", sheet, { name: "sheets/a.webp" })])), /Nested ISO[MF]/);
  }
});

test("committed map and token WebP samples pass the privacy scan", () => {
  for (const name of ["module/maps/arcane-library.isomap.webp", "module/tokens/kenney-adventurer.webp"]) {
    scanAsset(name, readFileSync(name));
  }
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
  for (const notice of ["COPYING", "PATENTS"]) {
    const path = `licenses/libwebp-${notice}.txt`;
    const content = files.get(path);
    assert.deepEqual(content, readFileSync(`packages/titan-image/vendor/libwebp/${notice}`));
    assert.throws(() => scanAsset(path, Buffer.concat([content, Buffer.from("\n")])), /Unexpected libwebp license/);
    assert.throws(() => scanAsset(path, Buffer.from("someone@example.org")), /Unexpected libwebp license/);
  }
});

test("_headers, _redirects and two-app browserLoader give exact cache directives and zero leftover markers", () => {
  const text = headers(hashes, ["/", "/pt-br/", "/editor/", "/pt-br/editor/", "/tokens/", "/pt-br/tokens/", "/404.html", "/pt-br/404.html"]);
  const hits = url => {
    let active = false;
    const values = [];
    for (const line of text.split("\n")) {
      if (line.startsWith("/")) active = line.endsWith("*") ? url.startsWith(line.slice(0, -1)) : url === line;
      else if (active && line.startsWith("  Cache-Control: ")) values.push(line.slice(17));
    }
    return values;
  };
  for (const url of ["/", "/pt-br/", "/404.html", "/pt-br/404.html", "/editor/", "/editor/index.html",
    "/pt-br/editor/", "/tokens/", "/pt-br/tokens/", "/apps/boot.mjs"]) {
    assert.deepEqual(hits(url), ["no-cache"], url);
  }
  assert.deepEqual(hits(`/${mapWasmName}`), ["public, max-age=31536000, immutable"]);
  assert.deepEqual(hits(`/${tokenWasmName}`), ["public, max-age=31536000, immutable"]);
  assert.deepEqual(hits(`/${mapTraceName}`), ["public, max-age=31536000, immutable"]);
  assert.deepEqual(hits("/apps/map/old/map-editor.wasm.bin"), []);
  assert.match(text, /Content-Security-Policy: .*worker-src 'none'/);
  assert.match(text, /X-Content-Type-Options: nosniff/);

  const redir = redirects();
  assert.match(redir, /^\/tuner \/tokens\/ 301$/m);
  assert.match(redir, /^\/tuner\/\* \/tokens\/ 301$/m);
  assert.match(redir, /^\/pt-br\/tuner \/pt-br\/tokens\/ 301$/m);
  assert.match(redir, /^\/pt-br\/tuner\/\* \/pt-br\/tokens\/ 301$/m);
  const rules = new Set(redir.trim().split("\n"));
  for (const name of ["arcane-library", "scifi-dungeon"]) {
    assert.ok(rules.has(`/samples/${name}.zip /samples/${name}.isomap.webp 301`));
  }
  for (const name of ["kenney-adventurer", "duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"]) {
    assert.ok(rules.has(`/samples/${name}.png /samples/${name}.webp 301`));
  }

  const loader = browserLoader(hashes, {
    map: { en: "Map $&", "pt-BR": "Mapa" },
    token: { en: "Token", "pt-BR": "Editor de Tokens $&" },
  });
  assert.ok(loader.includes(`/apps/map/${mapHash}/`));
  assert.ok(loader.includes(`/apps/token/${tokenHash}/`));
  assert.ok(loader.includes("Map $&") && loader.includes("Editor de Tokens $&"));
  assert.ok(!loader.includes("__STUDIO_"));
});

test("bilingual manifest (28 routes) and frontmatter enforce 1:1 parity and block English references on pt-BR", () => {
  const source = readFileSync("site/content/nav.json", "utf8");
  const nav = navManifest(source);
  assert.equal(nav.length, 28);
  assert.equal(nav.filter(r => r.lang === "en").length, 14);
  assert.equal(nav.filter(r => r.lang === "pt-BR").length, 14);
  assert.throws(() => navManifest(JSON.stringify(nav.slice(1))), /Missing routes/);
  assert.throws(() => navManifest(JSON.stringify([...nav, nav[0]])), /Duplicate/);
  assert.throws(() => navManifest(JSON.stringify([{ ...nav[0], source: "../other.md" }])), /invalid/);
  assert.throws(() => navManifest(JSON.stringify([{ ...nav[0], source: "pt-br/index.md" }])), /invalid/);
  const md = '---\n{"title":"Test","description":"Test & descriptions","reference":"map-format.md"}\n---\n## Header';
  assert.equal(frontmatter(md, "/docs/maps/").markdown, "## Header");
  assert.throws(() => frontmatter(md, "/docs/mcp/"), /Invalid reference/);
  assert.throws(() => frontmatter(md, "/pt-br/docs/maps/"), /Portuguese route must not inject/);
  assert.throws(() => frontmatter(md.replace("map-format.md", "../other.md"), "/docs/maps/"), /Invalid reference/);
  assert.throws(() => frontmatter("not frontmatter", "/"), /Missing JSON/);
});

test("GFM tables, escaped raw HTML, duplicate headings and real relative references", () => {
  const md = "## `x` and **y**\n\n<script>alert(1)</script>\n\n[a](#x-and-y)\n\n|a|b|\n|-|-|\n|c|d|\n";
  const doc = "# Reference\n\n## X and Y\n\n[format](map-format.md#cells-v1)\n\n![view](../shots/01-gm-full-map.png)";
  const { body, toc } = article(md, "site/content/en/test.md", "spritesheet-format.md", doc);
  assert.ok(body.includes("<table>") && !body.includes("<script>") && body.includes("&lt;script&gt;"));
  assert.match(body, /<h2 id="x-and-y-1">/);
  assert.match(body, /<h2 id="x-and-y">/);
  assert.ok(toc.includes('href="#x-and-y-1"') && body.includes('href="/docs/maps/#cells-v1"'));
  assert.match(body, /src="\/shots\/01-gm-full-map.png"/);
  assert.equal(rewrite("../module/maps/arcane-library.isomap.webp", "doc/x.md"), "/samples/arcane-library.isomap.webp");
  assert.equal(rewrite("../module/tokens/kenney-adventurer.webp", "doc/x.md"), "/samples/kenney-adventurer.webp");
  assert.equal(rewrite("../examples/scifi-dungeon/tokens/build/duster.webp", "doc/x.md"), "/samples/duster.webp");
  assert.equal(rewrite("../README.md#installing", "doc/x.md"), "/install/#installing-in-foundry-vtt-v14");
  assert.match(rewrite("../src/isomap/model.titan", "doc/x.md"), /^https:\/\/github\.com\/mascarenhas\/foundry-isomap\/blob\/main\//);
  for (const href of ["file:///bad", "//bad", "javascript:bad", "missing.md"]) assert.throws(() => rewrite(href, "doc/x.md"));
  assert.throws(() => rewrite("https://other.example/a.jpg", "doc/x.md", true), /External embed/);
});

test("template slot typing, HTML escape, reciprocal hreflang and full live renderPages()", () => {
  const html = "<html lang=\"{{lang}}\"><title>{{title}}</title>{{{nav}}}{{{body}}}</html>";
  const data = { lang: "en", title: "<&", nav: "<nav></nav>", body: '<a href="/guide/#move">go</a>' };
  const page = template(html, data, "home");
  assert.equal(page, `<html lang="en"><title>&lt;&amp;</title><nav></nav>${data.body}</html>`);
  assert.throws(() => template(html.replace("{{title}}", "{{{title}}}"), data, "home"), /Invalid template slot/);
  assert.throws(() => template(html.replace("{{title}}", ""), data, "home"), /Missing/);

  const pages = new Map([["/", page], ["/guide/", '<h2 id="move">Controls</h2>']]);
  checkLinks(pages, new Set());
  pages.set("/guide/", "<h2>Controls</h2>");
  assert.throws(() => checkLinks(pages, new Set()), /Broken fragment/);
  pages.delete("/guide/");
  assert.throws(() => checkLinks(pages, new Set()), /Broken URL/);

  // Live bilingual site render + link + reciprocal hreflang check (no Wasm needed).
  const live = renderPages();
  assert.equal(live.pages.size, 28);
  assert.ok(live.titles.map.en && live.titles.map["pt-BR"]);
  assert.ok(live.titles.token.en && live.titles.token["pt-BR"]);
  // Verify app shells have zero HTML header, empty #studio-panel, and viewport guard on map only.
  for (const route of ["/editor/", "/pt-br/editor/", "/tokens/", "/pt-br/tokens/"]) {
    const doc = live.pages.get(route);
    assert.ok(!doc.includes("<header"), `${route}: app page must not render an HTML header`);
    assert.match(doc, /<main id="studio-panel" class="studio-panel"><\/main>/, `${route}: empty cui-page container`);
    assert.equal(doc.includes('id="map-viewport-guard"'), route.includes("/editor/"), `${route}: guard presence`);
  }
  // Collect expected non-HTML static files referenced by live pages so checkLinks passes.
  const files = new Set([
    "apps/boot.mjs", "assets/favicon.svg", "assets/style.css", "assets/studio.css", "assets/site.js",
    "THIRD_PARTY_NOTICES.md", "licenses/titan-cui.txt", "licenses/titan-gpu.txt", "licenses/LICENSE-Inter.txt",
    "licenses/libwebp-COPYING.txt", "licenses/libwebp-PATENTS.txt",
    "samples/arcane-library.isomap.webp", "samples/kenney-adventurer.webp", "samples/scifi-dungeon.isomap.webp",
    ...["duster", "wraith", "doc", "preserved", "preserved_mercenary", "smoca", "sparky"].map(n => `samples/${n}.webp`),
  ]);
  for (const doc of live.pages.values()) {
    for (const [, shot] of doc.matchAll(/\s(?:href|src)=["']\/(shots\/[\w.-]+\.png)["']/g)) files.add(shot);
  }
  checkLinks(live.pages, files);
});
