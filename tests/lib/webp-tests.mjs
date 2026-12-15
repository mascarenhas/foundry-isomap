// Stage 4 runtime cases 70a–70h: the WebP samples against their legacy twins, legacy .zip/.png
// compatibility, OPFS cold/warm hits and invalidation on WebP bytes, corrupt containers, the
// off-scene --policy reader on an .isomap.webp Level, and the background field's picker.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  brokenPng, diamondSized, envelope, isomapWebp, openEnvelope, pngText, publish, replaceChunk, unzip, v2Bundle,
  webpChunks, webpFile, webpMeta, withPngText,
} from "./bundle.mjs";
import { dataPath, repo } from "./foundry-data.mjs";
import { cellPoint, notifications, sceneFlags, settle, stageState, viewScene, waitStage, waitStats } from "./harness.mjs";
import { decode, difference } from "./png.mjs";
import { BUNDLE, MODULE_ID, SPRITESHEET } from "./world.mjs";

const DIR = "isomap-tests/webp";
const legacy = name => fs.readFileSync(path.join(repo, "tests", "fixtures", "legacy", name));
const shipped = relative => fs.readFileSync(path.join(repo, "module", relative));
const WEBP_MAP = shipped("maps/arcane-library.isomap.webp");
const WEBP_SHEET = shipped("tokens/kenney-adventurer.webp");
const ROTATIONS = [0, 45, 90, 135, 180, 225, 270, 315];

/** A fresh Scene of `cols` x `rows` 100 px cells on background `#src`, with optional Hero tokens. */
function createScene(page, { name, src, cols, rows, darkness = 0, globalLight = true, tokenVision = true, tokens = [], hero }) {
  return page.evaluate(async arg => {
    const scene = await Scene.create({
      name: arg.name, active: false, navigation: false, padding: 0, tokenVision: arg.tokenVision,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
      width: arg.cols * 100, height: arg.rows * 100,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: arg.darkness, globalLight: { enabled: arg.globalLight } },
      fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
      levels: [{ name: "Main", background: { src: arg.src } }],
    });
    const level = scene.levels.contents[0].id;
    const docs = [];
    for (const spec of arg.tokens) {
      const doc = (await game.actors.get(arg.hero).getTokenDocument({
        x: spec.x * 100, y: spec.y * 100, level, rotation: spec.rotation ?? 0,
      })).toObject();
      doc.name = spec.name;
      doc.lockRotation = false;
      doc.displayName = CONST.TOKEN_DISPLAY_MODES.NONE;
      doc.flags = { ...(doc.flags ?? {}), [arg.MODULE_ID]: { spritesheet: spec.sheet } };
      docs.push(doc);
    }
    const made = docs.length ? await scene.createEmbeddedDocuments("Token", docs) : [];
    return { sceneId: scene.id, levelId: level, tokens: Object.fromEntries(made.map(t => [t.name, t.id])) };
  }, { name, src, cols, rows, darkness, globalLight, tokenVision, tokens, hero, MODULE_ID });
}

/** Views `sceneId`, waits for a ready Stage and shows the whole map. */
async function mount(page, sceneId) {
  await viewScene(page, sceneId);
  await waitStage(page, sceneId);
  await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
  await page.mouse.move(720, 860);
  await settle(page);
}

/** Views the plain Scene and waits until no Stage is left. */
async function leave(page, ids) {
  await viewScene(page, ids.plain);
  await page.waitForFunction(id => !game.modules.get(id).api.stage && !document.querySelector("#isomap-stage"), MODULE_ID);
}

/** Back on the sample Scene, the Scenes this case made are deleted. */
async function cleanup(page, ids, sceneIds) {
  await viewScene(page, ids.iso).catch(() => {});
  await page.evaluate(list => Promise.all(list.map(id => game.scenes.get(id)?.delete())), sceneIds.filter(Boolean))
    .catch(() => {});
  await waitStage(page, ids.iso).catch(() => {});
}

/** The client rectangle covering map cells (0, 0) to (cols, rows), clamped to the viewport. */
async function mapRect(page, cols, rows) {
  const corners = await Promise.all([[0, 0], [cols, 0], [0, rows], [cols, rows]].map(([x, y]) => cellPoint(page, x, y)));
  const xs = corners.map(p => p.x), ys = corners.map(p => p.y);
  return { x0: Math.max(0, Math.min(...xs)), y0: Math.max(0, Math.min(...ys)),
    x1: Math.min(1440, Math.max(...xs)), y1: Math.min(900, Math.max(...ys)) };
}

/** Zooms `notches` wheel steps in on map cell (x, y), then parks the pointer off the map. */
async function zoomTo(page, x, y, notches = 4) {
  const cursor = await cellPoint(page, x, y);
  await page.mouse.move(cursor.x, cursor.y);
  for (let i = 0; i < notches; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
  }
  await page.mouse.move(720, 880);
  await page.waitForTimeout(250);
  await settle(page);
}

/** A screenshot of the `radius` px square around Token cell (x, y), `lift` map px above the floor. */
async function tokenClip(page, x, y, lift = 40, radius = 64) {
  const p = await cellPoint(page, x, y, lift);
  return decode(await page.screenshot({ clip: { x: p.x - radius, y: p.y - radius, width: radius * 2, height: radius * 2 } }));
}

/**
 * Points Token `id` at sheet `rel` and waits until the Stage installed it: a warm hit, or a cold
 * miss whose record was written after install.
 */
async function swapSheet(page, id, rel, extra = {}) {
  const before = (await stageState(page)).stats;
  await page.evaluate(([id, flag, rel, extra]) => canvas.scene.tokens.get(id).update({ [flag]: rel, ...extra },
    { animate: false }), [id, `flags.${MODULE_ID}.spritesheet`, rel, extra]);
  await waitStats(page, `s => s.sheetCacheHits > ${before.sheetCacheHits}
    || (s.sheetCacheMisses > ${before.sheetCacheMisses} && s.cacheWrites > ${before.cacheWrites})`, 20000);
  await settle(page);
}

async function setFlicker(page, on) {
  await page.evaluate(([id, on]) => game.settings.get(id, "flicker") === on || game.settings.set(id, "flicker", on), [MODULE_ID, on]);
}

/** A copy of the sample map whose manifest is renamed (an ISOM-only splice: new bytes, same pixels). */
function renamedMap(name) {
  const manifest = JSON.parse(webpMeta(WEBP_MAP, "ISOM"));
  return replaceChunk(WEBP_MAP, "ISOM", envelope(JSON.stringify({ ...manifest, name }), "", { zlib: true }));
}

/** A copy of the sample sheet with `edit` applied to its ISOS metadata (pixel chunks untouched). */
function resheet(edit) {
  const meta = JSON.parse(webpMeta(WEBP_SHEET, "ISOS"));
  return replaceChunk(WEBP_SHEET, "ISOS", envelope(JSON.stringify(edit(meta)), "", { zlib: true }));
}

/** The failure card of the viewed Scene, once its Stage gave up. */
async function failureCard(page) {
  try {
    await page.waitForFunction(() => game.modules.get("foundry-isomap").api.stage?.state.phase.state === "failed",
      null, { timeout: 30000 });
  } catch (error) {
    const seen = await page.evaluate(() => ({ scene: canvas.scene?.name,
      state: game.modules.get("foundry-isomap").api.stage?.state ?? null }));
    throw new Error(`no failure card: ${JSON.stringify(seen).slice(0, 600)}`, { cause: error });
  }
  return page.evaluate(() => {
    const box = document.querySelector("#isomap-stage .isomap-message");
    return { text: box?.textContent ?? "", error: !!box?.classList.contains("error") };
  });
}

export async function run({ run, page, ids, reset }) {
  const nonce = Date.now().toString(36);

  await run("70a. the .isomap.webp Arcane Library matches its legacy .zip: 24x24, 63 tiles, walls, lights and doors", async () => {
    await reset();
    // The manifests are the same document but for the sheet's new name.
    const zipFiles = unzip(legacy("arcane-library.zip"));
    const zipManifest = JSON.parse(zipFiles["map.json"]);
    const webpManifest = JSON.parse(webpMeta(WEBP_MAP, "ISOM"));
    for (const tile of Object.values(zipManifest.tiles)) tile.image = tile.image.replace(/\.png$/, ".webp");
    assert.ok(isDeepStrictEqual(zipManifest, webpManifest), "ISOM equals map.json up to the sheet rename");
    assert.deepEqual([webpManifest.walls.length, webpManifest.lights.length, webpManifest.doors.length], [101, 8, 4]);
    // LICENSE.txt rides along byte for byte; the sheet is the PNG's pixels re-encoded once.
    const entries = Object.fromEntries(webpChunks(WEBP_MAP).filter(c => c.fourcc === "ISOF")
      .map(c => openEnvelope(c.payload)).map(e => [e.name, e.body]));
    assert.deepEqual(Object.keys(entries).sort(), ["LICENSE.txt", "sheets/kenney.webp"]);
    assert.ok(entries["LICENSE.txt"].equals(zipFiles["LICENSE.txt"]), "LICENSE.txt is preserved byte for byte");

    const legacyRel = `${DIR}/legacy/arcane-library.zip`;
    publish(dataPath, legacyRel, legacy("arcane-library.zip"));
    const made = [];
    try {
      await setFlicker(page, false);
      const frames = {};
      for (const [key, src] of [["webp", `#${BUNDLE}`], ["zip", `#${legacyRel}`]]) {
        const scene = await createScene(page, { name: `Arcane ${key}`, src, cols: 24, rows: 24, darkness: 0.85,
          globalLight: false, hero: ids.hero });
        made.push(scene.sceneId);
        await mount(page, scene.sceneId);
        const { map, stats } = await stageState(page);
        const rect = await mapRect(page, 24, 24);
        frames[key] = { map, stats, rect, image: decode(await page.screenshot()) };
      }
      const { webp, zip } = frames;
      assert.equal(webp.map.name, "The Arcane Library");
      assert.deepEqual([webp.map.version, webp.map.cols, webp.map.rows, webp.map.tiles], [2, 24, 24, 63]);
      for (const field of ["name", "version", "cols", "rows", "tiles", "uniqueImages", "uniqueRects", "mipLevels"]) {
        assert.equal(webp.map[field], zip.map[field], `map.${field} equal`);
      }
      assert.deepEqual(webp.stats.doors, { hall: "open", library: "closed", passage: "closed", vault: "locked" });
      assert.deepEqual(webp.stats.doors, zip.stats.doors, "doors equal");
      assert.equal(webp.stats.activeLights, zip.stats.activeLights, "active lights equal");
      assert.equal(webp.stats.activeLights, 8);
      // The same lit, walled frame: only q90 noise separates the two sheets.
      const { x0, y0, x1, y1 } = webp.rect;
      const diff = difference(webp.image, zip.image, x0, y0, x1, y1);
      const lit = (() => {
        let n = 0;
        for (let i = 0; i < webp.image.pixels.length; i += 4) if (webp.image.pixels[i] + webp.image.pixels[i + 1] > 160) n++;
        return n;
      })();
      assert.ok(lit > 20000, `the WebP map is drawn and lit (${lit} bright pixels)`);
      assert.ok(diff < 3, `WebP and ZIP frames differ by ${diff.toFixed(2)} per channel`);
      console.log(`     70a: WebP vs ZIP mean channel difference ${diff.toFixed(2)} over ${x1 - x0}x${y1 - y0} px`);
    } finally {
      await setFlicker(page, true);
      await cleanup(page, ids, made);
    }
  });

  await run("70b. legacy v2 .zip, v1 .zip and v1 .isomap.webp render; the v1 door toggles; a legacy .png sheet animates", async () => {
    await reset();
    const v1Zip = `${DIR}/legacy/v1-synthetic.zip`;
    const v1Webp = `${DIR}/legacy/v1-synthetic.isomap.webp`;
    const v2Zip = `${DIR}/legacy/arcane-library.zip`;
    const still = `${DIR}/legacy/kenney-adventurer.png`;
    const animated = `${DIR}/legacy/kenney-adventurer-idle-run.png`;
    const pngSheet = legacy("kenney-adventurer.png");
    const meta = JSON.parse(pngText(pngSheet, "isomap"));
    publish(dataPath, v1Zip, legacy("v1-synthetic.zip"));
    publish(dataPath, v1Webp, legacy("v1-synthetic.isomap.webp"));
    publish(dataPath, v2Zip, legacy("arcane-library.zip"));
    publish(dataPath, still, pngSheet);
    // The same legacy pixels, with idle pointed at the run cycle (a tEXt-only edit).
    publish(dataPath, animated, withPngText(pngSheet, "isomap",
      JSON.stringify({ ...meta, animations: { ...meta.animations, idle: { ...meta.animations.run } } })));
    const made = [];
    try {
      await setFlicker(page, false);
      // v1: the ZIP and its .isomap.webp conversion draw the same frame.
      const frames = {};
      for (const [key, rel] of [["zip", v1Zip], ["webp", v1Webp]]) {
        const scene = await createScene(page, { name: `V1 ${key}`, src: `#${rel}`, cols: 8, rows: 6, hero: ids.hero });
        made.push(scene.sceneId);
        await mount(page, scene.sceneId);
        const { map, stats } = await stageState(page);
        frames[key] = { scene, map, stats, rect: await mapRect(page, 8, 6), image: decode(await page.screenshot()) };
      }
      for (const key of ["zip", "webp"]) {
        const { map, stats } = frames[key];
        assert.deepEqual([map.version, map.cols, map.rows, map.tiles, map.mipLevels], [1, 8, 6, 2, 3], `v1 ${key} map`);
        assert.deepEqual(stats.doors, { gate: "closed" }, `v1 ${key} doors`);
      }
      const { x0, y0, x1, y1 } = frames.webp.rect;
      const v1Diff = difference(frames.webp.image, frames.zip.image, x0, y0, x1, y1);
      assert.ok(v1Diff < 3, `v1 WebP and ZIP frames differ by ${v1Diff.toFixed(2)} per channel`);
      // The v1 .isomap.webp keeps v1 door flags: flat `doors`, never v2 `doorStates`.
      const { sceneId, levelId } = frames.webp.scene;
      const reply = await page.evaluate(args => game.users.activeGM.query("foundry-isomap.mapAction",
        { op: "door", scene: args.sceneId, levelId: args.levelId, id: "gate", state: "open", expected: "closed" }),
        { sceneId, levelId });
      assert.equal(reply.ok, true, `v1 door query (${JSON.stringify(reply)})`);
      await waitStats(page, "s => s.doors?.gate === 'open'");
      const flags = await sceneFlags(page, sceneId);
      assert.equal(flags.doors.gate, "open", "v1 door writes flat flags.foundry-isomap.doors");
      assert.deepEqual(flags.doorStates, {}, "v1 door writes no v2 doorStates");

      // v2 legacy ZIP with a legacy PNG sheet: drawn, then animated once idle plays the run cycle.
      const v2 = await createScene(page, { name: "Legacy v2", src: `#${v2Zip}`, cols: 24, rows: 24, hero: ids.hero,
        tokens: [{ name: "Walker", x: 5, y: 5, sheet: still }] });
      made.push(v2.sceneId);
      await mount(page, v2.sceneId);
      await waitStats(page, "s => s.initialSheetPending === 0");
      const legacyState = await stageState(page);
      assert.deepEqual([legacyState.map.version, legacyState.map.cols, legacyState.map.tiles], [2, 24, 63]);
      assert.ok(legacyState.stats.shown.includes(v2.tokens.Walker), "the PNG-sheet token is shown");
      assert.equal(legacyState.stats.firstFramePendingPawns, 0, "the PNG sheet is ready on the first frame");
      await zoomTo(page, 5, 5);
      const quiet = [await tokenClip(page, 5, 5)];
      await page.waitForTimeout(300);
      quiet.push(await tokenClip(page, 5, 5));
      assert.ok(difference(quiet[0], quiet[1]) < 0.5, "a one-frame idle stays still");

      await swapSheet(page, v2.tokens.Walker, animated);
      await page.waitForTimeout(200);
      const clips = [];
      for (let i = 0; i < 8; i++) {
        clips.push(await tokenClip(page, 5, 5));
        await page.waitForTimeout(55);
      }
      let changes = 0;
      for (let i = 1; i < clips.length; i++) if (difference(clips[i - 1], clips[i]) > 2) changes++;
      assert.ok(changes >= 3, `the legacy PNG run cycle animates (${changes} of 7 sampled steps changed)`);
    } finally {
      await setFlicker(page, true);
      await cleanup(page, ids, made);
    }
  });

  await run("70c. a .webp token sheet shows the legacy .png's frames and facings, with the same metadata", async () => {
    await reset();
    const pngSheet = legacy("kenney-adventurer.png");
    const pngMeta = JSON.parse(pngText(pngSheet, "isomap"));
    assert.deepEqual(JSON.parse(webpMeta(WEBP_SHEET, "ISOS")), pngMeta, "ISOS equals the PNG's isomap tEXt");
    assert.deepEqual(webpChunks(WEBP_SHEET).map(c => c.fourcc), ["VP8X", "ALPH", "VP8 ", "ISOS"]);
    // Idle retargeted to run frame 6: the same edit on both formats.
    const frame6 = m => ({ ...m, animations: { ...m.animations, idle: { start: 6, count: 1 } } });
    const sheets = {
      png: [`${DIR}/sheets/kenney.png`, pngSheet],
      webp: [`${DIR}/sheets/kenney.webp`, WEBP_SHEET],
      png6: [`${DIR}/sheets/kenney-6.png`, withPngText(pngSheet, "isomap", JSON.stringify(frame6(pngMeta)))],
      webp6: [`${DIR}/sheets/kenney-6.webp`, resheet(frame6)],
    };
    for (const [rel, bytes] of Object.values(sheets)) publish(dataPath, rel, bytes);
    let sceneId = null;
    try {
      await setFlicker(page, false);
      const scene = await createScene(page, { name: "Sheet parity", src: `#${BUNDLE}`, cols: 24, rows: 24, hero: ids.hero,
        tokens: [{ name: "Model", x: 5, y: 5, sheet: sheets.png[0] }] });
      sceneId = scene.sceneId;
      await mount(page, sceneId);
      await waitStats(page, "s => s.initialSheetPending === 0 && s.firstFramePendingPawns === 0");
      await zoomTo(page, 5, 5);
      const id = scene.tokens.Model;
      const poses = {};
      for (const [key, [rel]] of Object.entries(sheets)) {
        if (key !== "png") await swapSheet(page, id, rel, { rotation: 0 });
        poses[key] = [];
        for (const rotation of key.endsWith("6") ? [0, 180] : ROTATIONS) {
          await page.evaluate(([id, rotation]) => canvas.scene.tokens.get(id).update({ rotation }, { animate: false }),
            [id, rotation]);
          await settle(page);
          poses[key].push(await tokenClip(page, 5, 5));
        }
      }
      // Each WebP pose matches its PNG pose far more closely than any two facings match each other.
      const codec = [
        ...poses.webp.map((img, i) => difference(img, poses.png[i])),
        ...poses.webp6.map((img, i) => difference(img, poses.png6[i])),
      ];
      let facings = Infinity;
      for (let i = 0; i < poses.png.length; i++) {
        for (let j = i + 1; j < poses.png.length; j++) facings = Math.min(facings, difference(poses.png[i], poses.png[j]));
      }
      const frames = Math.min(difference(poses.png[0], poses.png6[0]), difference(poses.png[4], poses.png6[1]));
      const worst = Math.max(...codec);
      assert.ok(worst < 2.5, `every WebP pose matches its PNG pose (worst ${worst.toFixed(2)})`);
      assert.ok(facings > worst * 2, `facings are distinct (closest pair ${facings.toFixed(2)} vs codec ${worst.toFixed(2)})`);
      assert.ok(frames > worst * 2, `frames are distinct (idle vs run frame 6: ${frames.toFixed(2)})`);
      console.log(`     70c: PNG/WebP pose difference <= ${worst.toFixed(2)}; facings >= ${facings.toFixed(2)}; frames >= ${frames.toFixed(2)}`);
    } finally {
      await setFlicker(page, true);
      await cleanup(page, ids, [sceneId]);
    }
  });

  /** A Scene on a fresh copy of the WebP map with one token on a fresh copy of the WebP sheet. */
  async function cacheScene(tag) {
    const mapRel = `${DIR}/cache-${tag}-${nonce}.isomap.webp`;
    const sheetRel = `${DIR}/cache-${tag}-${nonce}.webp`;
    publish(dataPath, mapRel, renamedMap(`WebP ${tag} ${nonce}`));
    publish(dataPath, sheetRel, resheet(m => ({ ...m, credits: `${m.credits} (${tag} ${nonce})` })));
    const scene = await createScene(page, { name: `WebP ${tag}`, src: `#${mapRel}`, cols: 24, rows: 24, hero: ids.hero,
      tokens: [{ name: "Cached", x: 5, y: 5, sheet: sheetRel }] });
    return { ...scene, mapRel, sheetRel };
  }

  const counters = s => [s.mapCacheHits, s.mapCacheMisses, s.sheetCacheHits, s.sheetCacheMisses];

  await run("70d. OPFS: an .isomap.webp map and a .webp sheet go cold -> warm with zero decodes on the warm hit", async () => {
    await reset();
    await leave(page, ids);
    const scene = await cacheScene("warm");
    try {
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 2", 20000);
      const cold = await stageState(page);
      assert.equal(cold.map.name, `WebP warm ${nonce}`);
      assert.equal(cold.stats.cachePersistent, true, "the GM page has a persistent OPFS cache");
      assert.deepEqual(counters(cold.stats), [0, 1, 0, 1], "cold: one map and one sheet decode");
      assert.equal(cold.stats.firstFramePendingPawns, 0, "the WebP sheet is ready on the first frame");

      await leave(page, ids);
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0");
      const warm = (await stageState(page)).stats;
      assert.deepEqual(counters(warm), [1, 0, 1, 0], "warm scene switch: both hit, nothing decoded");
      assert.deepEqual([warm.cacheWrites, warm.firstFramePendingPawns], [0, 0]);

      // A fresh document: the Wasm instance and its memory are new, only OPFS remembers.
      await page.reload();
      await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0");
      const reloaded = (await stageState(page)).stats;
      assert.deepEqual(counters(reloaded), [1, 0, 1, 0], "warm after reload: both hit, nothing decoded");
      assert.equal(reloaded.cacheWrites, 0);
    } finally {
      await cleanup(page, ids, [scene.sceneId]);
    }
  });

  await run("70e. OPFS: replacing a .webp sheet or an .isomap.webp map at the same URL invalidates its record", async () => {
    await reset();
    await leave(page, ids);
    const scene = await cacheScene("replace");
    try {
      await setFlicker(page, false);
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0 && s.cacheWrites >= 2", 20000);
      await zoomTo(page, 5, 5);
      const before = await tokenClip(page, 5, 5);

      // Same sheet URL, an ISOS-only change (idle shows run frame 5): the sheet misses, the map hits.
      publish(dataPath, scene.sheetRel, resheet(m => ({ ...m, animations: { ...m.animations, idle: { start: 5, count: 1 } } })));
      await leave(page, ids);
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0");
      assert.deepEqual(counters((await stageState(page)).stats), [1, 0, 0, 1], "a replaced sheet decodes again");
      await zoomTo(page, 5, 5);
      const after = await tokenClip(page, 5, 5);
      assert.ok(difference(before, after) > 2, "the new idle frame is drawn, not the cached one");

      // Same map URL, an ISOM-only change: the map misses and its new manifest is in effect.
      publish(dataPath, scene.mapRel, renamedMap(`WebP replaced ${nonce}`));
      await leave(page, ids);
      await mount(page, scene.sceneId);
      await waitStats(page, "s => s.cachePending === 0");
      const replaced = await stageState(page);
      assert.deepEqual(counters(replaced.stats), [0, 1, 1, 0], "a replaced map decodes again, the sheet hits");
      assert.equal(replaced.map.name, `WebP replaced ${nonce}`);
    } finally {
      await setFlicker(page, true);
      await cleanup(page, ids, [scene.sceneId]);
    }
  });

  await run("70f. a truncated or malformed .isomap.webp shows the error card and leaves the OPFS cache untouched", async () => {
    await reset();
    await waitStats(page, "s => s.cachePending === 0");
    const bytesBefore = (await stageState(page)).stats.cacheBytes;
    assert.ok(bytesBefore > 0, "the sample's records are in OPFS");
    await leave(page, ids);
    const chunks = webpChunks(WEBP_MAP);
    const isom = chunks.find(c => c.fourcc === "ISOM");
    const badEnvelope = Buffer.from(isom.payload);
    badEnvelope[0] = 2;
    const sheetEntry = chunks.find(c => c.fourcc === "ISOF" && openEnvelope(c.payload).name === "sheets/kenney.webp");
    const nested = webpChunks(openEnvelope(sheetEntry.payload).body);
    // Valid framing around half a bitstream: the container opens, the pixels do not decode.
    const brokenSheet = webpFile(nested.map(c => c.fourcc === "VP8 "
      ? { fourcc: "VP8 ", payload: c.payload.subarray(0, c.payload.length >> 1) } : c));
    assert.ok(brokenSheet.length < openEnvelope(sheetEntry.payload).body.length, "the nested bitstream is cut");
    const cases = [
      ["truncated", WEBP_MAP.subarray(0, WEBP_MAP.length - 9), /RIFF size does not match/],
      ["envelope", replaceChunk(WEBP_MAP, "ISOM", badEnvelope), /unsupported envelope format/],
      ["bitstream", webpFile(chunks.map(c => c === sheetEntry
        ? { fourcc: "ISOF", payload: envelope(brokenSheet, "sheets/kenney.webp") } : c)), /image\.webp/],
    ];
    const made = [];
    try {
      for (const [tag, bytes, reason] of cases) {
        const rel = `${DIR}/corrupt-${tag}.isomap.webp`;
        publish(dataPath, rel, bytes);
        const scene = await createScene(page, { name: `Corrupt ${tag}`, src: `#${rel}`, cols: 24, rows: 24, hero: ids.hero });
        made.push(scene.sceneId);
        await page.evaluate(() => ui.notifications.clear());
        await viewScene(page, scene.sceneId);
        const card = await failureCard(page);
        assert.equal(card.error, true, `${tag}: an error card`);
        assert.match(card.text, /could not be shown/, `${tag}: says it could not be shown`);
        assert.match(card.text, reason, `${tag}: names the problem (${card.text})`);
        assert.ok(!(await notifications(page)).some(n => /could not be shown/.test(n)), `${tag}: no notification repeats it`);
        await leave(page, ids);
      }
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await waitStats(page, "s => s.cachePending === 0");
      const back = (await stageState(page)).stats;
      assert.deepEqual([back.mapCacheHits, back.mapCacheMisses, back.cacheWrites], [1, 0, 0], "the sample map still hits warm");
      assert.equal(back.sheetCacheMisses, 0, "the sample sheet still hits warm");
      assert.equal(back.cacheBytes, bytesBefore, "failed loads stored nothing: the cache holds the same bytes");
    } finally {
      await cleanup(page, ids, made);
    }
  });

  await run("70g. the off-scene --policy reader toggles doors and features on an .isomap.webp Level without GL, OPFS or pixels", async () => {
    await reset();
    // Its only image is a PNG whose pixels cannot decode: the policy must read the manifest alone.
    const floor = [];
    for (let y = 1; y < 5; y++) for (let x = 1; x < 5; x++) floor.push({ x, y, tile: "f" });
    const files = unzip(v2Bundle({
      name: "Policy WebP", cols: 6, rows: 6,
      tiles: { f: { png: diamondSized(128, 64, [90, 95, 110, 255]), anchor: [64, 32] },
        d: { png: diamondSized(128, 64, [150, 90, 40, 255]), anchor: [64, 32] } },
      layers: [{ name: "floor", kind: "ground", elevation: 0, tiles: floor }],
      doors: [{ id: "gate", x: 3, y: 2, kind: "wall-e", a: [2.5, 1.72], b: [2.5, 2.28], state: "closed",
        tiles: { closed: "d", open: "f" } }],
      features: { lamp: { active: false, gmOnly: true } },
    }));
    for (const name of Object.keys(files)) if (name !== "map.json") files[name] = brokenPng(128, 64);
    const rel = `${DIR}/policy-${nonce}.isomap.webp`;
    publish(dataPath, rel, isomapWebp(files));
    let sceneId = null;
    const reads = { bundle: 0, worker: 0 };
    const onRequest = req => {
      const url = new URL(req.url()).pathname;
      if (url.endsWith(`/${rel}`)) reads.bundle++;
      if (url.endsWith("/isomap.worker.mjs")) reads.worker++;
    };
    try {
      await leave(page, ids);
      ({ sceneId } = await createScene(page, { name: "Policy WebP", src: `#${rel}`, cols: 6, rows: 6, hero: ids.hero }));
      const levelId = await page.evaluate(id => game.scenes.get(id).levels.contents[0].id, sceneId);
      const undecodable = await page.evaluate(async bytes => {
        try {
          await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
          return false;
        } catch {
          return true;
        }
      }, [...brokenPng(128, 64)]);
      assert.equal(undecodable, true, "the nested image really cannot be decoded");
      await page.evaluate(() => {
        const probe = globalThis.__isomapPolicyProbe = { gl: 0, opfs: 0, undo: [] };
        for (const proto of [HTMLCanvasElement.prototype, OffscreenCanvas.prototype]) {
          const { getContext } = proto;
          proto.getContext = function (kind, ...rest) {
            if (/webgl/.test(kind)) probe.gl++;
            return getContext.call(this, kind, ...rest);
          };
          probe.undo.push(() => { proto.getContext = getContext; });
        }
        const storage = Object.getPrototypeOf(navigator.storage);
        const { getDirectory } = storage;
        storage.getDirectory = function () {
          probe.opfs++;
          return getDirectory.call(this);
        };
        probe.undo.push(() => { storage.getDirectory = getDirectory; });
      });
      page.on("request", onRequest);
      const ask = data => page.evaluate(args => game.users.activeGM.query("foundry-isomap.mapAction", args),
        { scene: sceneId, levelId, ...data });
      const opened = await ask({ op: "door", id: "gate", state: "open", expected: "closed" });
      assert.equal(opened.ok, true, `door opened off-scene (${JSON.stringify(opened)})`);
      assert.equal((await sceneFlags(page, sceneId)).doorStates?.[levelId]?.gate, "open", "v2 door state written per Level");
      const lit = await ask({ op: "feature", id: "lamp", active: true });
      assert.equal(lit.ok, true, `feature toggled off-scene (${JSON.stringify(lit)})`);
      const closed = await ask({ op: "door", id: "gate", state: "closed", expected: "open" });
      assert.equal(closed.ok, true, `door closed off-scene (${JSON.stringify(closed)})`);
      const stale = await ask({ op: "door", id: "gate", state: "open", expected: "open" });
      assert.equal(stale.ok, false, "a stale expected state is refused");
      const flags = await sceneFlags(page, sceneId);
      assert.equal(flags.doorStates?.[levelId]?.gate ?? "closed", "closed", "closing returns the door to its authored state");
      assert.equal(flags.features?.[levelId]?.lamp, true, "feature written per Level");
      const probe = await page.evaluate(() => ({ gl: globalThis.__isomapPolicyProbe.gl, opfs: globalThis.__isomapPolicyProbe.opfs }));
      assert.deepEqual(probe, { gl: 0, opfs: 0 }, "the policy reader opened no WebGL context and no OPFS directory");
      assert.equal(reads.worker, 0, "the policy reader started no storage worker");
      assert.ok(reads.bundle >= 1 && reads.bundle <= 3, `the policy read the .isomap.webp (${reads.bundle} GETs)`);
      assert.equal(await page.evaluate(id => !game.modules.get(id).api.stage, MODULE_ID), true, "the GM never mounted it");
    } finally {
      page.off("request", onRequest);
      await page.evaluate(() => {
        for (const undo of globalThis.__isomapPolicyProbe?.undo ?? []) undo();
        delete globalThis.__isomapPolicyProbe;
      }).catch(() => {});
      await cleanup(page, ids, [sceneId]);
    }
  });

  await run("70h. a plain .webp background is not a bundle; the bundle picker lists .zip and .webp across folders", async () => {
    await reset();
    const api = await page.evaluate(id => {
      const { bundlePath } = game.modules.get(id).api;
      return Object.fromEntries(["maps/plain.webp", "#maps/plain.webp", "maps/isomap.webp", "maps/a.isomap.webp",
        "#maps/a.isomap.webp?v=2", "maps/A.ISOMAP.WEBP", "maps/a.zip", "maps/a.png"].map(src => [src, bundlePath(src)]));
    }, MODULE_ID);
    assert.deepEqual(api, {
      "maps/plain.webp": null, "#maps/plain.webp": null, "maps/isomap.webp": null,
      "maps/a.isomap.webp": "maps/a.isomap.webp", "#maps/a.isomap.webp?v=2": "maps/a.isomap.webp?v=2",
      "maps/A.ISOMAP.WEBP": "maps/A.ISOMAP.WEBP", "maps/a.zip": "maps/a.zip", "maps/a.png": null,
    });

    const folder = `${DIR}/picker-${nonce}`;
    publish(dataPath, `${folder}/a.isomap.webp`, legacy("v1-synthetic.isomap.webp"));
    publish(dataPath, `${folder}/b.zip`, legacy("v1-synthetic.zip"));
    publish(dataPath, `${folder}/c.png`, legacy("kenney-adventurer.png"));
    publish(dataPath, `${folder}/d.webp`, WEBP_SHEET);
    publish(dataPath, `${folder}/sub/e.isomap.webp`, legacy("v1-synthetic.isomap.webp"));
    publish(dataPath, `${folder}/sub/f.zip`, legacy("v1-synthetic.zip"));
    publish(dataPath, `${folder}/sub/g.png`, legacy("kenney-adventurer.png"));
    const made = [];
    // One picker at a time: each is opened only after the last one's element left the page.
    const OPEN = "[...foundry.applications.instances.values()].find(a => a instanceof foundry.applications.apps.FilePicker && a.rendered)";
    const picked = () => page.evaluate(`(() => {
      const app = ${OPEN};
      if (!app) return null;
      const names = sel => [...app.element.querySelectorAll(sel)].map(li => li.dataset.name).sort();
      return { target: app.source.target, extensions: app.extensions, dirs: names("li.dir"), files: names("li.file") };
    })()`);
    const browse = async form => {
      await page.waitForFunction(() => !document.querySelector("#file-picker"));
      await page.click(`${form} .isomap-browse`);
      await page.waitForFunction(`!!${OPEN}?.element.querySelector("li.file")`);
    };
    // The listing on screen, not just the picker's state, is the requested folder's.
    const browsed = target => page.waitForFunction(`(() => {
      const app = ${OPEN};
      const files = [...(app?.element.querySelectorAll("li.file") ?? [])];
      return app?.source.target === ${JSON.stringify(target)} && files.length > 0
        && files.every(li => decodeURIComponent(li.dataset.path).replace(/\\/[^/]*$/, "") === ${JSON.stringify(target)});
    })()`);
    const enter = async dir => {
      const { target } = await picked();
      await page.click(`#file-picker li.dir[data-name="${dir}"]`);
      await browsed(`${target}/${dir}`);
    };
    const closePickers = () => page.evaluate(async () => {
      for (const app of [...foundry.applications.instances.values()]) {
        if (app instanceof foundry.applications.apps.FilePicker) await app.close({ animate: false });
      }
    });
    try {
      // A plain .webp background draws as an ordinary image: no Stage, no bundle.
      const plainWebp = await createScene(page, { name: "Plain WebP", src: SPRITESHEET, cols: 10, rows: 10, hero: ids.hero });
      made.push(plainWebp.sceneId);
      assert.deepEqual(await page.evaluate(([mod, id]) => {
        const scene = game.scenes.get(id);
        return [game.modules.get(mod).api.isIsometric(scene), game.modules.get(mod).api.sceneBundle(scene)];
      }, [MODULE_ID, plainWebp.sceneId]), [false, null]);
      await viewScene(page, plainWebp.sceneId);
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(id => !game.modules.get(id).api.stage && !document.querySelector("#isomap-stage"),
        MODULE_ID), true, "no Stage mounts on a plain .webp background");
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);

      const { sceneId } = await createScene(page, { name: "Picker", src: `#${folder}/a.isomap.webp`, cols: 8, rows: 6, hero: ids.hero });
      made.push(sceneId);
      // SceneConfig: typed plain .webp stays an image path; the picker filters and keeps filtering in a subfolder.
      await page.evaluate(id => game.scenes.get(id).sheet.render(true), sceneId);
      const scenePicker = '.scene-config file-picker[name$="background.src"]';
      await page.waitForSelector(scenePicker, { state: "attached" });
      await page.evaluate(([sel, value]) => {
        const el = document.querySelector(sel);
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, [scenePicker, SPRITESHEET]);
      assert.equal(await page.evaluate(sel => document.querySelector(sel).value, scenePicker), SPRITESHEET,
        "a plain .webp is not turned into a bundle source");
      await page.evaluate(([sel, value]) => {
        const el = document.querySelector(sel);
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }, [scenePicker, `${folder}/a.isomap.webp`]);
      assert.equal(await page.evaluate(sel => document.querySelector(sel).value, scenePicker), `#${folder}/a.isomap.webp`);

      await browse(".scene-config");
      let listing = await picked();
      assert.deepEqual(listing.extensions, [".webp", ".zip"]);
      assert.equal(listing.target, folder);
      assert.deepEqual(listing.files, ["a.isomap.webp", "b.zip", "d.webp"], "SceneConfig picker: .zip and .webp only");
      assert.deepEqual(listing.dirs, ["sub"]);
      await enter("sub");
      listing = await picked();
      assert.deepEqual(listing.extensions, [".webp", ".zip"], "the filter survives the folder change");
      assert.deepEqual(listing.files, ["e.isomap.webp", "f.zip"], "subfolder: .zip and .webp only");
      // A pick is a bundle source; a plain .webp pick is refused.
      await page.click('#file-picker li.file[data-name="e.isomap.webp"]');
      await page.click('#file-picker button[type="submit"]');
      await page.waitForFunction(([sel, want]) => document.querySelector(sel)?.value === want,
        [scenePicker, `#${folder}/sub/e.isomap.webp`]);
      await browse(".scene-config");
      await page.evaluate(() => ui.notifications.clear());
      assert.equal((await picked()).target, `${folder}/sub`, "the picker reopens in the picked file's folder");
      await page.click('#file-picker [data-action="backTraverse"]');
      await browsed(folder);
      await page.waitForSelector('#file-picker li.file[data-name="d.webp"]');
      await page.click('#file-picker li.file[data-name="d.webp"]');
      await page.click('#file-picker button[type="submit"]');
      await page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => /\.isomap\.webp map bundle/.test(n.textContent)), null, { timeout: 5000 });
      assert.equal(await page.evaluate(sel => document.querySelector(sel).value, scenePicker), `#${folder}/sub/e.isomap.webp`);
      await closePickers();
      await page.evaluate(id => game.scenes.get(id).sheet.close({ animate: false }), sceneId);

      // LevelConfig: the same button and the same filtered listing, before and after a folder change.
      await page.evaluate(id => game.scenes.get(id).levels.contents[0].sheet.render(true), sceneId);
      await page.waitForSelector('.level-config file-picker[name$="background.src"]', { state: "attached" });
      await browse(".level-config");
      listing = await picked();
      assert.deepEqual([listing.extensions, listing.files], [[".webp", ".zip"], ["a.isomap.webp", "b.zip", "d.webp"]],
        "LevelConfig picker: .zip and .webp only");
      await enter("sub");
      listing = await picked();
      assert.deepEqual([listing.extensions, listing.files], [[".webp", ".zip"], ["e.isomap.webp", "f.zip"]]);
      await closePickers();
      await page.evaluate(id => game.scenes.get(id).levels.contents[0].sheet.close({ animate: false }), sceneId);
    } finally {
      await closePickers().catch(() => {});
      await cleanup(page, ids, made);
    }
  });
}
