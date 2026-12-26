// isomap-convert (tools/isomap_convert.titan): `make test-convert` runs this with CONVERT_BIN set.
// Every output is also read back by independent decoders: Pillow (libwebp) and Chromium.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import zlib from "node:zlib";
import { chromium } from "playwright-core";
import { png, rectPng, spritesheet, v2Bundle } from "./lib/bundle.mjs";

const repo = path.resolve(import.meta.dirname, "..");
const BIN = process.env.CONVERT_BIN || path.join(repo, "build/studio/native/isomap-convert");
const CHROME = process.env.TITAN_CHROME
  || path.join(os.homedir(), ".local/chrome-headless-shell-linux64/chrome-headless-shell");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "isomap-convert-test-"));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

let dirs = 0;
const dir = name => {
  const d = path.join(scratch, `${++dirs}-${name}`);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const put = (file, bytes) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
};

function convert(args, { json = true } = {}) {
  const r = spawnSync(BIN, json ? ["--json", ...args] : args, { encoding: "buffer", maxBuffer: 64 << 20 });
  const stdout = r.stdout.toString("utf8");
  return { code: r.status, stdout, stderr: r.stderr.toString("utf8"), report: json && r.status !== 2 ? JSON.parse(stdout) : null };
}
const item = (report, suffix) => {
  const found = report.items.filter(i => i.input.endsWith(suffix));
  assert.equal(found.length, 1, `exactly one report item for ${suffix}: ${JSON.stringify(report.items)}`);
  return found[0];
};

// --- RFC 9649 container reading (independent of the Titan implementation) ---
function chunks(bytes) {
  assert.equal(bytes.toString("latin1", 0, 4), "RIFF");
  assert.equal(bytes.toString("latin1", 8, 12), "WEBP");
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length);
  const out = [];
  for (let at = 12; at < bytes.length;) {
    const size = bytes.readUInt32LE(at + 4);
    out.push({ fourcc: bytes.toString("latin1", at, at + 4), payload: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return out;
}
function envelope(payload) {
  const [format, codec] = payload;
  const nameLength = payload.readUInt16LE(2);
  const size = payload.readUInt32LE(4);
  assert.equal(format, 1);
  const name = payload.toString("utf8", 8, 8 + nameLength);
  let body = payload.subarray(8 + nameLength);
  if (codec === 1) body = zlib.inflateSync(body);
  else assert.equal(codec, 0);
  assert.equal(body.length, size);
  return { name, body };
}
const meta = (bytes, fourcc) => {
  const c = chunks(bytes).find(c => c.fourcc === fourcc);
  return c ? JSON.parse(envelope(c.payload).body.toString("utf8")) : null;
};
const nested = bytes => chunks(bytes).filter(c => c.fourcc === "ISOF").map(c => envelope(c.payload));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function leftovers(root) {
  return fs.readdirSync(root, { recursive: true }).filter(name => /(^|\/)\.isostudio-/.test(name));
}

// --- Fixtures ---
const FACINGS = ["ne", "e", "se", "s", "sw", "w", "nw", "n"];
// Straight RGBA with opaque, translucent and fully transparent pixels.
const pixel = (c, r, x, y) => [(x * 37 + c * 50) & 255, (y * 23 + r * 30) & 255, (x * y) & 255,
  x < 4 ? 0 : x < 10 ? 40 + ((x * 13 + y * 7) % 200) : 255];
const sheetPng = (extra = {}) => spritesheet({ frame: [16, 20], anchor: [8, 18], facings: FACINGS,
  animations: { idle: { start: 0, count: 1 }, run: { start: 1, count: 2, fps: 8 } }, ...extra }, 3, 8,
(c, r, x, y) => pixel(c, r, x, y));
const TILESET_V1 = JSON.stringify({ format: "foundry-isomap-tileset", version: 1, tileWidth: 64, tileHeight: 32,
  grid: { frame: [1, 1], margin: [1, 0], gap: [1, 0] }, tiles: [
    { name: "ice", kind: "ground", cell: [1, 0], tags: ["cold"] },
    { name: "alias", kind: "upright", piece: "pillar", rect: [3, 0, 1, 1], flipX: true },
    { name: "wall", kind: "wall", side: "custom", span: [[0, 0], [1, 1]], twoSided: true, cell: [0, 0] }] });
const TILESET_V2 = JSON.stringify({ format: "foundry-isomap-tileset", version: 2, tileWidth: 128, tileHeight: 64,
  image: "old.png", tiles: [
    { name: "water", category: "floor", image: "old.png", rect: [0, 0, 2, 1], terrain: "~", floor: true, note: null },
    { name: "crate", category: "prop", image: "old.png", rect: [2, 0, 2, 1], prop: { piece: "pillar" } }] });
const COLORS = [[0, 255, 0, 255], [255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 255, 128]];
const tilesetPng = text => png(4, 1, x => COLORS[x], { "isomap.tileset": text });

// --- Independent readers ---
function pillow(files) {
  const code = `
import json, sys
from PIL import Image
out = []
for f in sys.argv[1:]:
    im = Image.open(f); im.load()
    out.append([im.format, im.size[0], im.size[1], im.mode])
print(json.dumps(out))`;
  return JSON.parse(execFileSync("python3", ["-c", code, ...files], { encoding: "utf8" }));
}
let browser;
before(async () => {
  assert.ok(fs.existsSync(BIN), `${BIN} is missing: run make studio-native`);
  assert.ok(fs.existsSync(CHROME), `Chromium not found at ${CHROME}: set TITAN_CHROME`);
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(() => browser?.close());
async function chromiumSizes(buffers) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async list => Promise.all(list.map(async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: "image/webp" });
      const bitmap = await createImageBitmap(blob);
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.src = url;
      await img.decode();
      URL.revokeObjectURL(url);
      return [bitmap.width, bitmap.height, img.naturalWidth, img.naturalHeight];
    })), buffers.map(b => b.toString("base64")));
  } finally {
    await page.close();
  }
}

// --- Tests ---

test("defaults reproduce the committed WebP samples byte for byte (map v2 + LICENSE, map v1, sheet)", () => {
  const out = dir("samples");
  const legacy = path.join(repo, "tests/fixtures/legacy");
  const r = convert(["--verify", "-o", out, `${legacy}/arcane-library.zip`, `${legacy}/kenney-adventurer.png`,
    `${legacy}/v1-synthetic.zip`]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.report.ok, true);
  for (const it of r.report.items) assert.equal(it.verified, true);
  const same = (a, b) => assert.ok(fs.readFileSync(path.join(out, a)).equals(fs.readFileSync(path.join(repo, b))), a);
  same("arcane-library.isomap.webp", "module/maps/arcane-library.isomap.webp");
  same("kenney-adventurer.webp", "module/tokens/kenney-adventurer.webp");
  same("v1-synthetic.isomap.webp", "tests/fixtures/legacy/v1-synthetic.isomap.webp");
  // Container-only: the v1 map stays v1; LICENSE.txt is carried verbatim.
  const v1 = fs.readFileSync(path.join(out, "v1-synthetic.isomap.webp"));
  assert.equal(meta(v1, "ISOM").version, 1);
  const arcane = nested(fs.readFileSync(path.join(out, "arcane-library.isomap.webp")));
  assert.deepEqual(arcane.map(e => e.name), ["LICENSE.txt", "sheets/kenney.webp"]);
  assert.equal(arcane[0].body.toString("utf8"), execFileSync("unzip", ["-p", `${legacy}/arcane-library.zip`, "LICENSE.txt"], { encoding: "utf8" }));
  assert.deepEqual(leftovers(out), []);
});

test("Pillow and Chromium decode every output and every nested sheet", async () => {
  const out = dir("readers");
  const legacy = path.join(repo, "tests/fixtures/legacy");
  put(path.join(out, "in/sheet.png"), sheetPng());
  put(path.join(out, "in/tiles.png"), tilesetPng(TILESET_V1));
  const r = convert(["--verify", "-o", path.join(out, "o"), `${legacy}/arcane-library.zip`, `${legacy}/v1-synthetic.zip`,
    path.join(out, "in/sheet.png"), path.join(out, "in/tiles.png")]);
  assert.equal(r.code, 0, r.stderr);
  const files = r.report.items.map(i => i.output);
  const buffers = files.map(f => fs.readFileSync(f));
  for (const b of buffers.slice(0, 2)) {
    for (const e of nested(b).filter(e => e.name.endsWith(".webp"))) {
      const f = path.join(out, `nested-${files.length}-${path.basename(e.name)}`);
      fs.writeFileSync(f, e.body);
      files.push(f);
      buffers.push(e.body);
    }
  }
  assert.equal(files.length, 4 + 1 + 2);
  const pil = pillow(files);
  const chrome = await chromiumSizes(buffers);
  pil.forEach(([format, w, h], i) => {
    assert.equal(format, "WEBP", files[i]);
    assert.deepEqual(chrome[i], [w, h, w, h], files[i]);
  });
  // Covers are at most 160 px; the nested arcane sheet keeps its full size.
  assert.ok(pil[0][1] <= 160 && pil[0][2] <= 160);
  assert.deepEqual(pil.at(-3).slice(1, 3), [1011, 530]);
});

test("single input with --out names the file; a wrong suffix fails the item", () => {
  const d = dir("single");
  const src = put(path.join(d, "hero.png"), sheetPng());
  let r = convert(["-o", path.join(d, "custom/name.webp"), src]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(item(r.report, "hero.png").output, path.join(d, "custom/name.webp"));
  assert.ok(fs.existsSync(path.join(d, "custom/name.webp")));
  r = convert(["-o", path.join(d, "bad.isomap.webp"), src]);
  assert.equal(r.code, 1);
  assert.match(item(r.report, "hero.png").reason, /\.webp \(not \.isomap\.webp\)/);
  r = convert(["-o", path.join(d, "map.webp"), path.join(repo, "tests/fixtures/legacy/v1-synthetic.zip")]);
  assert.equal(r.code, 1);
  assert.match(r.report.items[0].reason, /must end in \.isomap\.webp/);
  // Default: beside the input.
  r = convert([src], { json: false });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /^converted .*hero\.png -> .*hero\.webp/m);
  assert.ok(fs.existsSync(path.join(d, "hero.webp")));
});

test("--recursive mirrors nested directories, skips untagged PNGs and WebP, ignores other files", () => {
  const d = dir("tree");
  const src = path.join(d, "src");
  put(path.join(src, "a/b/c/hero.png"), sheetPng());
  put(path.join(src, "a/tiles.png"), tilesetPng(TILESET_V2));
  fs.copyFileSync(path.join(repo, "tests/fixtures/legacy/v1-synthetic.zip"), path.join(src, "a/b/map.zip"));
  put(path.join(src, "a/plain.png"), png(2, 2, () => [1, 2, 3, 255]));
  put(path.join(src, "done.webp"), fs.readFileSync(path.join(repo, "module/tokens/kenney-adventurer.webp")));
  put(path.join(src, "notes.txt"), "keep");
  const out = path.join(d, "deep/out");
  const r = convert(["-r", "--verify", "-o", out, src]);
  assert.equal(r.code, 0, r.stderr);
  const status = Object.fromEntries(r.report.items.map(i => [path.relative(src, i.input), i.status]));
  assert.deepEqual(status, { "a/b/c/hero.png": "converted", "a/b/map.zip": "converted", "a/plain.png": "skipped",
    "a/tiles.png": "converted", "done.webp": "skipped" });
  for (const f of ["a/b/c/hero.webp", "a/b/map.isomap.webp", "a/tiles.webp"]) assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.equal(item(r.report, "map.zip").kind, "map");
  assert.equal(item(r.report, "hero.png").kind, "sheet");
  assert.equal(item(r.report, "tiles.png").kind, "tileset");
  assert.deepEqual(leftovers(d), []);
});

test("symlinks are never followed: a loop terminates and linked files are not converted", () => {
  const d = dir("links");
  const src = path.join(d, "src");
  put(path.join(src, "real/hero.png"), sheetPng());
  const outside = put(path.join(d, "outside/elsewhere.png"), sheetPng());
  fs.symlinkSync(src, path.join(src, "real/loop"));
  fs.symlinkSync(outside, path.join(src, "real/linked.png"));
  const r = convert(["-r", src]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.report.items.map(i => path.relative(src, i.input)), ["real/hero.png"]);
  assert.ok(!fs.existsSync(path.join(d, "outside/elsewhere.webp")));
});

test("--out inside the input tree is never walked", () => {
  const d = dir("inside");
  put(path.join(d, "hero.png"), sheetPng());
  put(path.join(d, "out/stale.png"), sheetPng());
  const r = convert(["-r", "-o", path.join(d, "out"), d]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.report.items.map(i => path.basename(i.input)), ["hero.png"]);
  assert.ok(fs.existsSync(path.join(d, "out/hero.webp")) && !fs.existsSync(path.join(d, "out/out")));
});

test("case-folded output collisions fail every colliding item before anything is written", () => {
  const d = dir("collide");
  put(path.join(d, "Hero.png"), sheetPng());
  put(path.join(d, "hero.png"), sheetPng());
  put(path.join(d, "other.png"), sheetPng());
  const r = convert(["-r", d]);
  assert.equal(r.code, 1);
  assert.equal(item(r.report, "Hero.png").status, "failed");
  assert.equal(item(r.report, "/hero.png").status, "failed");
  assert.match(item(r.report, "/hero.png").reason, /collides/);
  assert.equal(item(r.report, "other.png").status, "converted");
  assert.deepEqual(fs.readdirSync(d).filter(f => /hero\.webp$/i.test(f)), []);
});

test("ambiguous, untagged, malformed and missing inputs fail; the others still convert (exit 1)", () => {
  const d = dir("partial");
  const good = put(path.join(d, "good.png"), sheetPng());
  const both = put(path.join(d, "both.png"), png(2, 2, () => [0, 0, 0, 255], { isomap: "{}", "isomap.tileset": TILESET_V1 }));
  const plain = put(path.join(d, "plain.png"), png(2, 2, () => [0, 0, 0, 255]));
  const broken = put(path.join(d, "broken.png"), Buffer.from("\x89PNG\r\n\x1a\nnope", "latin1"));
  const text = put(path.join(d, "notes.txt"), "hello");
  const r = convert([good, both, plain, broken, text, path.join(d, "missing.zip")]);
  assert.equal(r.code, 1);
  assert.equal(r.report.ok, false);
  assert.equal(item(r.report, "good.png").status, "converted");
  assert.match(item(r.report, "both.png").reason, /^ambiguous/);
  assert.match(item(r.report, "plain.png").reason, /without isomap/);
  assert.match(item(r.report, "broken.png").reason, /^malformed input/);
  assert.match(item(r.report, "notes.txt").reason, /not a ZIP, PNG or WebP/);
  assert.match(item(r.report, "missing.zip").reason, /no such file/);
  for (const it of r.report.items.filter(i => i.status === "failed")) assert.equal(it.output, undefined);
  assert.ok(fs.existsSync(path.join(d, "good.webp")));
});

test("usage errors exit 2", () => {
  const d = dir("usage");
  const src = put(path.join(d, "hero.png"), sheetPng());
  for (const args of [["-q", "0", src], ["-q", "101", src], ["--quality=abc", src], ["--bogus", src], [], [d], ["-o"]]) {
    const r = convert(args, { json: false });
    assert.equal(r.code, 2, `${args.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, /^isomap-convert: /);
  }
  assert.ok(!fs.existsSync(path.join(d, "hero.webp")));
  const v = convert(["--version"], { json: false });
  assert.equal(v.code, 0);
  assert.equal(v.stdout.trim(), "isomap-convert 0.7.1");
  assert.match(convert(["--help"], { json: false }).stdout, /--recursive/);
});

test("--lossless is exact in premultiplied pixels (Pillow) and writes VP8L", () => {
  const d = dir("lossless");
  const src = put(path.join(d, "hero.png"), sheetPng());
  const r = convert(["--lossless", "--verify", src]);
  assert.equal(r.code, 0, r.stderr);
  const out = path.join(d, "hero.webp");
  assert.deepEqual(chunks(fs.readFileSync(out)).map(c => c.fourcc), ["VP8X", "VP8L", "ISOS"]);
  const code = `
import sys
from PIL import Image
def premul(f):
    px = Image.open(f).convert("RGBA").tobytes()
    out = bytearray(px)
    for i in range(0, len(px), 4):
        a = px[i + 3]
        for k in range(3):
            out[i + k] = (px[i + k] * a + 127) // 255
    return bytes(out)
print("same" if premul(sys.argv[1]) == premul(sys.argv[2]) else "differ")`;
  assert.equal(execFileSync("python3", ["-c", code, src, out], { encoding: "utf8" }).trim(), "same");
  // Lossy default: alpha exact, colorless where transparent.
  const lossy = convert(["--overwrite", "-q", "60", "--verify", src]);
  assert.equal(lossy.code, 0, lossy.stderr);
  assert.deepEqual(chunks(fs.readFileSync(out)).map(c => c.fourcc), ["VP8X", "ALPH", "VP8 ", "ISOS"]);
});

test("--hash names outputs after the SHA-256 of their bytes; --overwrite is required to replace", () => {
  const d = dir("hash");
  const src = put(path.join(d, "hero.png"), sheetPng());
  let r = convert(["--hash", src]);
  assert.equal(r.code, 0, r.stderr);
  const it = item(r.report, "hero.png");
  const bytes = fs.readFileSync(it.output);
  assert.equal(it.sha256, sha256(bytes));
  assert.equal(path.basename(it.output), `hero-${it.sha256.slice(0, 8)}.webp`);
  assert.equal(it.bytesOut, bytes.length);
  assert.equal(it.bytesIn, fs.statSync(src).size);
  r = convert([src]);
  assert.equal(r.code, 0);
  r = convert([src]);
  assert.equal(r.code, 1);
  assert.match(item(r.report, "hero.png").reason, /exists/);
  r = convert(["--overwrite", src]);
  assert.equal(r.code, 0);
});

test("--json report schema", () => {
  const d = dir("json");
  const src = put(path.join(d, "hero.png"), sheetPng());
  const r = convert(["--verify", src, path.join(d, "missing.png")]);
  assert.deepEqual(Object.keys(r.report).sort(), ["items", "ok", "tool", "version"]);
  assert.equal(r.report.tool, "isomap-convert");
  assert.equal(r.report.version, "0.7.1");
  const [ok, bad] = r.report.items;
  assert.deepEqual(Object.keys(ok).sort(), ["bytesIn", "bytesOut", "input", "kind", "output", "sha256", "status", "verified"]);
  assert.deepEqual(Object.keys(bad).sort(), ["bytesIn", "input", "reason", "status", "verified"]);
  assert.equal(ok.verified, true);
  assert.equal(bad.verified, false);
  assert.match(r.stderr, /^converted .*\n^failed .*missing\.png/m);
});

test("tileset metadata is normalized to v2 without image references and still compiles after a --hash rename", () => {
  const d = dir("tilesets");
  const v1 = put(path.join(d, "v1/legacy.png"), tilesetPng(TILESET_V1));
  const v2 = put(path.join(d, "v2/old.png"), tilesetPng(TILESET_V2));
  const r = convert(["--hash", "--verify", v1, v2]);
  assert.equal(r.code, 0, r.stderr);
  for (const it of r.report.items) {
    assert.equal(it.kind, "tileset");
    assert.equal(it.verified, true); // --verify re-validates the normalized metadata against the image
    assert.match(path.basename(it.output), /^(legacy|old)-[0-9a-f]{8}\.webp$/);
    const doc = meta(fs.readFileSync(it.output), "ISOT");
    assert.equal(doc.version, 2);
    assert.equal(doc.image, undefined);
    for (const tile of doc.tiles) assert.equal(tile.image, undefined, JSON.stringify(tile));
  }
  const upgraded = meta(fs.readFileSync(item(r.report, "legacy.png").output), "ISOT");
  assert.deepEqual(upgraded.tiles.map(t => t.name).sort(), ["alias", "ice", "wall"]);
  const stripped = meta(fs.readFileSync(item(r.report, "old.png").output), "ISOT");
  assert.equal(stripped.tiles[0].note, null); // explicit nulls survive
});

test("a staged output that fails --verify is discarded: no output and no temporary file", () => {
  const d = dir("verify");
  const nested = path.join(d, "sub/dir");
  const src = put(path.join(d, "bad.png"), png(2, 2, () => [9, 9, 9, 255], { isomap: "not json" }));
  let r = convert(["--verify", "-o", path.join(nested, "bad.webp"), src]);
  assert.equal(r.code, 1);
  assert.equal(r.report.items[0].verified, false);
  assert.ok(fs.existsSync(nested));
  assert.deepEqual(fs.readdirSync(nested), []);
  // Without --verify the bytes are converted as they are.
  r = convert(["-o", path.join(nested, "bad.webp"), src]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(nested), ["bad.webp"]);
  assert.deepEqual(leftovers(scratch), []);
});

test("--verify rejects well-formed outputs that cannot be used and never replaces the destination", () => {
  const d = dir("unusable");
  const out = path.join(d, "out");
  const sheet = rectPng(64, 32, [200, 10, 10, 255]);
  const map = (tile, images = {}) => v2Bundle({ name: "lab", cols: 2, rows: 1,
    images: { "sheets/a.png": sheet, "notes.txt": Buffer.from("hello"), ...images },
    tiles: { ok: { image: "sheets/a.png", rect: [0, 0, 32, 32], anchor: [16, 16] }, bad: { anchor: [16, 16], ...tile } },
    layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: [{ x: 0, y: 0, tile: "ok" }, { x: 1, y: 0, tile: "bad" }] }] });
  // A 48 x 160 sheet: 3 x 8 frames of 16 x 20 px.
  const tagged = meta => png(48, 160, (x, y) => pixel(0, 0, x, y), { isomap: JSON.stringify(meta) });
  const valid = meta => tagged({ frame: [16, 20], anchor: [8, 18], facings: FACINGS,
    animations: { idle: { start: 0, count: 1 } }, ...meta });
  const cases = {
    "missing.zip": [map({ image: "sheets/gone.png", rect: [0, 0, 32, 32] }), /gone\.png is not an image in the bundle/],
    "nonimage.zip": [map({ image: "notes.txt" }), /notes\.txt is not an image in the bundle/],
    "outside.zip": [map({ image: "sheets/a.png", rect: [48, 0, 32, 32] }), /rect lies outside sheets\/a\.webp \(64x32\)/],
    "fake.zip": [map({ image: "sheets/a.png", rect: [0, 0, 8, 8] }, { "sheets/fake.png": Buffer.from("text") }),
      /sheets\/fake\.png is not an image/],
    "empty.png": [tagged({}), /unusable sheet metadata: frame/],
    "huge.png": [valid({ frame: [500, 20] }), /unusable sheet metadata: frame: .*inside the source image/],
    "anim.png": [valid({ animations: { run: { start: 2, count: 5, fps: 8 } } }), /unusable sheet metadata: animations\.run: .*row/],
  };
  for (const [name, [bytes]] of Object.entries(cases)) {
    put(path.join(d, name), bytes);
    const target = path.join(out, name.replace(/\.zip$/, ".isomap.webp").replace(/\.png$/, ".webp"));
    put(target, "previous");
  }
  const r = convert(["--verify", "--overwrite", "-o", out, ...Object.keys(cases).map(n => path.join(d, n))]);
  assert.equal(r.code, 1);
  for (const [name, [, reason]] of Object.entries(cases)) {
    const it = item(r.report, `/${name}`);
    assert.equal(it.status, "failed", name);
    assert.equal(it.verified, false, name);
    assert.match(it.reason, reason, name);
  }
  for (const file of fs.readdirSync(out)) assert.equal(fs.readFileSync(path.join(out, file), "utf8"), "previous", file);
  assert.deepEqual(leftovers(d), []);
  // The same inputs convert without --verify: they are well formed, merely unusable.
  const plain = convert(["--overwrite", "-o", out, path.join(d, "outside.zip"), path.join(d, "huge.png")]);
  assert.equal(plain.code, 0, plain.stderr);
});

test("a named symbolic link is not followed (like links found while walking)", () => {
  const d = dir("named-link");
  const real = put(path.join(d, "real.png"), sheetPng());
  fs.symlinkSync(real, path.join(d, "link.png"));
  fs.symlinkSync(d, path.join(d, "dirlink"));
  const r = convert(["-r", path.join(d, "link.png"), path.join(d, "dirlink")]);
  assert.equal(r.code, 1);
  for (const it of r.report.items) assert.match(it.reason, /symbolic link \(not followed\)/);
  assert.ok(!fs.existsSync(path.join(d, "real.webp")) && !fs.existsSync(path.join(d, "link.webp")));
  assert.match(convert(["--help"], { json: false }).stdout, /Symbolic links are never followed/);
});
