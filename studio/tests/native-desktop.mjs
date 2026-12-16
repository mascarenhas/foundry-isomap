// Exercise BOTH standalone desktop executables (`isomap-editor` and `isomap-token-editor`)
// as a user would. Keep viewport lookups explicit so chrome alone never satisfies assertions.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { diamond, v2Bundle } from "../../tests/lib/bundle.mjs";
import { decode, difference, mean, luma } from "../../tests/lib/png.mjs";
import { connect } from "./mcp.mjs";

const mapBin = path.resolve(process.env.STUDIO_BIN || "build/studio/native/isomap-editor");
const tokenBin = path.resolve(process.env.TOKEN_BIN || path.join(path.dirname(mapBin), "isomap-token-editor"));
// Desktop 1440x900 viewports:
// - Map Editor: 48 px top bar + 34 px Target bar, 268 px left panel, 280 px right sidebar (always
//   open at >= 1120 pt, whatever is selected), 26 px footer.
// - Token Editor: 48 px top bar, 36 px stage bar, 360 px right rail, 44 px play bar, 24 px status bar.
const mapFrame = { x: 268, y: 82, width: 892, height: 792 };
const tokenFrame = { x: 0, y: 84, width: 1080, height: 748 };
const mcx = mapFrame.x + mapFrame.width / 2, mcy = mapFrame.y + mapFrame.height / 2;
const large = 32 * 1024 * 1024;
const get = file => decode(fs.readFileSync(file));

function crop(im, box) {
  const { x, y, width, height } = box;
  assert(x >= 0 && y >= 0 && x + width <= im.width && y + height <= im.height,
    `invalid desktop crop ${JSON.stringify(box)} for ${im.width}x${im.height}`);
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < height; ++i) {
    const first = 4 * ((i + y) * im.width + x);
    im.pixels.copy(pixels, 4 * width * i, first, first + 4 * width);
  }
  return { pixels, width, height };
}

function screen(bin, root, name, args, box) {
  const out = path.join(root, `${name}.png`);
  const env = { ...process.env, CUI_BACKEND: "headless", CUI_SCREENSHOT: out, CUI_SCREENSHOT_FRAMES: "10" };
  delete env.DISPLAY; delete env.WAYLAND_DISPLAY; delete env.CUI_RENDERER;
  const p = spawnSync(bin, args, { cwd: root, timeout: 30000, encoding: "utf8", env });
  assert.equal(p.status, 0, `${name}: ${p.error ?? p.signal ?? p.status} ${p.stdout}\n${p.stderr}`);
  const im = get(out);
  assert.deepEqual([im.width, im.height], [1440, 900]);
  return box ? crop(im, box) : im;
}

async function headless(root) {
  // Confirm --tuner exits non-zero on isomap-editor and points users to isomap-token-editor.
  const tunerFlag = spawnSync(mapBin, ["--tuner", "hero.webp"], { cwd: root, timeout: 10000, encoding: "utf8" });
  assert.notEqual(tunerFlag.status, 0, "isomap-editor --tuner must exit non-zero");
  assert.match(tunerFlag.stderr, /isomap-token-editor/, "isomap-editor --tuner must point to isomap-token-editor");

  const mapFull = screen(mapBin, root, "editor", ["--editor", "--lang", "en", "library.isomap.webp", "--token", "hero.webp"]);
  const tokenFull = screen(tokenBin, root, "token", ["--lang", "en", "hero.webp"]);
  const map = crop(mapFull, mapFrame);
  const token = crop(tokenFull, tokenFrame);
  const c = await connect(root);
  try {
    const grab = async (name, view) => {
      const response = await c.tool(name, { view });
      assert(!response.isError, response.content[0].text);
      return decode(Buffer.from(response.content[1].data, "base64"));
    };
    const opened = await c.call("map_open", { path: "library.isomap.webp" });
    const empty = await grab("map_capture", { width: mapFrame.width, height: mapFrame.height });
    await c.call("token_import", { files: ["hero.webp"] });
    // Same placement as the app's Fit-mode `--token` launch: nearest standable cell to the map centre.
    const { cols, rows } = opened;
    const state = await c.call("token_edit", { ops: [
      { op: "spawn", id: "preview", near: [Math.floor(cols / 2), Math.floor(rows / 2)], surface: "top",
        value: { rotation: 270, sheet: "hero" } }
    ] });
    assert.deepEqual(state.visible, ["preview"]);
    const party = await grab("map_capture", { width: mapFrame.width, height: mapFrame.height });
    await c.call("sheet_open", { id: "hero" });
    const still = await grab("sheet_capture", { width: tokenFrame.width, height: tokenFrame.height });

    // Compare pixels where the Kenney figure changed the control map.
    let marks = 0, matched = 0;
    for (let i = 0; i < party.pixels.length; i += 4) {
      let signal = 0, delta = 0;
      for (let j = 0; j < 3; ++j) {
        signal += Math.abs(party.pixels[i + j] - empty.pixels[i + j]);
        delta += Math.abs(party.pixels[i + j] - map.pixels[i + j]);
      }
      if (signal > 35) { marks++; if (delta < 25) matched++; }
    }
    assert(marks > 35 && matched / marks > 0.8, `missing Kenney figure in Map Editor (${matched}/${marks} changed pixels)`);
    // Compare interior viewport strips (avoiding CUI floating pill overlays at the very top/bottom edge).
    const mapDelta = difference(map, party, 8, 56, map.width - 8, map.height - 40);
    const sheetDelta = difference(token, still,
      Math.floor(token.width / 2) - 160, Math.floor(token.height * 0.64) - 160,
      Math.floor(token.width / 2) + 160, Math.floor(token.height * 0.64) + 90);
    assert(mapDelta < 4, `software CUI Map Editor differs from identical MCP view by ${mapDelta}`);
    assert(sheetDelta < 4, `software CUI Token Editor differs from MCP by ${sheetDelta}`);
    const pose = [tokenFrame.width / 2, tokenFrame.height * 0.64 - 36];
    assert(luma(mean(still, ...pose)) > 25 && luma(mean(token, ...pose)) > 25, "real Token Editor sprite required");
    console.log(`Desktop software CUI parity: map Δ${mapDelta.toFixed(3)}, token Δ${sheetDelta.toFixed(3)}, figure ${matched}/${marks}`);
  } finally { await c.close(); }
}

const xd = (...args) => execFileSync("xdotool", args.map(String), { encoding: "utf8", timeout: 3500 }).trim();
const snap = id => decode(execFileSync("magick", ["import", "-window", id, "-depth", "8", "PNG32:-"],
  { timeout: 5000, maxBuffer: large }));

async function waitForWindow(app, pattern) {
  const end = Date.now() + 18000;
  while (Date.now() < end) {
    assert.equal(app.exitCode, null, `App exited before window matched ${pattern}`);
    const p = spawnSync("xdotool", ["search", "--onlyvisible", "--name", pattern], { encoding: "utf8" });
    if (p.status === 0 && p.stdout.trim()) return p.stdout.trim().split("\n")[0];
    await pause(85);
  }
  throw Error(`Timed out waiting for window ${pattern}`);
}

const sendKey = async name => {
  const keys = name.split("+");
  for (const k of keys) { xd("keydown", k); await pause(50); }
  for (const k of keys.reverse()) { xd("keyup", k); await pause(35); }
  await pause(110);
};

async function runUntil(app, desc, check, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    assert.equal(app.exitCode, null, `App exited before ${desc}`);
    const result = check();
    if (result) return result;
    await pause(85);
  }
  throw Error(`Timed out waiting for ${desc}`);
}

async function interactiveMap(root) {
  const app = spawn(mapBin, ["--editor", "--lang", "en", "brush.isomap.webp"], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  const done = once(app, "close");
  let id;
  try {
    id = await waitForWindow(app, "Map Editor|Editor|Isomap");
    xd("windowfocus", "--sync", id);
    const move = (x, y) => xd("mousemove", "--window", id, x, y);
    const click = async (x, y) => {
      move(x, y); await pause(80);
      xd("mousedown", 1); await pause(80); xd("mouseup", 1); await pause(135);
    };
    const pick = async (keyName, file) => {
      await sendKey(keyName);
      xd("type", "--clearmodifiers", "--delay", 35, path.join(root, file));
      await pause(160);
      await sendKey("Return");
    };
    const viewport = () => crop(snap(id), mapFrame);
    const stone = ([r, g, b]) => b > 120 && g > 90 && r < 85;
    const center = im => mean(im, mapFrame.width / 2, mapFrame.height / 2, 6);
    const initial = await runUntil(app, "initial floor", () => {
      const image = viewport();
      return stone(mean(image, mapFrame.width / 2 + 90, mapFrame.height / 2)) && !stone(center(image)) && image;
    });
    // Wheel zoom.
    move(mcx, mcy); xd("click", "--repeat", 3, "--delay", 90, 4);
    await pause(350);
    const zoomed = viewport();
    assert(difference(initial, zoomed) > 3, "wheel zoom must change map pixels");
    // Foundry-native right-drag pan (button 3).
    move(mcx, mcy); xd("mousedown", 3);
    try { for (let n = 1; n <= 8; n++) { move(mcx + n * 14, mcy + n * 6); await pause(38); } }
    finally { xd("mouseup", 3); }
    await pause(180);
    const rightPanned = viewport();
    assert(difference(zoomed, rightPanned) > 3, "right drag must pan the map");
    // Middle-drag pan (button 2) still works as secondary pan.
    move(mcx, mcy); xd("mousedown", 2);
    try { for (let n = 1; n <= 6; n++) { move(mcx - n * 12, mcy - n * 5); await pause(38); } }
    finally { xd("mouseup", 2); }
    await pause(180);
    assert(difference(rightPanned, viewport()) > 2, "middle drag must also pan the map");
    await sendKey("f");
    await runUntil(app, "Fit restores center", () => !stone(center(viewport())));
    // Paint + Undo + Redo.
    await sendKey("b"); await click(mcx, mcy); move(160, 70);
    await runUntil(app, "painted center", () => stone(center(viewport())));
    await sendKey("ctrl+z");
    await runUntil(app, "undo center", () => !stone(center(viewport())));
    await sendKey("ctrl+y");
    await runUntil(app, "redo center", () => stone(center(viewport())));
    // Selecting the painted tile never moves the canvas (F3): the map pixels away from the
    // selection highlight stay identical.
    const unselected = viewport();
    await sendKey("v"); await click(mcx, mcy); move(160, 70);
    await pause(300);
    const selected = viewport();
    const side = im => crop(im, { x: 8, y: 8, width: Math.floor(mapFrame.width / 4), height: mapFrame.height - 16 });
    assert(difference(side(unselected), side(selected)) < 1, "selecting a tile must not change the map layout");
    assert(stone(center(selected)), "the selected tile stays under the cursor");
    await sendKey("Escape");
    // Native path export (WebP only) and reopen round-trip.
    await pick("ctrl+shift+s", "painted.isomap.webp");
    await runUntil(app, "new .isomap.webp export", () => fs.existsSync(path.join(root, "painted.isomap.webp")));
    await pick("ctrl+shift+o", "brush.isomap.webp");
    await runUntil(app, "original open", () => !stone(center(viewport())));
    await pick("ctrl+shift+o", "painted.isomap.webp");
    await runUntil(app, "painted .isomap.webp re-opened", () => stone(center(viewport())));
    // Resize to 960x600 minimum desktop floor and clean Ctrl+Q exit.
    xd("windowsize", "--sync", id, 960, 600);
    await runUntil(app, "Map Editor resize 960x600", () => {
      const image = snap(id);
      return image.width === 960 && image.height === 600;
    });
    await sendKey("ctrl+q");
    const killer = setTimeout(() => app.kill("SIGKILL"), 5000);
    try { const [code, signal] = await done; assert.equal(code, 0, `Map Editor close: ${signal}`); }
    finally { clearTimeout(killer); }
    console.log("Desktop Xvfb Map Editor: zoom, right-drag + middle-drag pan, paint, undo/redo, export/reopen, 960x600 resize and Ctrl+Q passed");
  } catch (error) {
    if (id && app.exitCode === null && !app.signalCode) {
      fs.mkdirSync("build/verify", { recursive: true });
      fs.writeFileSync("build/verify/native-map-failure.png", execFileSync("magick", ["import", "-window", id, "-depth", "8", "PNG32:-"],
        { timeout: 5000, maxBuffer: large }));
    }
    throw error;
  } finally {
    if (app.exitCode === null && !app.signalCode) { app.kill("SIGKILL"); await done; }
  }
}

async function interactiveToken(root) {
  const app = spawn(tokenBin, ["--lang", "en", "hero.webp"], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  const done = once(app, "close");
  let id;
  try {
    id = await waitForWindow(app, "Token Editor|Editor|Isomap");
    xd("windowfocus", "--sync", id);
    // 1. Desktop >= 860 pt renders real Kenney sprite inside the left GPU stage.
    await runUntil(app, "Token Editor desktop sprite", () => {
      const im = snap(id);
      if (im.width < 1000 || im.height < 600) return false;
      const stageW = im.width - 360;
      const stageH = im.height - 48 - 36 - 44 - 24;
      const sx = Math.floor(stageW / 2), sy = Math.floor(84 + stageH * 0.64 - 36);
      return luma(mean(im, sx, sy, 8)) > 25;
    });
    // 2. Live resize below 860 pt -> compact/mobile portrait stacked layout (460x820).
    xd("windowsize", "--sync", id, 460, 820);
    await runUntil(app, "Token Editor compact resize 460x820", () => {
      const im = snap(id);
      if (im.width !== 460 || im.height !== 820) return false;
      // Top stage pane sits below 52 px compact top bar (~52..340 px, sprite centered at x=230).
      return luma(mean(im, 230, 210, 18)) > 20;
    });
    // 3. Live resize back above 860 pt -> desktop layout (1200x840).
    xd("windowsize", "--sync", id, 1200, 840);
    await runUntil(app, "Token Editor desktop restore 1200x840", () => {
      const im = snap(id);
      if (im.width !== 1200 || im.height !== 840) return false;
      const stageW = 1200 - 360;
      const stageH = 840 - 48 - 36 - 44 - 24;
      const sx = Math.floor(stageW / 2), sy = Math.floor(84 + stageH * 0.64 - 36);
      return luma(mean(im, sx, sy, 8)) > 25;
    });
    // 4. Clean Ctrl+Q exit.
    await sendKey("ctrl+q");
    const killer = setTimeout(() => app.kill("SIGKILL"), 5000);
    try { const [code, signal] = await done; assert.equal(code, 0, `Token Editor close: ${signal}`); }
    finally { clearTimeout(killer); }
    console.log("Desktop Xvfb Token Editor: 1440x900 desktop -> 460x820 compact/mobile -> 1200x840 desktop live resize and Ctrl+Q passed");
  } catch (error) {
    if (id && app.exitCode === null && !app.signalCode) {
      fs.mkdirSync("build/verify", { recursive: true });
      fs.writeFileSync("build/verify/native-token-failure.png", execFileSync("magick", ["import", "-window", id, "-depth", "8", "PNG32:-"],
        { timeout: 5000, maxBuffer: large }));
    }
    throw error;
  } finally {
    if (app.exitCode === null && !app.signalCode) { app.kill("SIGKILL"); await done; }
  }
}

async function interactive(root) {
  assert(process.env.DISPLAY, "Xvfb display missing");
  await interactiveMap(root);
  await interactiveToken(root);
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "studio-x11-"));
  try {
    fs.copyFileSync("module/maps/arcane-library.isomap.webp", path.join(root, "library.isomap.webp"));
    fs.copyFileSync("module/tokens/kenney-adventurer.webp", path.join(root, "hero.webp"));
    const tiles = Array.from({ length: 81 }, (_, i) => ({ tile: "cyan", x: i % 9, y: Math.floor(i / 9) })).filter(p => p.x !== 4 || p.y !== 4);
    fs.writeFileSync(path.join(root, "brush.zip"), v2Bundle({
      name: "Brush smoke", cols: 9, rows: 9,
      tiles: { cyan: diamond([24, 204, 240, 255]) },
      layers: [{ kind: "ground", name: "Floor", tiles }],
      extra: { studio: { version: 2, preview: { globalLight: true } } }
    }));
    // Studio converts the legacy ZIP once; the saved .isomap.webp then opens clean in the GUI.
    const convert = await connect(root);
    try {
      assert.equal((await convert.call("map_open", { path: "brush.zip" })).dirty, true);
      await convert.call("map_export", { out: "brush.isomap.webp" });
    } finally { await convert.close(); }
    await headless(root);
    const p = spawnSync("xvfb-run", ["-a", "-s", "-screen 0 1680x1080x24 -noreset", "env", "CUI_BACKEND=x11", "CUI_RENDERER=opengl",
      process.execPath, import.meta.filename, "--x11", root], { timeout: 90000, stdio: "inherit" });
    assert.equal(p.status, 0, `private X11 test exited ${p.error ?? p.signal ?? p.status}`);
    const c = await connect(root);
    try {
      await c.call("map_open", { path: "painted.isomap.webp" });
      const picked = await c.call("map_pick", { x: 4, y: 4, layer: 0 });
      assert.equal(picked.placements[0].value.tile, "cyan");
    } finally { await c.close(); }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[2] === "--x11") await interactive(process.argv[3]);
else await main();
