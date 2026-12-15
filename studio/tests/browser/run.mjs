import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { client, renderer, withSite } from "../../../site/tests/host.mjs";
import { connect } from "../mcp.mjs";
import { canvasOf, delta, drop, facts, file, frames, healthy, key, manifest, metadata, open, openGuarded,
  sameArt, save, shot, waitFor } from "./driver.mjs";
import { decksPtBR, editor, editorTouch, importArt, scifiOverhaul } from "./editor.mjs";
import { legacyV1Map, strip } from "./fixtures.mjs";
import { tuner, tunerTouch } from "./tuner.mjs";

async function interop(page, input, output) {
  assert.notEqual(resolve(input), resolve(output));
  mkdirSync(output, { recursive: true });
  const bundle = readFileSync(join(input, "optics.isomap.webp"));
  const sheet = readFileSync(join(input, "grid.webp"));
  const map = manifest(bundle);
  assert.ok(map.lights.some(light => light.optics));
  assert.ok(metadata(sheet).frameGrid);

  await open(page, "/editor/");
  await drop(page, join(input, "optics.isomap.webp"));
  await waitFor(page, x => x.cols === map.grid.cols && x.rows === map.grid.rows && x.camera, "MCP map opened");
  const saved = manifest(await save(page, output, "optics.isomap.webp"));
  assert.deepEqual(saved.lights, map.lights);
  assert.deepEqual(saved.layers, map.layers);

  await open(page, "/tokens/");
  await drop(page, join(input, "grid.webp"));
  await waitFor(page, x => x.raw === false && x.anchor, "MCP sheet opened");
  const savedSheet = await save(page, output, "grid.webp");
  assert.deepEqual(metadata(savedSheet).frameGrid, metadata(sheet).frameGrid);
  sameArt(sheet, savedSheet);
}

async function reload(page) {
  await page.reload();
  await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
  await healthy(page);
}

async function samples(page, { gets, dir }) {
  // 1. Unknown sample ignored; Map Editor downloads ONLY map-editor.wasm.bin and 0 traces.
  await open(page, "/editor/?sample=not-a-path");
  console.log("WebGL2", await renderer(page));
  assert.ok(!gets.some(path => path.startsWith("/samples/")));
  assert.equal(gets.filter(path => path.endsWith("map-editor.wasm.bin")).length, 1);
  assert.equal(gets.filter(path => path.endsWith("token-editor.wasm.bin")).length, 0);
  assert.equal(gets.filter(path => path.includes(".wasm.trace")).length, 0, "0 B cold trace on Map Editor");
  assert.ok(!gets.some(path => path.endsWith(".wasm")));

  // 2. Arcane Library deep link loads the v2 .isomap.webp sample.
  await open(page, "/editor/?sample=library");
  await waitFor(page, f => f.cols === 24 && f.rows === 24 && f.camera, "Library v2 sample", 30000);
  await shot(page, "library");
  const libWebp = await save(page, dir, "library-v2.isomap.webp");
  assert.equal(manifest(libWebp).version, 2, "arcane-library.isomap.webp is v2");
  assert.ok(gets.includes("/samples/arcane-library.isomap.webp"), "the sample is fetched as WebP");

  // 3. Sci-Fi Dungeon deep link zooms and fits cleanly.
  await open(page, "/editor/?sample=scifi");
  const world = await waitFor(page, x => x.cols === 76 && x.rows === 54 && x.camera, "Sci-Fi deep link", 30000);
  const before = await shot(page, "scifi");
  await key(page, "=");
  await waitFor(page, x => x.camera?.[2] > world.camera[2], "Zoom");
  assert.ok(delta(before, await shot(page), world.viewport) > 4);
  await key(page, "f");
  await waitFor(page, x => x.camera?.[2] === world.camera[2], "Fit");

  // 4. Legacy /tuner/ and /pt-br/tuner/ redirect 301 to /tokens/ and /pt-br/tokens/.
  await page.goto("/tuner/");
  await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
  assert.equal(new URL(page.url()).pathname, "/tokens/");
  await page.goto("/pt-br/tuner/");
  await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
  assert.equal(new URL(page.url()).pathname, "/pt-br/tokens/");
  assert.equal(await page.evaluate(() => document.documentElement.lang), "pt-BR");

  // 5. Token Editor downloads ONLY token-editor.wasm.bin and 0 traces.
  const tokenStart = gets.length;
  await open(page, "/tokens/?sample=kenney");
  await waitFor(page, f => f.anchor?.[1] === 72, "Kenney sample", 30000);
  const tokenGets = gets.slice(tokenStart);
  assert.equal(tokenGets.filter(path => path.endsWith("token-editor.wasm.bin")).length, 1);
  assert.equal(tokenGets.filter(path => path.endsWith("map-editor.wasm.bin")).length, 0);
  assert.equal(tokenGets.filter(path => path.includes(".wasm.trace")).length, 0, "0 B cold trace on Token Editor");

  await open(page, "/tokens/?sample=duster");
  await waitFor(page, x => x.anchor?.[0] === 96 && x.anchor[1] === 184, "Duster deep link", 30000);
  await shot(page, "duster");
  await reload(page);
}

async function optInDebugTrace(page, { gets }) {
  await open(page, "/editor/?debug=trace");
  assert.equal(gets.filter(path => path.endsWith("map-editor.wasm.trace.bin")).length, 1, "?debug=trace fetches map trace");
  await open(page, "/tokens/?debug=trace");
  assert.equal(gets.filter(path => path.endsWith("token-editor.wasm.trace.bin")).length, 1, "?debug=trace fetches token trace");
}

async function resilience(page, { dir }) {
  await open(page, "/editor/");
  const map = "module/maps/arcane-library.isomap.webp";
  await drop(page, map);
  const library = await waitFor(page, f => f.cols === 24 && f.camera, "local v2 library drop");
  const bytes = await save(page, dir, "library.isomap.webp");
  assert.equal(manifest(bytes).version, 2);
  assert.deepEqual(manifest(bytes).doors, manifest(readFileSync(map)).doors);

  // A legacy v2 .zip converts once (dirty) and saves as .isomap.webp.
  await drop(page, "tests/fixtures/legacy/arcane-library.zip");
  await waitFor(page, f => f.cols === 24 && f.camera, "legacy v2 zip drop");
  assert.equal(manifest(await save(page, dir, "library-from-zip.isomap.webp")).version, 2);

  // Unrecognized bytes leave the previous document open.
  await drop(page, [file("not-valid.zip", Buffer.from("not a zip"))]);
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.equal((await facts(page)).cols, 24, "bad bundle leaves previous document open");

  // Legacy v1 ZIP is rejected with upgrade guidance without crashing or losing the open map.
  await drop(page, [legacyV1Map()]);
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.match(await page.locator("#studio-error").textContent(), /upgrade|v1|v2/i);
  assert.equal((await facts(page)).cols, 24, "v1 rejection keeps previous document open");

  await drop(page, map);
  await healthy(page);
  const canvas = canvasOf(page);
  const image = await shot(page);
  await canvas.evaluate(async c => {
    const gl = c.getContext("webgl2"), loss = gl.getExtension("WEBGL_lose_context");
    const lost = new Promise(resolve => c.addEventListener("webglcontextlost", resolve, { once: true }));
    loss.loseContext();
    await lost;
    await new Promise(requestAnimationFrame);
    const restored = new Promise(resolve => c.addEventListener("webglcontextrestored", resolve, { once: true }));
    loss.restoreContext();
    await restored;
  });
  await frames(page, 8);
  await key(page, "f");
  assert.ok(delta(image, await shot(page), library.viewport) < 3, "context restoration preserves the scene");
  await page.setViewportSize({ width: 960, height: 600 });
  await waitFor(page, x => x.viewport && x.viewport[2] > 300, "narrow desktop 960×600");
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitFor(page, x => x.viewport && x.viewport[2] > 600, "wide restore 1440×900");
}

async function rejectFiles(page) {
  await open(page, "/tokens/");
  const canvas = canvasOf(page);
  for (const [n, length] of [[257, 1], [1, 64 * 1024 ** 2 + 1], [3, 46 * 1024 ** 2]]) {
    await canvas.evaluate((c, [n, length]) => {
      const dt = new DataTransfer();
      const blob = new Blob([new Uint8Array(length)]);
      for (let i = 0; i < n; ++i) dt.items.add(new File([blob], `bad-${i}.png`));
      c.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [n, length]);
    assert.match(await page.locator("#studio-error").textContent(), /256 files/);
  }
  // Force a browser read failure on part 2 after a real part 1 has been accepted.
  await canvas.evaluate(c => {
    const dt = new DataTransfer();
    for (const name of ["first.png", "stop.png"]) dt.items.add(new File([name], name));
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== "stop.png") return read.call(this);
      File.prototype.arrayBuffer = read;
      return Promise.reject(new DOMException("Read interrupted", "NotReadableError"));
    };
    c.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.locator("#studio-error").filter({ hasText: "Read interrupted" }).waitFor();
  await drop(page, [strip(true)]);
  await waitFor(page, x => x.anchor?.[0] === 16, "successful fresh batch after abort");
  await healthy(page);
}

async function unsupported(page, { feature }) {
  await page.addInitScript(which => {
    if (which === "JSPI") delete WebAssembly.promising;
    else {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (name, ...rest) {
        return name === "webgl2" ? null : get.call(this, name, ...rest);
      };
    }
  }, feature);
  await page.goto("/editor/");
  await page.locator("#studio-error").filter({ hasText: feature }).waitFor();
  assert.equal(await page.locator("[data-ready]").count(), 0);
}

async function viewport(page, { viewport: size, deviceScaleFactor, dir, gets }) {
  const expectGuard = size.width < 768 || size.height < 500 || (size.width < 900 && size.height > size.width);
  if (expectGuard) {
    const before = gets.length;
    await openGuarded(page, "/editor/?sample=library");
    assert.equal(gets.slice(before).filter(p => p.endsWith(".wasm.bin")).length, 0,
      `Map Editor guarded at ${size.width}×${size.height} must not fetch Wasm`);
  } else {
    await open(page, "/editor/?sample=library");
    const info = await waitFor(page, f => f.cols === 24 && f.viewport, `responsive editor ${size.width}×${size.height}`);
    const backing = await canvasOf(page).evaluate(c => c.width / c.clientWidth);
    assert.ok(Math.abs(backing - deviceScaleFactor) < 0.1);
    assert.ok(info.viewport[2] >= 300 && info.viewport[3] > 200);
    const image = await shot(page, `editor-${size.width}x${size.height}-${deviceScaleFactor}`);
    await key(page, "=");
    await waitFor(page, x => x.camera?.[2] > info.camera[2], "responsive zoom");
    assert.ok(delta(image, await shot(page), info.viewport) > 3);
    assert.equal(manifest(await save(page, dir, `responsive-${size.width}x${size.height}.isomap.webp`)).grid.cols, 24);
  }

  // Token Editor runs on EVERY viewport (desktop, tablet, portrait phone, landscape phone).
  await open(page, "/tokens/");
  await drop(page, [strip(true)]);
  const sheet = await waitFor(page, x => x.anchor?.[0] === 16 && x.viewport, `responsive Token Editor ${size.width}×${size.height}`);
  assert.equal(sheet.compact, size.width < 860, `compact flag at ${size.width}×${size.height}`);
  assert.ok(sheet.viewport[2] > 180 && sheet.viewport[3] > 140);
  await shot(page, `tokens-${size.width}x${size.height}-${deviceScaleFactor}`);
  sameArt(strip(true).buffer, await save(page, dir, `responsive-${size.width}x${size.height}.webp`));
}

async function validateNative(dir) {
  const native = await connect(dir);
  try {
    for (const name of ["library.isomap.webp", "room.isomap.webp", "grid.isomap.webp", "rect.isomap.webp",
      "baked.isomap.webp", "edited.webp"]) {
      const kind = name.endsWith(".isomap.webp") ? "map" : "sheet";
      await native.call(`${kind}_open`, { path: name, discardDirty: true });
      await native.call(`${kind}_validate`, {});
    }
  } finally { await native.close(); }
}

const input = process.env.STUDIO_BROWSER_IMPORT_DIR, output = process.env.STUDIO_BROWSER_EXPORT_DIR;
assert.equal(Boolean(input), Boolean(output), "Both interop directories are required");
const dir = mkdtempSync(join(tmpdir(), "studio-browser-"));
try {
  await withSite(async (browser, site) => {
    const run = async (name, testFn, options = {}) => {
      const { viewport: vp, deviceScaleFactor, debugTrace, hasTouch } = options;
      const c = await client(browser, site, {
        viewport: vp ?? { width: 1440, height: 900 },
        deviceScaleFactor: deviceScaleFactor ?? 1,
        debugTrace: debugTrace === true,
        hasTouch: Boolean(hasTouch),
      });
      try {
        await testFn(c.page, { ...c, dir, ...options });
        console.log(`ok ${name} (${c.gets.length} same-origin static GETs)`);
      } catch (error) {
        await c.page.screenshot({ path: "build/verify/studio-browser/failure.png" });
        console.error(name, error, await facts(c.page));
        throw error;
      } finally { await c.close(); }
    };
    if (input) {
      await run("MCP → real browser → files", page => interop(page, input, output));
      return;
    }
    await run("two-app samples, 0 B trace, /tuner/ 301 redirect and v2 library", samples);
    await run("opt-in ?debug=trace fetches compressed trace", optInDebugTrace, { debugTrace: true });
    await run("local upload, malformed/v1 rejection, WebGL loss/restore, resize", resilience);
    await run("quotas and rejected partial batches", rejectFiles);
    for (const feature of ["JSPI", "WebGL2"]) await run(`missing ${feature}`, unsupported, { feature });
    for (const [width, height, dpr] of [[1440, 900, 2], [960, 600, 1], [1024, 768, 1], [390, 844, 1], [844, 390, 1]]) {
      await run(`responsive ${width}×${height} @${dpr}`, viewport, { viewport: { width, height }, deviceScaleFactor: dpr });
    }
    for (const kind of ["grid", "rect", "baked"]) await run(`palette ${kind}`, importArt, { kind });
    await run("editor, layers, undo, switches, optics and token sight", editor);
    await run("scifi stairs stack, one-click Test Sight and D-8 lower-deck timing", scifiOverhaul);
    await run("pt-BR Decks & Layers at 768×500", decksPtBR, { viewport: { width: 768, height: 500 } });
    await run("Token Editor, raw confirmation, safe handle, grounding and compact resize", tuner);
    await run("mobile Token Editor touch scroll, foot handle and pinch (390×844)", tunerTouch, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    await run("tablet Map Editor touch pinch-zoom and palette scroll (1024×768)", editorTouch, {
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
    });
    await validateNative(dir);
    console.log("STUDIO_BROWSER_AND_NATIVE_EXPORTS_VERIFIED");
  });
} finally { rmSync(dir, { recursive: true, force: true }); }
