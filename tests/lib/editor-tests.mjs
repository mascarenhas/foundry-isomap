// Embedded editors (cases 71 and 72): the Token Editor opened from TokenConfig and
// PrototypeTokenConfig, the Gamemaster's fullscreen Map Editor, the world asset folder, and the
// Stage hand-off around them. Saves are checked in Foundry's documents, in the stored files and
// in what the Stage draws afterwards.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { join } from "./browser.mjs";
import { diamond, publish, rectPng, v2Bundle } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import { notifications, settle, stageState, viewScene, waitStage, waitStats } from "./harness.mjs";

const MODULE_ID = "foundry-isomap";
const API = `game.modules.get("${MODULE_ID}").api`;
const FOLDER = "worlds/isomap-test/isomap";
const SHEET = "modules/foundry-isomap/tokens/kenney-adventurer.webp";
const FLAG = `flags.${MODULE_ID}.spritesheet`;
const MAP = "#isomap-map-editor";
const TOKEN = ".isomap-token-editor";
const LAB = "editor-lab";

/** The chunks of a RIFF WebP file. */
function chunks(bytes) {
  assert.equal(bytes.toString("latin1", 0, 4), "RIFF");
  assert.equal(bytes.toString("latin1", 8, 12), "WEBP");
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, "RIFF size covers the file");
  const out = [];
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = bytes.readUInt32LE(at + 4);
    out.push({ id: bytes.toString("latin1", at, at + 4), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);
  }
  return out;
}

const pixelChunks = bytes => chunks(bytes).filter(c => ["VP8X", "ALPH", "VP8 ", "VP8L"].includes(c.id));
const stored = relative => fs.readFileSync(path.join(dataPath, "Data", decodeURIComponent(relative)));
const exists = relative => fs.existsSync(path.join(dataPath, "Data", relative));

/** The editor root of `scope` (MAP or TOKEN). */
const root = scope => `${scope} .isomap-editor-root`;

/** The editor's public display facts. */
function facts(page, scope) {
  return page.evaluate(s => JSON.parse(document.querySelector(s)?.dataset.selection || "{}"), root(scope));
}

/** Waits until `predicate(facts, rootDataset)` (a function source) holds in the editor of `scope`. */
async function waitEditor(page, scope, predicate, label, timeout = 30000) {
  try {
    await page.waitForFunction(`(() => {
      const r = document.querySelector(${JSON.stringify(root(scope))});
      if (!r || r.dataset.ready !== "true" || !r.dataset.selection) return false;
      return (${predicate})(JSON.parse(r.dataset.selection), r.dataset);
    })()`, null, { timeout });
  } catch (error) {
    const state = await page.evaluate(s => {
      const r = document.querySelector(s);
      return r ? { ...r.dataset, alert: r.querySelector(".isomap-editor-alert")?.textContent,
        contextLost: r.querySelector(".isomap-editor-panel canvas")?.getContext("webgl2")?.isContextLost() } : null;
    }, root(scope)).catch(() => "?");
    throw new Error(`${label}: ${error.message.split("\n")[0]}\n     editor: ${JSON.stringify(state)}`);
  }
}

/** The editor's alert text (a failed save, a refused file). */
function editorAlert(page, scope) {
  return page.evaluate(s => document.querySelector(`${s} .isomap-editor-alert`)?.textContent ?? "", root(scope));
}

/** The client point of map cell (x, y) in the Map Editor (its public camera facts). */
async function mapCell(page, x, y) {
  await waitEditor(page, MAP, "f => Array.isArray(f.camera) && Array.isArray(f.viewport)", "map camera facts");
  const f = await facts(page, MAP);
  const box = await page.locator(`${MAP} .isomap-editor-panel canvas`).boundingBox();
  const [left, top, w, h] = f.viewport, [cx, cy, zoom] = f.camera;
  return {
    x: box.x + left + w / 2 + ((x - y) * f.tileWidth / 2 - cx) * zoom,
    y: box.y + top + h / 2 + ((x + y) * f.tileHeight / 2 - cy) * zoom,
  };
}

/** Selects a cell rectangle on the active deck and deletes it: a map-only edit. */
async function eraseCells(page, from, to) {
  const before = (await facts(page, MAP)).revision;
  const a = await mapCell(page, ...from);
  const b = await mapCell(page, ...to);
  await page.keyboard.press("v");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 7 });
  await page.mouse.up();
  await waitEditor(page, MAP, "f => f.selectedCells > 0", "cell selection");
  await page.waitForTimeout(200);
  await page.keyboard.press("Delete");
  await waitEditor(page, MAP, `f => f.revision > ${before} && f.dirty === true`, "erase cells");
}

/**
 * Changes the token scale (a metadata-only edit) with a compact-layout preset: 1.25x, or 1.00x if
 * already 1.25x. Once the scale differs from the file's, a "Reset to file" row moves the presets down:
 * the editor publishes the new scale a frame before that, so this returns once the row is laid out.
 */
async function rescaleSheet(page) {
  const box = await page.locator(`${TOKEN} .isomap-editor-panel canvas`).boundingBox();
  const f = await facts(page, TOKEN);
  const target = Math.abs(f.scale - 1.25) < 0.02 ? 1 : 1.25;
  await page.mouse.click(box.x + (target === 1 ? 117 : 193), box.y + (f.dirty ? 499 : 472));
  await waitEditor(page, TOKEN, `f => Math.abs(f.scale - ${target}) < 0.02 && f.dirty === true`, `${target}x scale preset`);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

/** Answers the open confirmation dialog ("yes" or "no"). */
function answer(page, action) {
  return page.locator(`.dialog:not(.minimizing) button[data-action="${action}"]`).last().click();
}

/** Clicks the Edit map button of a Scene or Level configuration window, on whichever tab holds it. */
async function clickEditMap(page, appId) {
  await page.evaluate(id => {
    const app = foundry.applications.instances.get(id);
    const tab = app.element.querySelector(".isomap-edit-map")?.closest(".tab[data-tab]");
    if (tab && !tab.classList.contains("active")) app.changeTab(tab.dataset.tab, tab.dataset.group);
  }, appId);
  await page.click(`#${appId} .isomap-edit-map`);
}

/** Opens the Map Editor from the token controls' Edit map tool. */
async function openFromControls(page) {
  await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "select" }));
  await page.locator('[data-tool="editMap"]').click();
  await waitEditor(page, MAP, "() => true", "Map Editor ready");
}

/**
 * Saves the viewed Level's legacy `.zip` once as `.isomap.webp` (the editor opens a legacy bundle
 * converted and dirty), so later opens start clean.
 */
async function convertLevel(page, sceneId) {
  await openFromControls(page);
  await waitEditor(page, MAP, "f => f.cols > 0 && f.dirty === true", "legacy bundle opened converted");
  await save(page, MAP);
  await mapEditorClosed(page, sceneId);
  assert.match(await page.evaluate(() => canvas.level._source.background.src), /\.isomap\.webp$/);
}

/** Closes every editor without asking (test cleanup) and waits for the Stage hand-off. */
async function closeEditors(page) {
  await page.evaluate(async id => {
    const apps = [...foundry.applications.instances.values()];
    for (const app of apps) if (app.options.classes?.includes("isomap-token-editor")) await app.close({ force: true, animate: false });
    await game.modules.get(id).api.mapEditor?.finish();
  }, MODULE_ID);
  for (const key of ["Control", "Shift", "Alt"]) await page.keyboard.up(key);
}

/** Saves with Ctrl+S from inside the editor of `scope`. */
async function save(page, scope) {
  await page.evaluate(s => (document.querySelector(`${s} textarea`) ?? document.querySelector(s)).focus(), root(scope));
  await page.keyboard.press("Control+s");
}

/**
 * Saves from the editor of `scope` and waits until the save failed with a notification
 * containing `text`; the editor stays open with nothing pending.
 */
async function saveFails(page, scope, text) {
  await page.evaluate(() => ui.notifications.clear());
  await save(page, scope);
  await failedWith(page, scope, text);
}

/** Waits for the running save of the editor of `scope` to fail with an error notification containing `text`. */
async function failedWith(page, scope, text) {
  await page.waitForFunction(() => document.querySelector("#notifications .notification.error"), null, { timeout: 30000 });
  const errors = await page.evaluate(() => [...document.querySelectorAll("#notifications .notification.error")]
    .map(n => n.textContent.trim()));
  assert.ok(errors.some(n => n.includes(text)), `expected "${text}" in ${JSON.stringify(errors)}`);
  await waitEditor(page, scope, "(f, d) => !d.pending && d.busy !== 'true'", `${text}: settled`);
  assert.equal(await page.locator(scope).count(), 1, `${text}: the editor stays open`);
}

/** Resolves when the Map Editor overlay is gone and the Stage drew `sceneId` again. */
async function mapEditorClosed(page, sceneId) {
  await page.waitForSelector(MAP, { state: "detached", timeout: 60000 });
  await waitStage(page, sceneId);
}

const tile = (r, g, b) => diamond([r, g, b, 255]);

/**
 * A v2 lab map: `cols`×`rows` of floor, a passUnder deck per band in `bands` (band i on the 3×3
 * cells from (4i, 0)), and the doors named in `doors` (`iris` at (3,2), `gate` at (cols-2,2)),
 * each in a wall that splits the map from top to bottom.
 */
function labMap({ name = "Editor lab", cols, rows, bands = [], doors = [], features }) {
  const ground = Array.from({ length: cols * rows }, (_, i) => ({ tile: "floor", x: i % cols, y: Math.floor(i / cols) }));
  const layers = [{ kind: "ground", name: "Floor", tiles: ground }];
  for (const [i, band] of bands.entries()) {
    layers.push({ kind: "ground", name: band, passUnder: true, surface: band, elevation: 1,
      tiles: ground.filter(({ x, y }) => x >= 4 * i && x < 4 * i + 3 && y < 3).map(t => ({ ...t, tile: "deck", terrain: "#" })) });
  }
  const at = { iris: 3, gate: cols - 2 };
  return v2Bundle({
    name, cols, rows,
    tiles: {
      floor: tile(180, 180, 190), deck: tile(70, 180, 140),
      shut: { png: rectPng(14, 48, [120, 100, 50, 255]), anchor: [7, 47] },
      leaf: { png: rectPng(4, 8, [60, 48, 20, 255]), anchor: [2, 8] },
    },
    layers,
    walls: doors.flatMap(id => [
      { a: [at[id] - 0.5, -0.5], b: [at[id] - 0.5, 1] },
      { a: [at[id] - 0.5, 3], b: [at[id] - 0.5, rows - 0.5] },
    ]),
    doors: doors.map(id => ({ id, kind: "wall-e", x: at[id], y: 2, a: [at[id] - 0.5, 1], b: [at[id] - 0.5, 3],
      state: "closed", tiles: { closed: "shut", open: "leaf" } })),
    features,
  });
}

/**
 * A lab Scene (cols×rows cells of 100 px, `padding`) whose Levels show `levels` (each
 * `{name, src}`) and the `tokens` (`{key, actor, cell: [x, y], width?, height?, level?, surface?}`;
 * `level` and `surface.level` are Level indexes). Returns its ids.
 */
async function createLab(page, ids, { name, cols, rows, padding = 0, levels, tokens = [] }) {
  return page.evaluate(async arg => {
    const scene = await Scene.create({
      name: arg.name, navigation: false, padding: arg.padding, width: arg.cols * 100, height: arg.rows * 100,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      tokenVision: false, environment: { globalLight: { enabled: true } },
      levels: arg.levels.map((l, i) => ({ name: l.name, background: { src: l.src }, elevation: { bottom: i * 20, top: i * 20 + 20 } })),
    });
    const levelIds = scene.levels.contents.map(l => l.id);
    const d = scene.dimensions;
    const docs = [];
    for (const t of arg.tokens) {
      const actor = game.actors.get(arg.actors[t.actor]);
      const doc = (await actor.getTokenDocument({
        x: d.sceneX + t.cell[0] * 100, y: d.sceneY + t.cell[1] * 100, width: t.width ?? 1, height: t.height ?? 1,
        level: levelIds[t.level ?? 0], name: t.key,
      })).toObject();
      doc._id = foundry.utils.randomID();
      doc.flags = { ...doc.flags, [arg.MODULE_ID]: {} };
      if (t.surface) doc.flags[arg.MODULE_ID].surface = { levelId: levelIds[t.surface.level ?? 0], band: t.surface.band };
      docs.push(doc);
    }
    const made = await scene.createEmbeddedDocuments("Token", docs, { keepId: true });
    return {
      sceneId: scene.id, levelIds, sceneX: d.sceneX, sceneY: d.sceneY,
      tokens: Object.fromEntries(made.map(t => [t.name, t.id])),
    };
  }, {
    ...{ name, cols, rows, padding, levels, tokens, MODULE_ID },
    actors: { hero: ids.hero, goblin: ids.goblin, scout: ids.scout },
  });
}

/** The committed state of a lab Scene: its Levels' sources and its Tokens' x, y, Level and surface. */
function labState(page, sceneId) {
  return page.evaluate(([id, MODULE_ID]) => {
    const scene = game.scenes.get(id);
    return {
      levels: Object.fromEntries(scene.levels.map(l => [l.id, l._source.background?.src ?? null])),
      tokens: Object.fromEntries(scene.tokens.map(t => [t.name, {
        x: t._source.x, y: t._source.y, level: t._source.level, surface: t._source.flags?.[MODULE_ID]?.surface ?? null,
        spritesheet: t._source.flags?.[MODULE_ID]?.spritesheet ?? null,
      }])),
      flags: foundry.utils.deepClone(scene._source.flags?.[MODULE_ID] ?? {}),
    };
  }, [sceneId, MODULE_ID]);
}

/** Opens the TokenConfig of Token `id` on its Appearance tab; resolves to the app id. */
async function tokenConfig(page, id) {
  const appId = await page.evaluate(async id => {
    const app = canvas.scene.tokens.get(id).sheet;
    await app.render({ force: true });
    app.changeTab("appearance", "sheet");
    return app.id;
  }, id);
  await page.waitForSelector(`#${appId} .isomap-edit-sheet`, { state: "visible" });
  return appId;
}

/** Opens the PrototypeTokenConfig of Actor `id` on its Appearance tab; resolves to the app id. */
async function prototypeConfig(page, id) {
  const appId = await page.evaluate(async id => {
    const app = new foundry.applications.sheets.PrototypeTokenConfig({ prototype: game.actors.get(id).prototypeToken });
    await app.render({ force: true });
    app.changeTab("appearance", "sheet");
    return app.id;
  }, id);
  await page.waitForSelector(`#${appId} .isomap-edit-sheet`, { state: "visible" });
  return appId;
}

/** Sets the spritesheet field of config window `appId` (as the user would) to `value`. */
function setSheetField(page, appId, value) {
  return page.evaluate(([appId, value, FLAG]) => {
    const input = document.querySelector(`#${appId} file-picker[name="${FLAG}"]`);
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, [appId, value, FLAG]);
}

const sheetField = (page, appId) => page.evaluate(([appId, FLAG]) =>
  document.querySelector(`#${appId} file-picker[name="${FLAG}"]`)?.value ?? null, [appId, FLAG]);

async function openTokenEditor(page, appId) {
  await page.click(`#${appId} .isomap-edit-sheet`);
  await waitEditor(page, TOKEN, "f => f.mode === 'token'", "Token Editor ready");
}

/** Grants (`true`) or restores (null: the role default) Player One's permissions `keys`. */
function permit(page, ids, keys, value) {
  return page.evaluate(([id, keys, value]) => game.users.get(id).update(Object.fromEntries(keys.map(k =>
    [`permissions.${k}`, value ?? new foundry.data.operators.ForcedDeletion()]))), [ids.player, keys, value]);
}

/** Holds `/upload` requests until the returned function lets them through. */
async function holdUploads(page) {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const handler = async route => {
    await held;
    await route.continue().catch(() => {});
  };
  await page.route("**/upload", handler);
  return async () => {
    release();
    await page.unroute("**/upload", handler);
  };
}

/** Types `value` into a form field as the user would (whichever tab shows it). */
function setInput(page, selector, value) {
  return page.evaluate(([selector, value]) => {
    const input = document.querySelector(selector);
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, [selector, value]);
}

/** Fails `/upload` requests with a Foundry error until the returned function is called. */
async function failUploads(page, message = "disk full") {
  const handler = route => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ error: message }) });
  await page.route("**/upload", handler);
  return () => page.unroute("**/upload", handler);
}

export async function run({ run: runCase, browser, page, ids, reset }) {
  // Every case leaves no editor behind, whatever it asserted.
  const run = (name, body) => runCase(name, async () => {
    try {
      await body();
    } finally {
      await closeEditors(page);
    }
  });
  const sheetPath = new RegExp(`^${FOLDER}/tokens/kenney-adventurer-[0-9a-f]{8}\\.webp$`);
  const mapPath = slug => new RegExp(`^#${FOLDER}/maps/${slug}-[0-9a-f]{8}\\.isomap\\.webp$`);
  const original = await page.evaluate(id => foundry.utils.deepClone(game.actors.get(id).prototypeToken.flags), ids.hero);
  publish(dataPath, `${LAB}/big.zip`, labMap({ cols: 16, rows: 12, bands: ["deck", "bridge"], doors: ["iris", "gate"],
    features: { lift: { active: false }, bank: { active: false } } }));
  publish(dataPath, `${LAB}/small.zip`, labMap({ name: "Editor lab small", cols: 10, rows: 8, bands: ["deck"], doors: ["iris"],
    features: { lift: { active: false } } }));
  const small = fs.readFileSync(path.join(dataPath, "Data", LAB, "small.zip"));
  const labs = [];
  const lab = async spec => {
    const made = await createLab(page, ids, spec);
    labs.push(made.sceneId);
    return made;
  };

  try {
    await run("72e. normal gameplay fetches no editor code; the asset folder exists before any save", async () => {
      const player = await join(browser, "Player One");
      try {
        const fetched = [];
        player.page.on("request", r => { if (r.url().includes("/wasm/studio/")) fetched.push(r.url()); });
        await player.page.reload();
        await player.page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
        await waitStage(player.page, ids.iso);
        assert.deepEqual(fetched, [], "no editor bytes during play");
        assert.equal(await player.page.locator('[data-tool="editMap"]').count(), 0, "players get no Edit map tool");
      } finally {
        await player.context.close();
      }
      for (const dir of [FOLDER, `${FOLDER}/maps`, `${FOLDER}/tokens`]) assert.ok(exists(dir), `${dir} provisioned at ready`);
    });

    await run("71a. the Token Editor button follows the upload permission (TokenConfig and PrototypeTokenConfig)", async () => {
      await reset();
      const config = await tokenConfig(page, ids.tokens.Hero);
      await page.evaluate(id => foundry.applications.instances.get(id).close(), config);
      const proto = await prototypeConfig(page, ids.hero);
      await page.evaluate(id => foundry.applications.instances.get(id).close(), proto);
      const player = await join(browser, "Player One");
      const buttons = () => player.page.evaluate(async id => {
        const app = canvas.scene.tokens.get(id).sheet;
        await app.render({ force: true });
        app.changeTab("appearance", "sheet");
        const count = app.element.querySelectorAll(".isomap-edit-sheet").length;
        await app.close();
        return count;
      }, ids.tokens.Hero);
      try {
        await waitStage(player.page, ids.iso);
        // Players configure their Tokens once granted TOKEN_CONFIGURE (a Trusted default).
        await permit(page, ids, ["TOKEN_CONFIGURE"], true);
        await player.page.waitForFunction(() => game.user.can("TOKEN_CONFIGURE"));
        assert.equal(await buttons(), 0, "a player who may not upload gets no Edit button");
        await permit(page, ids, ["FILES_UPLOAD"], true);
        await player.page.waitForFunction(() => game.user.can("FILES_UPLOAD"));
        assert.equal(await buttons(), 1, "a player granted FILES_UPLOAD may edit");
      } finally {
        await permit(page, ids, ["TOKEN_CONFIGURE", "FILES_UPLOAD"], null);
        await player.context.close();
      }
    });

    await run("71b. the Token Editor preloads the field, saves a metadata-only ISOS splice into it, and the submit keeps other fields", async () => {
      await reset();
      const config = await tokenConfig(page, ids.tokens.Hero);
      await setSheetField(page, config, SHEET);
      // An unsaved edit elsewhere in the form must survive the save.
      await setInput(page, `#${config} input[name="name"]`, "Hero renamed");
      await openTokenEditor(page, config);
      const opened = await facts(page, TOKEN);
      assert.equal(opened.dirty, false, "a WebP spritesheet opens clean");
      await rescaleSheet(page);
      await save(page, TOKEN);
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      const value = await sheetField(page, config);
      assert.match(value, sheetPath, "the field holds the uploaded, content-addressed path");
      assert.equal(await page.inputValue(`#${config} input[name="name"]`), "Hero renamed", "other unsaved fields are kept");
      assert.ok((await notifications(page)).some(n => n.includes("Submit the configuration form")), "apply hint");
      // Only the metadata changed: the pixels are the opened file's, byte for byte.
      const source = fs.readFileSync(path.join(dataPath, "Data", SHEET));
      const before = chunks(source), after = chunks(stored(value));
      assert.deepEqual(after.map(c => c.id), before.map(c => c.id));
      for (const [i, c] of after.entries()) {
        if (c.id === "ISOS") assert.ok(!c.data.equals(before[i].data), "ISOS carries the new scale");
        else assert.ok(c.data.equals(before[i].data), `${c.id} unchanged`);
      }
      await page.evaluate(id => foundry.applications.instances.get(id).submit(), config);
      await page.waitForFunction(([id, FLAG, value]) => foundry.utils.getProperty(canvas.scene.tokens.get(id), FLAG) === value
        && canvas.scene.tokens.get(id).name === "Hero renamed", [ids.tokens.Hero, FLAG, value]);
    });

    await run("71c. a failed upload leaves the Token Editor open and dirty; the retry stores the sheet", async () => {
      await reset();
      const config = await tokenConfig(page, ids.tokens.Hero);
      await setSheetField(page, config, SHEET);
      await openTokenEditor(page, config);
      await rescaleSheet(page);
      const restore = await failUploads(page);
      try {
        await saveFails(page, TOKEN, "disk full");
        await waitEditor(page, TOKEN, "f => f.dirty === true", "save:error keeps it dirty");
        assert.equal(await sheetField(page, config), SHEET, "nothing patched");
      } finally {
        await restore();
      }
      await save(page, TOKEN);
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      assert.match(await sheetField(page, config), sheetPath);
    });

    await run("71d. parent states: a closed TokenConfig or PrototypeTokenConfig is stored directly; a changed field is never overwritten", async () => {
      await reset();
      // Closed TokenConfig: the TokenDocument flag is written without re-rendering.
      let config = await tokenConfig(page, ids.tokens.Hero);
      await setSheetField(page, config, SHEET);
      await openTokenEditor(page, config);
      await page.evaluate(id => foundry.applications.instances.get(id).close(), config);
      await rescaleSheet(page);
      await save(page, TOKEN);
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      const direct = await page.evaluate(([id, FLAG]) => foundry.utils.getProperty(canvas.scene.tokens.get(id), FLAG), [ids.tokens.Hero, FLAG]);
      assert.match(direct, sheetPath, "closed TokenConfig: stored on the TokenDocument");
      // Closed PrototypeTokenConfig: stored on the Actor's prototype token.
      const proto = await prototypeConfig(page, ids.hero);
      await setSheetField(page, proto, SHEET);
      await openTokenEditor(page, proto);
      await page.evaluate(id => foundry.applications.instances.get(id).close(), proto);
      await rescaleSheet(page);
      await save(page, TOKEN);
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      const prototype = await page.evaluate(([id, FLAG]) => foundry.utils.getProperty(game.actors.get(id).prototypeToken, FLAG), [ids.hero, FLAG]);
      assert.match(prototype, sheetPath, "closed PrototypeTokenConfig: stored on the prototype token");
      // Stale field: the user picked another sheet while the upload ran.
      config = await tokenConfig(page, ids.tokens.Hero);
      await setSheetField(page, config, SHEET);
      await openTokenEditor(page, config);
      await rescaleSheet(page);
      const chosen = `${LAB}/chosen-meanwhile.webp`;
      const release = await holdUploads(page);
      try {
        await save(page, TOKEN);
        await page.waitForSelector(`${root(TOKEN)}[data-pending]`);
        await setSheetField(page, config, chosen);
      } finally {
        await release();
      }
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      assert.equal(await sheetField(page, config), chosen, "the user's value wins");
      assert.ok((await notifications(page)).some(n => n.includes("The spritesheet field changed during the save")), "StaleInput notice");
    });

    await run("71f. a closed parent: another sheet submitted during the upload wins; a still-rendering parent or a vetoed write stores nothing", async () => {
      const kinds = [
        { label: "TokenConfig", open: () => tokenConfig(page, ids.tokens.Hero), hook: "preUpdateToken",
          stored: () => page.evaluate(([id, FLAG]) => foundry.utils.getProperty(canvas.scene.tokens.get(id)._source, FLAG) ?? null, [ids.tokens.Hero, FLAG]) },
        { label: "PrototypeTokenConfig", open: () => prototypeConfig(page, ids.hero), hook: "preUpdateActor",
          stored: () => page.evaluate(([id, FLAG]) => foundry.utils.getProperty(game.actors.get(id)._source.prototypeToken, FLAG) ?? null, [ids.hero, FLAG]) },
      ];
      const opened = async kind => {
        const config = await kind.open();
        await setSheetField(page, config, SHEET);
        await openTokenEditor(page, config);
        await rescaleSheet(page);
        return config;
      };
      const kept = async (kind, stored, label) => {
        assert.equal(await kind.stored(), stored, `${kind.label} ${label}: nothing stored over it`);
        await waitEditor(page, TOKEN, "(f, d) => f.dirty === true && !d.pending", `${kind.label} ${label}: still dirty`);
        assert.equal(await page.locator(TOKEN).count(), 1, `${kind.label} ${label}: still open`);
        await closeEditors(page);
      };
      for (const kind of kinds) {
        await reset();
        // The user submits and closes the parent with another sheet while the upload runs.
        let config = await opened(kind);
        const chosen = `${LAB}/submitted-meanwhile.webp`;
        const release = await holdUploads(page);
        try {
          await page.evaluate(() => ui.notifications.clear());
          await save(page, TOKEN);
          await page.waitForSelector(`${root(TOKEN)}[data-pending]`);
          await setSheetField(page, config, chosen);
          // "Update Token" (the editor window covers the button): submit, then close.
          await page.evaluate(id => foundry.applications.instances.get(id).form.requestSubmit(), config);
          await page.waitForSelector(`#${config}`, { state: "detached" });
          assert.equal(await kind.stored(), chosen, `${kind.label}: the submit stored its sheet`);
        } finally {
          await release();
        }
        await failedWith(page, TOKEN, "The spritesheet field changed during the save");
        await kept(kind, chosen, "submitted meanwhile");
        // The parent is still rendering when the upload finishes.
        await reset();
        const before = await kind.stored();
        config = await opened(kind);
        await page.evaluate(id => {
          const app = foundry.applications.instances.get(id);
          const gate = new Promise(resolve => { globalThis.isomapRenderRelease = resolve; });
          app._renderHTML = async function (...args) {
            await gate;
            return Object.getPrototypeOf(this)._renderHTML.apply(this, args);
          };
          void app.render();
        }, config);
        await page.waitForFunction(id => foundry.applications.instances.get(id).state
          === foundry.applications.api.ApplicationV2.RENDER_STATES.RENDERING, config);
        try {
          await saveFails(page, TOKEN, "still rendering");
        } finally {
          await page.evaluate(id => {
            globalThis.isomapRenderRelease();
            delete foundry.applications.instances.get(id)._renderHTML;
          }, config);
        }
        await kept(kind, before, "rendering");
        await page.evaluate(id => foundry.applications.instances.get(id)?.close(), config);
        // The parent closed, and a hook vetoes the direct write; the retry stores the sheet.
        await reset();
        config = await opened(kind);
        await page.evaluate(id => foundry.applications.instances.get(id).close(), config);
        await page.waitForSelector(`#${config}`, { state: "detached" });
        await page.evaluate(hook => { globalThis.isomapSheetVeto = Hooks.on(hook, () => false); }, kind.hook);
        try {
          await saveFails(page, TOKEN, "A hook prevented storing the spritesheet");
        } finally {
          await page.evaluate(hook => Hooks.off(hook, globalThis.isomapSheetVeto), kind.hook);
        }
        assert.equal(await kind.stored(), before, `${kind.label} vetoed: nothing stored`);
        await waitEditor(page, TOKEN, "(f, d) => f.dirty === true && !d.pending", `${kind.label} vetoed: still dirty`);
        await save(page, TOKEN);
        await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
        assert.match(await kind.stored(), sheetPath, `${kind.label}: the retry stored the sheet`);
      }
    });

    await run("71e. a dirty Token Editor asks before closing, refuses while saving, and releases held keys", async () => {
      await reset({ select: null });
      const config = await tokenConfig(page, ids.tokens.Hero);
      await setSheetField(page, config, SHEET);
      await openTokenEditor(page, config);
      await rescaleSheet(page);
      const appId = await page.evaluate(() => document.querySelector(".isomap-token-editor").id);
      // No: stays open and dirty.
      await page.click(`#${appId} [data-action="close"]`);
      await answer(page, "no");
      await waitEditor(page, TOKEN, "f => f.dirty === true", "still open after No");
      // Pending: the close is refused until the upload answers.
      const release = await holdUploads(page);
      try {
        await save(page, TOKEN);
        await page.waitForSelector(`${root(TOKEN)}[data-pending]`);
        await page.click(`#${appId} [data-action="close"]`);
        assert.ok((await notifications(page)).some(n => n.includes("Wait for the current save")), "BusySaving");
        assert.equal(await page.locator(TOKEN).count(), 1, "still open while saving");
      } finally {
        await release();
      }
      await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
      // A key held in the editor is released on close without a Foundry action.
      await openTokenEditor(page, config);
      await rescaleSheet(page);
      const heroBefore = await page.evaluate(id => canvas.scene.tokens.get(id)._source.x, ids.tokens.Hero);
      await page.evaluate(id => canvas.tokens.get(id).control({ releaseOthers: true }), ids.tokens.Hero);
      await page.focus(`${root(TOKEN)} textarea`).catch(() => {});
      await page.keyboard.down("KeyD");
      await page.click(`#${appId} [data-action="close"]`);
      await answer(page, "yes");
      await page.waitForSelector(TOKEN, { state: "detached" });
      assert.equal(await page.evaluate(() => game.keyboard.downKeys.size), 0, "Foundry holds no key");
      await page.keyboard.up("KeyD");
      await page.waitForTimeout(400);
      assert.equal(await page.evaluate(id => canvas.scene.tokens.get(id)._source.x, ids.tokens.Hero), heroBefore, "no stray movement");
    });

    await run("72a. Edit map from the token controls, SceneConfig and LevelConfig; a Level without a bundle opens a blank map", async () => {
      await reset();
      await openFromControls(page);
      await waitEditor(page, MAP, "f => f.cols === 24 && f.rows === 24", "viewed Level's bundle");
      await closeEditors(page);
      await waitStage(page, ids.iso);
      // SceneConfig of a non-viewed Scene: its defaultLevel (initial Level) without a bundle.
      const app = await page.evaluate(async id => {
        const sheet = game.scenes.get(id).sheet;
        await sheet.render({ force: true });
        return sheet.id;
      }, ids.plain);
      await clickEditMap(page, app);
      await waitEditor(page, MAP, "f => f.mode === 'map' && f.cols === undefined", "blank map");
      assert.equal(await page.evaluate(`${API}.stage`), null, "the Stage is suspended while editing");
      await closeEditors(page);
      await page.evaluate(id => foundry.applications.instances.get(id)?.close(), app);
      await waitStage(page, ids.iso);
      // LevelConfig of the viewed Level.
      const levelApp = await page.evaluate(async () => {
        const sheet = canvas.level.sheet;
        await sheet.render({ force: true });
        return sheet.id;
      });
      await clickEditMap(page, levelApp);
      await waitEditor(page, MAP, "f => f.cols === 24", "LevelConfig target");
      await closeEditors(page);
      await page.evaluate(id => foundry.applications.instances.get(id)?.close(), levelApp);
      await waitStage(page, ids.iso);
    });

    await run("72b. the Stage stays suspended while the Map Editor is open, even through canvas redraws", async () => {
      await reset();
      const gl = await page.evaluateHandle(() => document.querySelector("#isomap-stage canvas").getContext("webgl2"));
      await openFromControls(page);
      assert.equal(await page.evaluate(`${API}.stage`), null);
      assert.equal(await gl.evaluate(g => g.isContextLost()), true, "the Stage released its WebGL context");
      await gl.dispose();
      await page.evaluate(() => canvas.draw());
      await page.waitForFunction(() => canvas.ready && !canvas.loading);
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(`${API}.stage`), null, "a redraw while editing mounts nothing");
      assert.equal(await page.locator("#isomap-stage").count(), 0);
      await closeEditors(page);
      await waitStage(page, ids.iso);
    });

    await run("72c. keyboard isolation: editor keys never reach Foundry, held keys are released, other windows keep typing", async () => {
      await reset();
      const hero = ids.tokens.Hero;
      const at = () => page.evaluate(id => [canvas.scene.tokens.get(id)._source.x, canvas.scene.tokens.get(id)._source.y], hero);
      await page.evaluate(id => canvas.tokens.get(id).control({ releaseOthers: true }), hero);
      // Held across the open: Foundry ends its own handling before the editor takes the keyboard,
      // and the release inside the editor does nothing more.
      await page.keyboard.down("KeyD");
      await openFromControls(page);
      await page.keyboard.up("KeyD");
      await page.waitForTimeout(1000);
      const opened = await at();
      assert.equal(await page.evaluate(() => game.keyboard.downKeys.size), 0);
      for (const key of ["Delete", "Control+z", "ArrowUp", "ArrowLeft", "Escape", "KeyW", "Digit0"]) await page.keyboard.press(key);
      await page.waitForTimeout(400);
      assert.deepEqual(await at(), opened, "no Foundry action from editor keys");
      assert.equal(await page.locator(MAP).count(), 1, "Escape does not close the editor");
      assert.equal(await page.evaluate(`${API}.stage`), null);
      // Another window keeps its own typing while the editor is open.
      const app = await page.evaluate(async () => {
        const sheet = canvas.scene.sheet;
        await sheet.render({ force: true });
        return sheet.id;
      });
      await page.click(`#${app} input[name="name"]`);
      await page.keyboard.type(" typed");
      assert.match(await page.inputValue(`#${app} input[name="name"]`), / typed$/);
      assert.equal(await page.evaluate(id => document.activeElement?.closest(`#${id}`) !== null, app), true);
      await page.evaluate(id => foundry.applications.instances.get(id).close({ submit: false }), app);
      // Held across the close: released while the editor still has focus.
      await page.evaluate(() => document.querySelector("#isomap-map-editor textarea")?.focus());
      // A legacy bundle opens converted, and so dirty: its close asks first.
      const dirty = (await facts(page, MAP)).dirty;
      await page.keyboard.down("KeyA");
      await page.click(`${MAP} .isomap-editor-close`);
      if (dirty) await answer(page, "yes");
      await page.waitForSelector(MAP, { state: "detached" });
      assert.equal(await page.evaluate(() => game.keyboard.downKeys.size), 0);
      await page.keyboard.up("KeyA");
      await waitStage(page, ids.iso);
      await page.waitForTimeout(500);
      assert.deepEqual(await at(), opened, "no stray action after the close");
    });

    await run("72h. Cancel on a dirty map asks, then returns the original Stage and leaves the Level alone", async () => {
      await reset();
      const before = await page.evaluate(() => canvas.level._source.background.src);
      await openFromControls(page);
      await eraseCells(page, [2, 2], [3, 3]);
      await page.click(`${MAP} .isomap-editor-close`);
      await answer(page, "no");
      await waitEditor(page, MAP, "f => f.dirty === true", "No keeps the edit");
      await page.click(`${MAP} .isomap-editor-close`);
      await answer(page, "yes");
      await mapEditorClosed(page, ids.iso);
      assert.equal(await page.evaluate(() => canvas.level._source.background.src), before);
    });

    await run("72k. a tileset export downloads locally and changes no document; the map stays open and dirty", async () => {
      await reset();
      const before = await page.evaluate(() => canvas.level._source.background.src);
      await openFromControls(page);
      await eraseCells(page, [2, 2], [3, 3]);
      const box = await page.locator(`${MAP} .isomap-editor-panel canvas`).boundingBox();
      const download = page.waitForEvent("download", { timeout: 30000 });
      await page.mouse.click(box.x + 133, box.y + 272);
      const file = await download;
      assert.match(file.suggestedFilename(), /\.webp$/, "a WebP tileset");
      await waitEditor(page, MAP, "(f, d) => !d.pending && f.dirty === true", "still dirty after the tileset export");
      assert.ok((await notifications(page)).some(n => n.includes("Tileset downloaded")));
      assert.equal(await page.locator(MAP).count(), 1, "the editor stays open");
      assert.equal(await page.evaluate(() => canvas.level._source.background.src), before);
      await closeEditors(page);
      await waitStage(page, ids.iso);
    });

    await run("72d. a legacy v2 .zip Level saves as .isomap.webp; a map-only edit splices ISOM alone; a same-content save writes nothing", async () => {
      const made = await lab({ name: "Editor lab 72d", cols: 10, rows: 8, levels: [{ name: "Lab", src: `#${LAB}/small.zip` }] });
      await viewScene(page, made.sceneId);
      await waitStage(page, made.sceneId);
      await openFromControls(page);
      await waitEditor(page, MAP, "f => f.cols === 10 && f.rows === 8", "legacy v2 zip");
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      const first = (await labState(page, made.sceneId)).levels[made.levelIds[0]];
      assert.match(first, mapPath("editor-lab-small"));
      assert.equal(await page.evaluate(`${API}.stage.mountedBundleSrc`), first, "the Stage drew the saved map");
      assert.equal((await stageState(page)).phase.state, "ready");
      // A map-only edit: the nested sheets and cover are spliced through unchanged.
      await openFromControls(page);
      await eraseCells(page, [1, 1], [2, 2]);
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      const second = (await labState(page, made.sceneId)).levels[made.levelIds[0]];
      assert.notEqual(second, first);
      const a = chunks(stored(first.slice(1))), b = chunks(stored(second.slice(1)));
      assert.deepEqual(b.map(c => c.id), a.map(c => c.id));
      for (const [i, c] of b.entries()) {
        if (c.id === "ISOM") assert.ok(!c.data.equals(a[i].data), "ISOM changed");
        else assert.ok(c.data.equals(a[i].data), `${c.id} #${i} spliced unchanged`);
      }
      // Same content: no Level write, no redraw.
      await page.evaluate(() => {
        globalThis.isomapLevelWrites = 0;
        globalThis.isomapLevelHook = Hooks.on("updateLevel", () => globalThis.isomapLevelWrites++);
      });
      try {
        await openFromControls(page);
        await save(page, MAP);
        await mapEditorClosed(page, made.sceneId);
        assert.equal(await page.evaluate(() => globalThis.isomapLevelWrites), 0, "an unchanged map updates nothing");
        assert.equal((await labState(page, made.sceneId)).levels[made.levelIds[0]], second);
      } finally {
        await page.evaluate(() => Hooks.off("updateLevel", globalThis.isomapLevelHook));
      }
    });

    await run("72g. a shrinking save clamps located Tokens inside (multi-cell, padding, off-scene), drops removed bands, keeps doors", async () => {
      const made = await lab({
        name: "Editor lab 72g", cols: 16, rows: 12, padding: 0.25,
        levels: [{ name: "Upper", src: `#${LAB}/big.zip` }, { name: "Other", src: `#${LAB}/big.zip` }],
        tokens: [
          { key: "inside", actor: "hero", cell: [4, 4], surface: { band: "deck" } },
          { key: "east", actor: "goblin", cell: [14, 3] },
          { key: "big", actor: "scout", cell: [9, 7], width: 2, height: 2 },
          { key: "padding", actor: "goblin", cell: [-2, 5] },
          { key: "bridge", actor: "goblin", cell: [1, 1], surface: { band: "bridge" } },
          { key: "otherLevel", actor: "scout", cell: [14, 10], level: 1, surface: { level: 1, band: "bridge" } },
        ],
      });
      const [upper] = made.levelIds;
      await page.evaluate(([id, upper, other, MODULE_ID]) => game.scenes.get(id).update({
        [`flags.${MODULE_ID}.doorStates`]: { [upper]: { iris: "open", gate: "open" }, [other]: { gate: "open" } },
        [`flags.${MODULE_ID}.features`]: { [upper]: { lift: true, bank: true }, [other]: { bank: true } },
      }), [made.sceneId, upper, made.levelIds[1], MODULE_ID]);
      await viewScene(page, made.sceneId);
      await waitStage(page, made.sceneId);
      await convertLevel(page, made.sceneId);
      const before = await labState(page, made.sceneId);
      await openFromControls(page);
      await waitEditor(page, MAP, "f => f.cols === 16 && f.dirty === false", "big map, clean");
      await page.locator(`${MAP} input.isomap-editor-files`).setInputFiles({ name: "small.zip", mimeType: "application/zip", buffer: small });
      await waitEditor(page, MAP, "f => f.cols === 10 && f.rows === 8", "small map opened in place");
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      const after = await labState(page, made.sceneId);
      const cell = t => [(t.x - made.sceneX) / 100, (t.y - made.sceneY) / 100];
      assert.deepEqual(cell(after.tokens.inside), [4, 4], "inside: untouched");
      assert.deepEqual(after.tokens.inside.surface, before.tokens.inside.surface, "surviving band kept");
      assert.deepEqual(cell(after.tokens.east), [9, 3], "east: clamped to the last column");
      assert.deepEqual(cell(after.tokens.big), [8, 6], "2×2: whole footprint inside");
      assert.deepEqual(cell(after.tokens.padding), [0, 5], "padding: clamped in");
      assert.equal(after.tokens.bridge.surface, null, "removed band dropped");
      assert.deepEqual(cell(after.tokens.bridge), [1, 1]);
      assert.deepEqual(after.tokens.otherLevel, before.tokens.otherLevel, "another Level's Token is untouched");
      assert.equal(after.levels[made.levelIds[1]], before.levels[made.levelIds[1]], "another Level is untouched");
      assert.deepEqual(after.flags.doorStates, before.flags.doorStates, "door states are kept");
      assert.deepEqual(after.flags.features, before.flags.features, "feature states are kept");
      // A stale entry for a removed door is ignored; the surviving door keeps its state.
      await waitStats(page, "s => s.doors?.iris === 'open' && s.doors?.gate === undefined", 20000);
    });

    await run("72j. failures and Cancel leave the original Level and Tokens; a retry succeeds; a changed target writes nothing", async () => {
      const made = await lab({
        name: "Editor lab 72j", cols: 16, rows: 12,
        levels: [{ name: "Lab", src: `#${LAB}/big.zip` }],
        tokens: [
          { key: "east", actor: "goblin", cell: [14, 3] },
          { key: "bridge", actor: "scout", cell: [1, 1], surface: { band: "bridge" } },
        ],
      });
      await viewScene(page, made.sceneId);
      await waitStage(page, made.sceneId);
      await convertLevel(page, made.sceneId);
      const original = await labState(page, made.sceneId);
      const shrink = async () => {
        await openFromControls(page);
        await waitEditor(page, MAP, "f => f.cols === 16 && f.dirty === false", "big map, clean");
        await page.locator(`${MAP} input.isomap-editor-files`).setInputFiles({ name: "small.zip", mimeType: "application/zip", buffer: small });
        await waitEditor(page, MAP, "f => f.cols === 10", "small map");
      };
      // Each fault is armed in the page and always disarmed, then Cancel must leave the original state.
      const attempt = async (arm, text) => {
        await shrink();
        await page.evaluate(arm);
        try {
          await saveFails(page, MAP, text);
        } finally {
          await page.evaluate(() => {
            if (globalThis.isomapVeto) Hooks.off("preUpdateLevel", globalThis.isomapVeto);
            delete CONFIG.DatabaseBackend.modifyDocumentBatch;
            delete globalThis.isomapVeto;
          });
        }
        await closeEditors(page);
        await waitStage(page, made.sceneId);
      };
      // 1. Pre-flight veto: nothing is written.
      await attempt(() => { globalThis.isomapVeto = Hooks.on("preUpdateLevel", () => false); },
        "A hook prevented the map update");
      assert.deepEqual(await labState(page, made.sceneId), original, "pre-flight veto: original state after Cancel");
      // 2. A hook that allows the pre-flight and vetoes the commit (both run as client dry runs):
      // the Tokens applied and are rolled back.
      await attempt(() => {
        let calls = 0;
        globalThis.isomapVeto = Hooks.on("preUpdateLevel", () => ++calls < 2);
      }, "Its changes were rolled back");
      assert.deepEqual(await labState(page, made.sceneId), original, "rolled back: original state after Cancel");
      // 3. The commit throws (a Token deleted between the pre-flight and the commit): nothing is written.
      await page.evaluate(id => { globalThis.isomapDeletedId = id; }, made.tokens.east);
      await attempt(() => {
        const backend = CONFIG.DatabaseBackend;
        const real = Object.getPrototypeOf(backend).modifyDocumentBatch;
        backend.modifyDocumentBatch = async function (ops) {
          if (!ops.every(o => o.dryRun)) {
            delete backend.modifyDocumentBatch;
            const token = canvas.scene.tokens.get(globalThis.isomapDeletedId);
            globalThis.isomapDeleted = token.toObject();
            await token.delete();
          }
          return real.call(this, ops);
        };
      }, "does not exist");
      await page.evaluate(async sceneId => {
        await game.scenes.get(sceneId).createEmbeddedDocuments("Token", [globalThis.isomapDeleted], { keepId: true });
      }, made.sceneId);
      assert.deepEqual(await labState(page, made.sceneId), original, "commit throw: original state after Cancel");
      // 4. Upload failure: nothing is written; the retry after clearing the fault succeeds.
      await shrink();
      const restore = await failUploads(page);
      try {
        await saveFails(page, MAP, "disk full");
      } finally {
        await restore();
      }
      assert.deepEqual(await labState(page, made.sceneId), original, "upload failure writes nothing");
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      assert.match((await labState(page, made.sceneId)).levels[made.levelIds[0]], mapPath("editor-lab-small"));
      // 5. The Level's source changed while editing: TargetChanged, nothing written.
      await openFromControls(page);
      await eraseCells(page, [1, 1], [2, 2]);
      await page.evaluate(([sceneId, levelId, LAB]) => game.scenes.get(sceneId).levels.get(levelId)
        .update({ "background.src": `#${LAB}/big.zip` }, { render: false }), [made.sceneId, made.levelIds[0], LAB]);
      const changed = await labState(page, made.sceneId);
      await saveFails(page, MAP, "The target map changed");
      assert.deepEqual(await labState(page, made.sceneId), changed);
    });

    await run("72o. a local v1 open keeps the dirty map (same revision, still saveable); a preload arriving after a local open is dropped", async () => {
      const made = await lab({ name: "Editor lab 72o", cols: 16, rows: 12, levels: [{ name: "Lab", src: `#${LAB}/big.zip` }] });
      await viewScene(page, made.sceneId);
      await waitStage(page, made.sceneId);
      await convertLevel(page, made.sceneId);
      const legacy = name => fs.readFileSync(new URL(`../fixtures/legacy/${name}`, import.meta.url));
      // Settled: the editor took the batch (or refused it) and is idle again.
      const settledEditor = async label => {
        await page.waitForTimeout(1000);
        await waitEditor(page, MAP, "(f, d) => d.busy !== 'true' && !d.pending", label);
      };
      // A dirty v2 map, then local v1 opens: the map, its revision and dirty state stay.
      await openFromControls(page);
      await waitEditor(page, MAP, "f => f.cols === 16 && f.dirty === false", "converted map, clean");
      await eraseCells(page, [2, 2], [3, 3]);
      const edited = await facts(page, MAP);
      for (const [name, mimeType] of [["v1-synthetic.zip", "application/zip"], ["v1-synthetic.isomap.webp", "image/webp"]]) {
        await page.locator(`${MAP} input.isomap-editor-files`).setInputFiles({ name, mimeType, buffer: legacy(name) });
        await settledEditor(`local ${name}`);
        assert.equal(await page.locator(MAP).count(), 1, `${name}: the editor stays open`);
        const now = await facts(page, MAP);
        assert.deepEqual([now.revision, now.dirty, now.cols, now.rows], [edited.revision, true, 16, 12], `${name}: the edited map stays`);
        // The editor explains the refusal in a centered notice; its Close button sits 84 px below the middle.
        const box = await page.locator(`${MAP} .isomap-editor-panel canvas`).boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 84);
        await page.waitForTimeout(300);
      }
      assert.ok(!(await notifications(page)).some(n => n.includes("requires a v2 map")), "no preload failure");
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      const saved = (await labState(page, made.sceneId)).levels[made.levelIds[0]];
      assert.match(saved, mapPath("[a-z0-9-]+"), "the kept map still saves");
      // The Level's own bundle arrives only after the user opened a local file: the local file stays.
      let release;
      const held = new Promise(resolve => { release = resolve; });
      const late = async route => {
        await held;
        await route.continue().catch(() => {});
      };
      const bundleUrl = `**/${saved.slice(1).split("/").at(-1)}`;
      await page.route(bundleUrl, late);
      try {
        await openFromControls(page);
        await page.locator(`${MAP} input.isomap-editor-files`).setInputFiles({ name: "small.zip", mimeType: "application/zip", buffer: small });
        await waitEditor(page, MAP, "f => f.cols === 10 && f.rows === 8", "the local file opened first");
        release();
        await settledEditor("late preload");
        await page.waitForTimeout(1500);
        assert.equal(await page.locator(MAP).count(), 1, "a late preload closes nothing");
        const f = await facts(page, MAP);
        assert.deepEqual([f.cols, f.rows], [10, 8], "a late preload replaces nothing");
      } finally {
        release();
        await page.unroute(bundleUrl, late);
      }
    });

    await run("72m. SceneConfig on a 2-Level Scene targets the viewed Level; unsaved Scene and Level fields survive the save", async () => {
      const made = await lab({
        name: "Editor lab 72m", cols: 10, rows: 8,
        levels: [{ name: "One", src: `#${LAB}/small.zip` }, { name: "Two", src: `#${LAB}/small.zip` }],
      });
      await viewScene(page, made.sceneId);
      await page.evaluate(([id, level]) => game.scenes.get(id).view({ level }), [made.sceneId, made.levelIds[1]]);
      await page.waitForFunction(level => canvas.ready && canvas.level?.id === level, made.levelIds[1]);
      await waitStage(page, made.sceneId);
      const [sceneApp, levelApp] = await page.evaluate(async ([id, level]) => {
        const scene = game.scenes.get(id);
        const levelSheet = scene.levels.get(level).sheet;
        await levelSheet.render({ force: true, position: { left: 760, top: 40 } });
        await scene.sheet.render({ force: true, position: { left: 60, top: 40 } });
        return [scene.sheet.id, levelSheet.id];
      }, [made.sceneId, made.levelIds[1]]);
      await setInput(page, `#${sceneApp} input[name="name"]`, "Renamed lab");
      await setInput(page, `#${levelApp} input[name="name"]`, "Renamed level");
      await clickEditMap(page, sceneApp);
      await waitEditor(page, MAP, "f => f.cols === 10", "defaultLevel bundle");
      await eraseCells(page, [1, 1], [2, 2]);
      await save(page, MAP);
      await mapEditorClosed(page, made.sceneId);
      const state = await labState(page, made.sceneId);
      assert.equal(state.levels[made.levelIds[0]], `#${LAB}/small.zip`, "Level One untouched");
      assert.match(state.levels[made.levelIds[1]], mapPath("editor-lab-small"));
      for (const app of [sceneApp, levelApp]) {
        const value = await page.evaluate(id => document.querySelector(`#${id} file-picker[name$="background.src"]`)?.value, app);
        assert.equal(value, state.levels[made.levelIds[1]], `${app} shows the new path`);
      }
      assert.equal(await page.inputValue(`#${sceneApp} input[name="name"]`), "Renamed lab");
      assert.equal(await page.inputValue(`#${levelApp} input[name="name"]`), "Renamed level");
      await page.evaluate(ids => Promise.all(ids.map(id => foundry.applications.instances.get(id)?.close({ submit: false }))), [sceneApp, levelApp]);
    });

    await run("72i. a v1 bundle refuses to open in the Map Editor, releases the Stage and remounts it", async () => {
      publish(dataPath, `${LAB}/v1.zip`, fs.readFileSync(new URL("../fixtures/legacy/v1-synthetic.zip", import.meta.url)));
      const made = await lab({ name: "Editor lab 72i", cols: 8, rows: 6, levels: [{ name: "V1", src: `#${LAB}/v1.zip` }] });
      await viewScene(page, made.sceneId);
      await waitStage(page, made.sceneId);
      await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "select" }));
      await page.locator('[data-tool="editMap"]').click();
      await page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => n.textContent.includes("requires a v2 map")), null, { timeout: 30000 });
      await mapEditorClosed(page, made.sceneId);
    });

    await run("72n. the first custom asset folder is provisioned on change; a save awaits it; an upload-only player gets NoFolder", async () => {
      await reset();
      const folder = "isomap-editor-72n/assets";
      try {
        await page.evaluate(([id, folder]) => game.settings.set(id, "assetFolder", folder), [MODULE_ID, folder]);
        // A save issued straight after the change waits for the folders.
        const config = await tokenConfig(page, ids.tokens.Hero);
        await setSheetField(page, config, SHEET);
        await openTokenEditor(page, config);
        await rescaleSheet(page);
        await save(page, TOKEN);
        await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
        assert.match(await sheetField(page, config), new RegExp(`^${folder}/tokens/kenney-adventurer-[0-9a-f]{8}\\.webp$`));
        for (const dir of [folder, `${folder}/maps`, `${folder}/tokens`]) assert.ok(exists(dir), `${dir} created`);
        await page.evaluate(id => foundry.applications.instances.get(id)?.close({ submit: false }), config);
        // Upload-only player against a folder that is gone.
        fs.rmSync(path.join(dataPath, "Data", folder), { recursive: true, force: true });
        await permit(page, ids, ["TOKEN_CONFIGURE", "FILES_UPLOAD"], true);
        const player = await join(browser, "Player One");
        try {
          await waitStage(player.page, ids.iso);
          const p = player.page;
          const appId = await tokenConfig(p, ids.tokens.Hero);
          await setSheetField(p, appId, SHEET);
          await openTokenEditor(p, appId);
          await rescaleSheet(p);
          await saveFails(p, TOKEN, "Ask a Gamemaster");
          await waitEditor(p, TOKEN, "f => f.dirty === true", "player save:error keeps it dirty");
          await closeEditors(p);
        } finally {
          await player.context.close();
        }
        // Folders picked in Foundry's own folder picker, which stores them URL-encoded.
        for (const name of ["My Maps", "Mapas Á"]) {
          const picked = `isomap-editor-72n/${name}`;
          fs.mkdirSync(path.join(dataPath, "Data", picked), { recursive: true });
          const pickerId = await page.evaluate(current => {
            const FP = foundry.applications.apps.FilePicker.implementation;
            globalThis.isomapPicked = new Promise(resolve => {
              const picker = new FP({ type: "folder", current, callback: resolve });
              void picker.render({ force: true });
              globalThis.isomapPicker = picker.id;
            });
            return globalThis.isomapPicker;
          }, picked);
          await page.waitForFunction(id => foundry.applications.instances.get(id)?.state === 2, pickerId);
          await page.click(`#${pickerId} footer button[type="submit"]`);
          const value = await page.evaluate(() => globalThis.isomapPicked);
          const encoded = picked.split("/").map(encodeURIComponent).join("/");
          assert.equal(value, encoded, `${name}: the picker gives Foundry's encoded target`);
          await page.evaluate(([id, value]) => game.settings.set(id, "assetFolder", value), [MODULE_ID, value]);
          const appId = await tokenConfig(page, ids.tokens.Hero);
          await setSheetField(page, appId, SHEET);
          await openTokenEditor(page, appId);
          await rescaleSheet(page);
          await save(page, TOKEN);
          await page.waitForSelector(TOKEN, { state: "detached", timeout: 30000 });
          const stored = await sheetField(page, appId);
          const escaped = encoded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          assert.match(stored, new RegExp(`^${escaped}/tokens/kenney-adventurer-[0-9a-f]{8}\\.webp$`), `${name}: Foundry's path`);
          assert.ok(exists(decodeURIComponent(stored)), `${name}: the file is in the picked folder`);
          for (const dir of [`${picked}/maps`, `${picked}/tokens`]) assert.ok(exists(dir), `${dir} created`);
          assert.ok(!exists(encoded) || encoded === picked, `${name}: no folder named after the encoded text`);
          await page.evaluate(id => foundry.applications.instances.get(id)?.close({ submit: false }), appId);
        }
      } finally {
        await permit(page, ids, ["TOKEN_CONFIGURE", "FILES_UPLOAD"], null);
        await page.evaluate(id => game.settings.set(id, "assetFolder", ""), MODULE_ID);
        fs.rmSync(path.join(dataPath, "Data", "isomap-editor-72n"), { recursive: true, force: true });
      }
    });

    await run("72f. twenty Map Editor and twenty Token Editor rounds leave no editor DOM, WebGL contexts or heap behind", async () => {
      await reset();
      const cdp = await page.context().newCDPSession(page);
      const warnings = [];
      const listen = m => { if (/too many active webgl contexts/i.test(m.text())) warnings.push(m.text()); };
      page.on("console", listen);
      const heap = async () => {
        await cdp.send("HeapProfiler.collectGarbage");
        await cdp.send("HeapProfiler.collectGarbage");
        return (await cdp.send("Runtime.getHeapUsage")).usedSize;
      };
      try {
        // One warm round first: the compiled editors are shared per page by design.
        await openFromControls(page);
        await closeEditors(page);
        await waitStage(page, ids.iso);
        const config = await tokenConfig(page, ids.tokens.Hero);
        await openTokenEditor(page, config);
        await closeEditors(page);
        const baseline = await heap();
        for (let i = 0; i < 20; i++) {
          await openFromControls(page);
          await closeEditors(page);
          await waitStage(page, ids.iso);
          assert.equal(await page.locator(`${MAP}, .isomap-editor-panel`).count(), 0, `map round ${i}`);
        }
        for (let i = 0; i < 20; i++) {
          await openTokenEditor(page, config);
          await closeEditors(page);
          assert.equal(await page.locator(`${TOKEN}, .isomap-editor-panel`).count(), 0, `token round ${i}`);
        }
        const grown = (await heap()) - baseline;
        console.log(`     heap growth after 40 editor rounds: ${(grown / 1048576).toFixed(1)} MiB`);
        assert.ok(grown < 64 * 1048576, `heap grew ${grown} bytes`);
        assert.deepEqual(warnings, []);
        await page.evaluate(id => foundry.applications.instances.get(id)?.close(), config);
      } finally {
        page.off("console", listen);
        await cdp.detach();
      }
    });

    await run("72p. a map commit in flight when a leave prompt takes Foundry offline: Stay rescues the work as maybe applied and writes nothing more", async () => {
      const gmId = await page.evaluate(async () => (await User.create({ name: "Editor GM 2", role: CONST.USER_ROLES.GAMEMASTER })).id);
      const second = await join(browser, "Editor GM 2");
      const p = second.page;
      try {
        await waitStage(p, ids.iso);
        const source = await page.evaluate(id => game.scenes.get(id).levels.contents[0]._source.background.src, ids.iso);
        await openFromControls(p);
        await eraseCells(p, [2, 2], [3, 3]);
        const edited = await facts(p, MAP);
        // The real batch is sent but never answered: it stays in flight.
        await p.evaluate(() => {
          const backend = CONFIG.DatabaseBackend;
          const real = Object.getPrototypeOf(backend).modifyDocumentBatch;
          globalThis.isomapWrites = 0;
          backend.modifyDocumentBatch = function (ops) {
            if (ops.every(op => op.dryRun)) return real.call(this, ops);
            globalThis.isomapWrites++;
            return new Promise(() => {});
          };
        });
        const rescue = p.waitForEvent("download", { timeout: 30000 });
        await p.evaluate(() => ui.notifications.clear());
        await save(p, MAP);
        await p.waitForFunction(() => globalThis.isomapWrites === 1, null, { timeout: 30000 });
        // Reload, then Stay on the prompt (the dirty editor asks).
        await p.keyboard.down("Shift");
        await p.keyboard.up("Shift");
        const dialog = p.waitForEvent("dialog", { timeout: 10000 }).then(d => d.dismiss());
        await Promise.all([dialog, p.evaluate(() => location.reload())]);
        await failedWith(p, MAP, "may or may not have been stored");
        assert.match((await rescue).suggestedFilename(), /^[a-z0-9-]+-[0-9a-f]{8}\.isomap\.webp$/, "the in-flight save was rescued");
        await waitEditor(p, MAP, `(f, d) => f.dirty === true && !d.pending && f.revision === ${edited.revision}`, "the work stays");
        await p.waitForTimeout(2000);
        assert.equal(await p.evaluate(() => globalThis.isomapWrites), 1, "no rollback or other write after the prompt");
        assert.equal(await page.evaluate(id => game.scenes.get(id).levels.contents[0]._source.background.src, ids.iso), source);
      } finally {
        await second.context.close();
        await page.evaluate(id => game.users.get(id)?.delete(), gmId);
      }
    });

    await run("72l. navigation: a clean editor goes at once, a dirty one prompts and survives Stay (still editing; saving offline downloads), Leave remounts warm", async () => {
      const gm2 = await page.evaluate(async () => (await User.create({ name: "Editor GM", role: CONST.USER_ROLES.GAMEMASTER })).id);
      const second = await join(browser, "Editor GM");
      const p = second.page;
      const dialogs = [];
      try {
        await waitStage(p, ids.iso);
        await waitStats(p, "s => s.cachePersistent && s.cachePending === 0", 30000);
        const prompted = async leave => {
          await p.keyboard.down("Shift");
          await p.keyboard.up("Shift");
          const dialog = p.waitForEvent("dialog", { timeout: 10000 }).then(d => {
            dialogs.push(d.type());
            return leave ? d.accept() : d.dismiss();
          });
          const commit = leave ? p.waitForEvent("framenavigated", f => f === p.mainFrame()) : null;
          const trigger = p.evaluate(() => location.reload()).catch(error => {
            if (!leave || !/Execution context was destroyed/.test(error.message)) throw error;
          });
          await Promise.all([dialog, trigger, commit]);
        };
        const reloaded = async () => {
          await p.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
          await waitStage(p, ids.iso);
          await waitStats(p, "s => s.mapCacheHits >= 1", 30000);
        };
        // A leave prompt closes Foundry's socket transport even on Stay (engine.io closeOnBeforeunload):
        // the retained editor keeps editing, and Save downloads the work instead of waiting forever.
        const offlineSave = async (scope, suffix) => {
          const download = p.waitForEvent("download", { timeout: 30000 });
          await saveFails(p, scope, "Foundry lost its server connection");
          assert.match((await download).suggestedFilename(), suffix, "the work was downloaded");
          await waitEditor(p, scope, "(f, d) => f.dirty === true && !d.pending", "still dirty after the offline save");
        };
        // Offline after a prompt, Foundry never finishes the first render of a window whose templates
        // it has not loaded yet (with or without editors), so the TokenConfig opens before any prompt.
        // Dirty Token Editor: the prompt appears; Stay keeps the work.
        const config = await tokenConfig(p, ids.tokens.Hero);
        await setSheetField(p, config, SHEET);
        await openTokenEditor(p, config);
        await rescaleSheet(p);
        await prompted(false);
        await waitEditor(p, TOKEN, "f => f.dirty === true", "Token Editor kept after Stay");
        // The retained editor takes the first click after Stay as an edit, and saves offline to a download.
        const kept = (await facts(p, TOKEN)).scale;
        await rescaleSheet(p);
        assert.notEqual((await facts(p, TOKEN)).scale, kept, "edited after Stay");
        await offlineSave(TOKEN, /^kenney-adventurer-[0-9a-f]{8}\.webp$/);
        await closeEditors(p);
        await waitStage(p, ids.iso);
        // A clean Token Editor goes without a prompt.
        const count = dialogs.length;
        await openTokenEditor(p, config);
        await p.reload();
        await reloaded();
        assert.equal(dialogs.length, count, "a clean Token Editor never prompts");
        // Dirty Map Editor with a save waiting on its upload: the prompt appears; Stay keeps the work,
        // settles the save at once with a rescue download (Foundry went offline), and nothing is
        // written once the upload answers.
        await openFromControls(p);
        await eraseCells(p, [2, 2], [3, 3]);
        const edited = await facts(p, MAP);
        await p.evaluate(() => {
          const backend = CONFIG.DatabaseBackend;
          const real = Object.getPrototypeOf(backend).modifyDocumentBatch;
          globalThis.isomapWrites = 0;
          backend.modifyDocumentBatch = function (ops) {
            if (!ops.every(op => op.dryRun)) globalThis.isomapWrites++;
            return real.call(this, ops);
          };
        });
        const release = await holdUploads(p);
        try {
          const rescue = p.waitForEvent("download", { timeout: 30000 });
          await p.evaluate(() => ui.notifications.clear());
          await save(p, MAP);
          await p.waitForSelector(`${root(MAP)}[data-pending]`);
          await prompted(false);
          await failedWith(p, MAP, "before the save was applied");
          assert.match((await rescue).suggestedFilename(), /^[a-z0-9-]+-[0-9a-f]{8}\.isomap\.webp$/, "the pending save was rescued");
        } finally {
          await release();
        }
        await p.waitForTimeout(3000);
        assert.equal(await p.evaluate(() => globalThis.isomapWrites), 0, "no document write after the prompt");
        await waitEditor(p, MAP, `(f, d) => f.dirty === true && !d.pending && f.revision === ${edited.revision}`, "Stay keeps edits");
        // The retained editor still edits, and saves offline to a download.
        await eraseCells(p, [5, 5], [6, 6]);
        await offlineSave(MAP, /\.isomap\.webp$/);
        // Leave: the page reloads and the Stage mounts on a warm cache (its lock was released).
        await prompted(true);
        await reloaded();
        // Clean Map Editor: no prompt of its own; after an independent prompt's Stay the Stage returns on input.
        await openFromControls(p);
        await p.evaluate(() => window.addEventListener("beforeunload", e => { e.preventDefault(); e.returnValue = true; }, { once: true }));
        await prompted(false);
        await p.waitForSelector(MAP, { state: "detached" });
        assert.equal(await p.evaluate(`${API}.stage`), null, "no Stage until intentional input");
        await p.mouse.click(700, 450);
        await waitStage(p, ids.iso);
        assert.deepEqual(dialogs, ["beforeunload", "beforeunload", "beforeunload", "beforeunload"]);
      } finally {
        await second.context.close();
        await page.evaluate(id => game.users.get(id)?.delete(), gm2);
      }
    });
  } finally {
    await closeEditors(page).catch(() => {});
    await page.evaluate(async ([ids, flags, labs]) => {
      await game.actors.get(ids.hero).update({ "prototypeToken.flags": flags });
      if (labs.length) await Scene.deleteDocuments(labs.filter(id => game.scenes.has(id)));
    }, [ids, original, labs]);
    fs.rmSync(path.join(dataPath, "Data", LAB), { recursive: true, force: true });
    await reset();
    await settle(page);
  }
}
