// Exercise the prebuilt CC0 example, not a synthetic approximation or an offline preview.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { join } from "./browser.mjs";
import { publish } from "./bundle.mjs";
import { dataPath, repo } from "./foundry-data.mjs";
import {
  altClick, cellPoint, click, drag, moveTo, notifications, sceneFlags, settle, shot, stageState,
  tokenData, viewScene, waitStage, waitStats, waitTokenCell,
} from "./harness.mjs";
import { count, decode, difference, luma, mean } from "./png.mjs";
import { MODULE_ID } from "./world.mjs";

const dir = "isomap-tests/scifi";
const bundle = "scifi-dungeon.isomap.webp";
const lake = -1.5 * 128;
// One high-resolution PC per cold batch keeps the 64 MiB pending-write queue bounded.
const batches = [
  [["duster", 48, 20, "catwalk"], ["preserved", 46, 21, "base"]],
  [["wraith", 49, 18, "catwalk"], ["preserved_mercenary", 59, 33, "catwalk"]],
  [["doc", 50, 20, "catwalk"], ["smoca", 61, 31, "catwalk"], ["sparky", 48, 22, "base", 2]],
];

function publishExample() {
  const example = path.join(repo, "examples", "scifi-dungeon");
  const copy = (kind, file) => publish(dataPath, `${dir}/${file}`, fs.readFileSync(path.join(example, kind, "build", file)));
  copy("map", bundle);
  for (const [slug] of batches.flat()) copy("tokens", `${slug}.webp`);
}

async function leaveMap(page, plain) {
  await viewScene(page, plain);
  await page.waitForFunction(module => !game.modules.get(module).api.stage && !document.querySelector("#isomap-stage"), MODULE_ID);
}

async function addParty(page, sceneId, ids, batch) {
  return page.evaluate(async ({ sceneId, hero, goblin, batch, dir, module }) => {
    const scene = game.scenes.get(sceneId);
    const level = scene.levels.contents[0].id;
    const docs = [];
    for (const [slug, x, y, band, size = 1] of batch) {
      const actor = game.actors.get(["duster", "wraith", "doc"].includes(slug) ? hero : goblin);
      const token = (await actor.getTokenDocument({ level, x: x * 100, y: y * 100 })).toObject();
      Object.assign(token, {
        name: slug, level, width: size, height: size, rotation: 0, elevation: 0, hidden: false,
        displayName: CONST.TOKEN_DISPLAY_MODES.NONE, movementAction: null,
        sight: { enabled: true, range: 30, angle: 360, visionMode: "basic" },
        light: new foundry.data.LightData().toObject(),
        flags: { [module]: { spritesheet: `${dir}/${slug}.webp`, surface: { levelId: level, band } } },
      });
      docs.push(token);
    }
    const made = await scene.createEmbeddedDocuments("Token", docs);
    return Object.fromEntries(made.map(t => [t.name, t.id]));
  }, { sceneId, hero: ids.hero, goblin: ids.goblin, batch, dir, module: MODULE_ID });
}

async function mount(page, sceneId) {
  const start = performance.now();
  await viewScene(page, sceneId);
  await page.waitForFunction(({ sceneId, module }) => {
    const s = game.modules.get(module).api.stage;
    return s?.scene.id === sceneId && s.state.phase.state === "ready";
  }, { sceneId, module: MODULE_ID }, { timeout: 60000 });
  const readyMs = Math.round(performance.now() - start);
  await waitStage(page, sceneId);
  const { webgl, map, stats, view } = await stageState(page);
  assert.equal(webgl, process.env.ISOMAP_TEST_WEBGL ?? "hardware");
  assert.deepEqual([map.version, map.cols, map.rows, view.halfW, view.halfH], [2, 76, 54, 128, 64]);
  assert.deepEqual([map.tiles, map.uniqueImages, map.uniqueRects, map.mipLevels], [110, 2, 79, 5]);
  assert.deepEqual([stats.quality, stats.activeLights, stats.lightSamples, stats.mapTexels], ["medium", 22, 16, 16]);
  assert.equal(Object.keys(stats.doors).length, 12);
  assert.deepEqual(Object.keys(stats.doors).filter(id => stats.doors[id] === "secret").sort(),
    ["crevice_4_8", "secret_vent_11", "secret_vent_15"]);
  assert.equal(stats.cachePersistent, true, "the real example must exercise OPFS");
  return { readyMs, loadMs: Math.round(map.loadMs), atlas: [map.atlasWidth, map.atlasHeight] };
}

async function release(page) {
  await page.evaluate(() => canvas.tokens.releaseAll());
  await waitStats(page, "s => s.controlled === 0 && s.mode === 'full'");
}

// Center at fit scale (so the pan stays on canvas), hold to dissipate inertia, then
// zoom on that same point. Measure the browser's wheel step instead of assuming a DPR.
async function frame(page, x, y, zoom, centerX = 720) {
  await release(page);
  await page.evaluate(module => game.modules.get(module).api.stage.fitView(), MODULE_ID);
  await settle(page);
  const p = await cellPoint(page, x, y);
  await drag(page, { x: 720, y: 450 }, { x: 720 + centerX - p.x, y: 900 - p.y },
    { button: "middle", hold: () => page.waitForTimeout(350) });
  await settle(page);
  const anchor = await cellPoint(page, x, y);
  await moveTo(page, anchor);
  const fit = (await stageState(page)).view.zoom;
  await page.mouse.wheel(0, -120);
  await waitStats(page, `(s,v) => s.settled && v.zoom > ${fit}`);
  const first = (await stageState(page)).view.zoom;
  const notches = Math.round(Math.log(zoom / first) / Math.log(first / fit));
  for (let i = 0; i < notches; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
  }
  await page.mouse.move(720, 860);
  await settle(page);
  const actual = (await stageState(page)).view.zoom;
  const focus = await cellPoint(page, x, y);
  assert.ok(Math.abs(actual / zoom - 1) < 0.12, `framing (${x},${y}): expected ~${zoom}, got ${actual}`);
  assert.ok(Math.abs(focus.x - centerX) < 35 && Math.abs(focus.y - 450) < 35,
    `subject (${x},${y}) off center: ${JSON.stringify(focus)}`);
}

async function capture(page, name) {
  await page.mouse.move(720, 860);
  await settle(page);
  assert.equal(await page.evaluate(() => ui.sidebar.expanded), false);
  assert.deepEqual(await notifications(page), [], "no transient notices in the gallery");
  return shot(page, `55-scifi-${name}`);
}

async function feature(page, id, active) {
  const result = await page.evaluate(([module, id, active]) => game.modules.get(module).api.setFeature(id, active),
    [MODULE_ID, id, active]);
  assert.equal(result.ok, true, `${id} = ${active}: ${result.code}`);
  await settle(page);
}

async function pickAndTurn(page, id, x, y, lift, step) {
  const torso = await cellPoint(page, x, y, lift);
  await moveTo(page, torso);
  await waitStats(page, `s => s.hoverToken === "${id}"`);
  await click(page, torso);
  await waitStats(page, "s => s.controlled === 1");
  assert.equal((await tokenData(page, id)).controlled, true);
  for (const [key, angle] of [["Right", step], ["Left", 0]]) {
    await page.keyboard.press(`Control+Arrow${key}`);
    await page.waitForFunction(([id, angle]) => canvas.scene.tokens.get(id)._source.rotation === angle, [id, angle], { timeout: 4000 });
  }
  assert.equal((await tokenData(page, id)).moved, 0, "pose changes don't add movement");
}

async function traverse(page, id, levelId, band, moved) {
  await page.click(`.isomap-surface-traverse[data-traverse="${band}"]`);
  await page.waitForFunction(([module, id, band]) => canvas.scene.tokens.get(id).getFlag(module, "surface")?.band === band,
    [MODULE_ID, id, band]);
  await settle(page);
  const token = await tokenData(page, id);
  assert.deepEqual(token.surface, { levelId, band });
  assert.deepEqual([token.x, token.y, token.elevation, token.moved], [4800, 2000, 0, moved]);
}

async function catwalk(page, party, levelId) {
  await frame(page, 48, 20, 0.64, 650);
  await page.waitForSelector('.isomap-surface-btn[data-surface=""][aria-pressed="true"]');
  await pickAndTurn(page, party.sparky, 48.5, 22.5, lake + 160, 90);
  await release(page);
  // The light sample is an unoccupied patch of deep water, not Sparky's animated body.
  const water = await cellPoint(page, 50, 24, lake);
  const brightness = async () => luma(mean(decode(await page.screenshot()), water.x, water.y, 6));
  const lamp = async bright => {
    await page.evaluate(([id, bright]) => canvas.scene.tokens.get(id).update({
      light: { bright, dim: 0, angle: 360, luminosity: 1, attenuation: 0, color: "#69dfff" },
    }), [party.sparky, bright]);
    await waitStats(page, `s => s.tokenLights === ${bright ? 1 : 0}`);
    await settle(page);
  };
  await settle(page);
  const dark = await brightness();
  await lamp(10);
  const lit = await brightness();
  assert.ok(lit > dark + 6, `real Token light illuminates lake: ${dark} -> ${lit}`);
  await capture(page, "catwalk");
  await lamp(0);
  assert.ok(Math.abs(await brightness() - dark) < 2, "removing light restores water");

  await pickAndTurn(page, party.duster, 48, 20, 85, 45);
  await traverse(page, party.duster, levelId, "base", 3);
  const deck = await cellPoint(page, 50, 18);
  const top = decode(await page.screenshot());
  await page.click('.isomap-surface-btn[data-surface="base"]');
  await waitStats(page, "s => s.plane === 'base'");
  await settle(page);
  assert.ok(difference(top, decode(await page.screenshot()), deck.x - 30, deck.y - 25, deck.x + 30, deck.y + 25) > 2,
    "Base view cuts away the deck above the swimmer");
  await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: "swim" }), party.duster);
  await settle(page);
  for (const [key, y] of [["ArrowUp", 19], ["ArrowDown", 20]]) {
    await page.keyboard.press(key);
    await waitTokenCell(page, party.duster, 48, y);
    await settle(page);
    assert.equal((await tokenData(page, party.duster)).surface.band, "base", "swims under the catwalk");
    assert.equal((await tokenData(page, party.duster)).rotation, 270, "rest pose after swimming");
  }
  await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: null }), party.duster);
  await traverse(page, party.duster, levelId, "catwalk", 10);
  await page.click('.isomap-surface-btn[data-surface=""]');
  await waitStats(page, "s => s.plane === ''");
}

async function podBay(page, party) {
  await frame(page, 62, 33, 0.39);
  const on = await capture(page, "pod-bay");
  await feature(page, "podbay_lasers", false);
  await waitStats(page, "s => s.activeLights === 20");
  const off = decode(await page.screenshot());
  const green = image => count(image, 400, 250, 1040, 650, ([r, g, b]) => g > 80 && g > r * 1.5 && g > b * 1.2);
  assert.ok(green(on) > green(off) + 200, "the emerald laser curtains disappear with their lamps");
  await feature(page, "podbay_lasers", true);
  await waitStats(page, "s => s.activeLights === 22");
  await pickAndTurn(page, party.smoca, 61, 31, 80, 90);
}

async function bridgeDialog(page, levelId) {
  await frame(page, 66.5, 24.5, 0.48, 960);
  const point = await cellPoint(page, 66.5, 24.5, 32);
  await page.click('#scene-controls button.tool[data-tool="mapFeatures"]');
  const toggle = page.locator('.isomap-feature-row input[data-feature-id="bridge_gap_2_3"]');
  await toggle.waitFor();
  await page.evaluate(() => foundry.applications.instances.get("isomap-map-features").setPosition({ left: 90, top: 75 }));
  assert.equal(await page.locator(".isomap-feature-row input").count(), 10);
  const secret = page.locator('.isomap-secret-toggle[data-secret-door-id="secret_vent_15"]');
  await secret.click();
  await waitStats(page, "s => s.doors.secret_vent_15 === 'closed'");
  assert.equal((await sceneFlags(page)).doorStates[levelId].secret_vent_15, "closed");
  await settle(page);
  const before = decode(await page.screenshot());
  await toggle.check();
  await page.waitForFunction(([module, level]) => canvas.scene.getFlag(module, "features")?.[level]?.bridge_gap_2_3 === true,
    [MODULE_ID, levelId]);
  const after = await capture(page, "features");
  assert.ok(difference(before, after, point.x - 65, point.y - 32, point.x + 65, point.y + 32) > 3,
    "modular grating replaces the gap on screen");
  await secret.click();
  await waitStats(page, "s => s.doors.secret_vent_15 === 'secret'");
  assert.equal((await sceneFlags(page)).doorStates[levelId]?.secret_vent_15, undefined);
  // Toggle a bottom-row feature, then inspect the newly rendered list, not the old node.
  const list = page.locator(".isomap-features-list");
  const lasers = list.locator('input[data-feature-id="podbay_lasers"]');
  const scroll = await list.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(scroll > 0, "ten authored features overflow the dialog");
  await lasers.uncheck();
  await list.locator('[data-feature-id="podbay_lasers"] .overridden').waitFor();
  assert.equal(await list.evaluate(el => el.scrollTop), scroll, "feature change keeps the same scroll position");
  await lasers.check();
  await waitStats(page, "s => s.activeLights === 22");
  await page.evaluate(() => foundry.applications.instances.get("isomap-map-features").close({ animate: false }));
  await feature(page, "bridge_gap_2_3", false);
  assert.equal((await sceneFlags(page)).features[levelId]?.bridge_gap_2_3, undefined);
}

async function trap(page, id, levelId) {
  // The sprung beam overrides cell (7,20). A blocked nudge still turns the token,
  // proving that the key was handled before testing its unchanged position.
  const place = (x, y, band) => page.evaluate(([id, x, y, module, levelId, band]) => canvas.scene.tokens.get(id).update({
    x: x * 100, y: y * 100, rotation: 0, [`flags.${module}.surface`]: { levelId, band },
    [`flags.${module}.moved`]: new foundry.data.operators.ForcedDeletion(),
  }, { animate: false }), [id, x, y, MODULE_ID, levelId, band]);
  await place(7, 21, "base");
  await feature(page, "door_trap_10_sprung", true);
  await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), id);
  await waitStats(page, "s => s.controlled === 1");
  await page.keyboard.press("ArrowUp");
  await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.rotation === 180, id, { timeout: 4000 });
  const blocked = await tokenData(page, id);
  assert.deepEqual([blocked.x, blocked.y, blocked.moved], [700, 2100, 0]);
  await feature(page, "door_trap_10_sprung", false);
  await page.keyboard.press("ArrowUp");
  await waitTokenCell(page, id, 7, 20);
  await settle(page);
  assert.equal((await tokenData(page, id)).moved, 2, "restored floor permits a single 2 m step");
  assert.equal((await tokenData(page, id)).rotation, 270, "successful walk returns to the front pose");
  await release(page);
  await place(50, 20, "catwalk");
}

/** Run after closing the original GM context, before the independent OPFS tests. */
export async function runScifiTests({ run, browser, ids }) {
  await run("55. Sci-Fi Dungeon: real roster, OPFS, traversal, lights, traps and GM features", async () => {
    publishExample(); // Missing prebuilt inputs are a test failure, not an optional fixture.
    const { context, page } = await join(browser, "Gamemaster");
    let sceneId;
    try {
      await leaveMap(page, ids.plain);
      sceneId = await page.evaluate(async ({ module, src }) => {
        if (game.paused) await game.togglePause(false, { broadcast: true });
        if (ui.sidebar.expanded) await ui.sidebar.collapse();
        await game.settings.set(module, "flicker", false);
        await game.settings.set(module, "graphicsQuality", "medium");
        await game.settings.set(module, "gmGlobalLight", false);
        ui.notifications.clear();
        const scene = await Scene.create({
          name: "Sci-Fi Dungeon", active: false, navigation: true, tokenVision: true,
          width: 7600, height: 5400, padding: 0,
          grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 2, units: "m" },
          environment: { darknessLevel: 0.48, globalLight: { enabled: false } },
          fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
          levels: [{ name: "Utilities", background: { src }, elevation: { bottom: 0, top: 20 } }],
        });
        return scene.id;
      }, { module: MODULE_ID, src: `#${dir}/${bundle}` });
      const party = {};
      let cold;
      for (const batch of batches) {
        Object.assign(party, await addParty(page, sceneId, ids, batch));
        if (!cold) cold = await mount(page, sceneId);
        const loaded = Object.keys(party).length;
        await waitStats(page, `s => s.initialSheetPending === 0 && s.cachePending === 0 && s.cacheWrites >= ${loaded + 1}`, 45000);
      }
      const first = (await stageState(page)).stats;
      assert.deepEqual([first.mapCacheMisses, first.sheetCacheMisses, first.sheetCacheHits], [1, 7, 0]);
      assert.ok(first.cacheBytes > 0);
      await leaveMap(page, ids.plain);
      const warm = await mount(page, sceneId);
      await waitStats(page, "s => s.initialSheetPending === 0 && s.cachePending === 0");
      const stats = (await stageState(page)).stats;
      assert.deepEqual([stats.mapCacheHits, stats.mapCacheMisses, stats.sheetCacheHits, stats.sheetCacheMisses], [1, 0, 7, 0]);
      assert.deepEqual([stats.firstFrameSheetCount, stats.firstFramePendingPawns, stats.cacheWrites], [7, 0, 0]);
      assert.deepEqual(stats.shown, Object.values(party).sort());
      console.log("     Sci-Fi Dungeon (cold first pair / warm full party):", { cold, warm, cacheBytes: stats.cacheBytes });
      const { levelId } = await sceneFlags(page);
      await catwalk(page, party, levelId);
      await podBay(page, party);
      await bridgeDialog(page, levelId);
      await trap(page, party.doc, levelId);
      await page.evaluate(async ([module, id]) => {
        await canvas.scene.tokens.get(id).update({ [`flags.${module}.moved`]: new foundry.data.operators.ForcedDeletion() });
        game.modules.get(module).api.stage.fitView();
      }, [MODULE_ID, party.duster]);
      await settle(page);
      const normal = decode(await page.screenshot());
      await feature(page, "emergency_blackout", true);
      await waitStats(page, "s => s.activeLights === 19");
      const blackout = decode(await page.screenshot());
      assert.ok(difference(normal, blackout, 150, 100, 1290, 790) > 0.1, "emergency lamps change the visible map");
      await feature(page, "emergency_blackout", false);
      await waitStats(page, "s => s.activeLights === 22");
      const overview = await capture(page, "overview");
      assert.ok(count(overview, 150, 100, 1290, 790, c => luma(c) > 15) > 20000, "dungeon is visibly rendered");
      // Verify the 13 authored in-world GM switches work via Alt+Click after all gallery shots are captured.
      await frame(page, 49, 35, 0.5);
      const lever = await cellPoint(page, 49, 35);
      await altClick(page, lever);
      await page.waitForFunction(([module, level]) =>
        canvas.scene.getFlag(module, "features")?.[level]?.harvester_bank_a === false, [MODULE_ID, levelId]);
      await waitStats(page, "s => s.activeLights === 21");
      await altClick(page, lever);
      await page.waitForFunction(([module, level]) =>
        canvas.scene.getFlag(module, "features")?.[level]?.harvester_bank_a === undefined, [MODULE_ID, levelId]);
      await waitStats(page, "s => s.activeLights === 22");
    } finally {
      try {
        if (sceneId) {
          await leaveMap(page, ids.plain);
          await page.evaluate(id => game.scenes.get(id).delete(), sceneId);
        }
      } finally {
        await context.close(); // Client settings and OPFS are private to this test's fresh context.
      }
    }
  });
}
