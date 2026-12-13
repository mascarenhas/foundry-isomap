import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { client, renderer, withSite } from "../../../site/tests/host.mjs";
import { connect } from "../mcp.mjs";
import { delta, facts, file, frames, healthy, key, manifest, metadata, open, pane, pick, sameArt, save, shot, waitFor } from "./driver.mjs";
import { editor, importArt } from "./editor.mjs";
import { strip } from "./fixtures.mjs";
import { tuner } from "./tuner.mjs";

async function interop(page, input, output) {
  assert.notEqual(resolve(input), resolve(output));
  mkdirSync(output, { recursive: true });
  const bundle = readFileSync(join(input, "optics.zip"));
  const sheet = readFileSync(join(input, "grid.png"));
  const map = manifest(bundle);
  assert.ok(map.lights.some(light => light.optics));
  assert.ok(metadata(sheet).frameGrid);
  await open(page, "/editor/");
  await pick(page, "map", join(input, "optics.zip"));
  await waitFor(page, x => x.cols === map.grid.cols && x.rows === map.grid.rows && x.camera, "MCP map opened");
  const saved = manifest(await save(page, output, "optics.zip"));
  assert.deepEqual(saved.lights, map.lights);
  assert.deepEqual(saved.layers, map.layers);
  await page.locator('[data-mode="tuner"]').click();
  await page.waitForURL("**/tuner/");
  await pick(page, "sheet", join(input, "grid.png"));
  await waitFor(page, x => x.raw === false && x.anchor, "MCP sheet opened");
  const savedSheet = await save(page, output, "grid.png");
  assert.deepEqual(metadata(savedSheet).frameGrid, metadata(sheet).frameGrid);
  sameArt(sheet, savedSheet);
}

async function reload(page) {
  await page.reload();
  await page.waitForSelector("[data-ready=true]", { timeout: 30000 });
  await healthy(page);
}

async function samples(page, { gets }) {
  await open(page, "/editor/?sample=not-a-path");
  console.log("WebGL2", await renderer(page));
  assert.ok(!gets.some(path => path.startsWith("/samples/")));
  await page.locator('[data-sample="library"]').click();
  await waitFor(page, f => f.cols === 24 && f.rows === 24, "Library button");
  await shot(page, "library");
  await page.locator('[data-mode="tuner"]').click();
  await page.waitForURL("**/tuner/");
  await page.locator('[data-sample="kenney"]').click();
  await waitFor(page, f => f.anchor?.[1] === 72, "Kenney sample");
  await pane(page, 272, 122);
  await waitFor(page, f => f.anchor?.[0] === 32, "one source-pixel nudge");
  const edited = await shot(page);
  await page.goBack();
  await waitFor(page, f => f.mode === "editor" && f.cols === 24, "Back keeps map");
  await page.goForward();
  const resumed = await waitFor(page, f => f.mode === "tuner" && f.anchor?.[0] === 32, "Forward keeps edited Tuner");
  assert.ok(delta(edited, await shot(page), resumed.viewport) < 1);
  assert.equal(gets.filter(path => path.endsWith(".wasm.bin")).length, 1, "mode switches reuse the VM");
  assert.equal(gets.filter(path => path.endsWith(".wasm.trace")).length, 1);
  assert.ok(!gets.some(path => path.endsWith(".wasm")));
  // Dismiss a real navigation prompt: the page's owner and dirty pixels must survive.
  const prompt = page.waitForEvent("dialog");
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const dialog = await prompt;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.dismiss();
  await key(page, "Control+z");
  await waitFor(page, f => f.anchor?.[0] === 31, "Undo after Stay");
  await key(page, "Control+y");
  await waitFor(page, f => f.anchor?.[0] === 32, "Redo after Stay");
  page.once("dialog", d => d.accept());
  await reload(page);
  await reload(page);
  await open(page, "/tuner/?sample=duster");
  await waitFor(page, x => x.anchor?.[0] === 96 && x.anchor[1] === 184, "Duster deep link", 30000);
  await shot(page, "duster");
  await open(page, "/editor/?sample=scifi");
  const world = await waitFor(page, x => x.cols === 76 && x.rows === 54 && x.camera, "Sci-Fi deep link", 30000);
  const before = await shot(page, "scifi");
  await key(page, "=");
  await waitFor(page, x => x.camera?.[2] > world.camera[2], "Zoom");
  assert.ok(delta(before, await shot(page), world.viewport) > 4);
  await key(page, "f");
  await waitFor(page, x => x.camera?.[2] === world.camera[2], "Fit");
}

async function resilience(page, { dir }) {
  await open(page, "/editor/");
  const map = "module/maps/arcane-library.zip";
  await pick(page, "map", map);
  const library = await waitFor(page, f => f.cols === 24 && f.camera, "local v1 upload");
  const bytes = await save(page, dir, "library.zip");
  assert.deepEqual(manifest(bytes).doors, manifest(readFileSync(map)).doors);
  await pick(page, "map", file("not-valid.zip", Buffer.from("not a zip")));
  await page.locator("#studio-error:not(:empty)").waitFor();
  assert.equal((await facts(page)).cols, 24, "bad ZIP leaves previous document open");
  await pick(page, "map", map);
  await healthy(page);
  const canvas = page.locator("#studio-canvas");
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
  await key(page, "g");
  assert.ok(delta(image, await shot(page), library.viewport) > 0.1, "working grid redraw after restore");
  await page.setViewportSize({ width: 943, height: 706 });
  await waitFor(page, x => x.viewport?.[0] === 0 && x.viewport[2] > 800, "panel collapse after resize");
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitFor(page, x => x.viewport?.[0] > 0, "wide restore");
}

async function rejectFiles(page) {
  await open(page, "/tuner/");
  const canvas = page.locator("#studio-canvas");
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
  // A subsequent unrelated import must succeed rather than join that abandoned batch.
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
  await pick(page, "sheet", strip(true));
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

async function viewport(page, { viewport, deviceScaleFactor, dir }) {
  await open(page, "/editor/?sample=library");
  const info = await waitFor(page, f => f.cols === 24 && f.viewport, "responsive editor");
  const backing = await page.locator("#studio-canvas").evaluate(c => c.width / c.clientWidth);
  assert.ok(Math.abs(backing - deviceScaleFactor) < 0.1);
  assert.ok(info.viewport[2] >= 300 && info.viewport[3] > 200);
  const image = await shot(page, `editor-${viewport.width}-${deviceScaleFactor}`);
  await key(page, "=");
  await waitFor(page, x => x.camera?.[2] > info.camera[2], "responsive zoom");
  assert.ok(delta(image, await shot(page), info.viewport) > 3);
  assert.equal(manifest(await save(page, dir, `responsive-${viewport.width}.zip`)).grid.cols, 24);
  await page.locator('[data-mode="tuner"]').click();
  await page.waitForURL("**/tuner/");
  await pick(page, "sheet", strip(true));
  const sheet = await waitFor(page, x => x.anchor?.[0] === 16 && x.viewport, "responsive Tuner");
  assert.ok(sheet.viewport[2] > 300 && sheet.viewport[3] > 200);
  await shot(page, `tuner-${viewport.width}-${deviceScaleFactor}`);
  sameArt(strip(true).buffer, await save(page, dir, `responsive-${viewport.width}.png`));
}

async function validateNative(dir) {
  const native = await connect(dir);
  try {
    for (const name of ["library.zip", "room.zip", "grid.zip", "rect.zip", "baked.zip", "raw.png", "edited.png"]) {
      const kind = name.endsWith(".zip") ? "map" : "sheet";
      await native.call(`${kind}_open`, { path: name, discardDirty: true });
      await native.call(`${kind}_validate`, { compatibility: "current" });
    }
  } finally { await native.close(); }
}

const input = process.env.STUDIO_BROWSER_IMPORT_DIR, output = process.env.STUDIO_BROWSER_EXPORT_DIR;
assert.equal(Boolean(input), Boolean(output), "Both interop directories are required");
const dir = mkdtempSync(join(tmpdir(), "studio-browser-"));
try {
  await withSite(async (browser, site) => {
    const run = async (name, test, options = {}) => {
      const { viewport, deviceScaleFactor } = options;
      const c = await client(browser, site, { viewport: viewport ?? { width: 1440, height: 900 }, deviceScaleFactor: deviceScaleFactor ?? 1 });
      try {
        await test(c.page, { ...c, dir, ...options });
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
    await run("blank, samples, same-VM history, canceled close and reload", samples);
    await run("local upload, malformed file, WebGL loss/restore, resize", resilience);
    await run("quotas and rejected partial batches", rejectFiles);
    for (const feature of ["JSPI", "WebGL2"]) await run(`missing ${feature}`, unsupported, { feature });
    for (const [width, height, dpr] of [[1440, 900, 2], [1024, 768, 1], [390, 844, 1]]) {
      await run(`responsive ${width}×${height} @${dpr}`, viewport, { viewport: { width, height }, deviceScaleFactor: dpr });
    }
    for (const kind of ["grid", "rect", "baked"]) await run(`palette ${kind}`, importArt, { kind });
    await run("editor, layers, undo, switches, optics and token sight", editor);
    await run("Tuner, raw pitch, facings, playback, grounding and metadata", tuner);
    await validateNative(dir);
    console.log("STUDIO_BROWSER_AND_NATIVE_EXPORTS_VERIFIED");
  });
} finally { rmSync(dir, { recursive: true, force: true }); }
