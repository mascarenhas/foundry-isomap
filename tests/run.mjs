// End-to-end tests: a real Foundry VTT V14 server, headless Chromium with WebGL2, the real
// module, the compiled renderer, the sample map bundle and the sample spritesheet. Every
// requirement of the module is checked against Foundry's document state and the pixels on screen.
//
//   make test                                         (or: node tests/run.mjs [filter ...])
//
// Screenshots go to shots/. ISOMAP_TEST_WEBGL=software runs the main suite on the CPU rasterizer.
import assert from "node:assert/strict";
import fs from "node:fs";
import { join, launch, withoutWebGL2 } from "./lib/browser.mjs";
import {
  altClick, cellPoint, click, controlled, drag, moveTo, notifications, settle, shot, stageState, summary, test, tokenData, withAlt,
  viewScene, waitStage, waitStats, waitTokenCell,
} from "./lib/harness.mjs";
import { count, decode as decodeShot, difference, luma, mean } from "./lib/png.mjs";
import { diamond, mapBundle, png, publish, spritesheet } from "./lib/bundle.mjs";
import { dataPath } from "./lib/foundry-data.mjs";
import { ensureServer } from "./lib/server.mjs";
import { runCacheTests } from "./lib/cache-tests.mjs";
import { runClipboardTests } from "./lib/clipboard-tests.mjs";
import { runCombatTests } from "./lib/combat-tests.mjs";
import { runConditionTests } from "./lib/condition-tests.mjs";
import { runPoseTests } from "./lib/pose-tests.mjs";
import { runPresenceTests } from "./lib/presence-tests.mjs";
import { runSwitchTests } from "./lib/switch-tests.mjs";
import { runTrackerTests } from "./lib/tracker-tests.mjs";
import { runWalkTests } from "./lib/walk-tests.mjs";
import { runFrameTests } from "./lib/frame-tests.mjs";
import { runPullTests } from "./lib/pull-tests.mjs";
import { runReloadTests } from "./lib/reload-tests.mjs";
import { runRemoteTests } from "./lib/remote-tests.mjs";
import { runScifiTests } from "./lib/scifi-tests.mjs";
import { runStudioTests } from "./lib/studio-tests.mjs";
import { runV2Tests } from "./lib/v2-tests.mjs";
import { stackedDungeonFixture } from "./lib/v2-fixtures.mjs";
import { BUNDLE, MODULE_ID, SPRITESHEET, buildWorld, enableModule } from "./lib/world.mjs";

const filters = process.argv.slice(2);
const run = (name, body) => (!filters.length || filters.some(f => name.includes(f)) ? test(name, body) : Promise.resolve());
const FLAG = `flags.${MODULE_ID}.spritesheet`;
const libraryDoorFlag = p => p.evaluate(() =>
  canvas.scene.flags["foundry-isomap"]?.doorStates?.[canvas.level?.id]?.library ?? null);
const waitLibraryDoorFlag = (p, state) => p.waitForFunction(
  want => canvas.scene.flags["foundry-isomap"]?.doorStates?.[canvas.level?.id]?.library === want,
  state,
);

const stopServer = await ensureServer();
const browser = await launch();
let failures = 1;
try {
  // The Gamemaster builds the world.
  let gm = await join(browser, "Gamemaster");
  if (await enableModule(gm.page)) {
    await gm.page.reload();
    await gm.page.waitForFunction(() => globalThis.game?.ready === true);
  }
  const ids = await buildWorld(gm.page);
  const page = gm.page;
  const T = ids.tokens;
  const defaults = await page.evaluate(ids => {
    const scene = game.scenes.get(ids.iso);
    return {
      level: scene.levels.contents[0].id,
      access: Object.fromEntries([ids.hero, ids.goblin, ids.scout].map(id => [id, game.actors.get(id).ownership])),
      permissions: game.users.get(ids.player)._source.permissions,
    };
  }, ids);

  /** Puts the Scene, its Tokens and the interface back to the world's initial state. */
  async function reset({ darkness = 0.85, globalLight = false, select = null, fog = false } = {}) {
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage?.bridge?.send("cancel", "escape"));
    for (const key of ["Alt", "Control", "Meta", "Shift", "KeyX", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      await page.keyboard.up(key);
    }
    for (const button of ["left", "right", "middle"]) await page.mouse.up({ button });
    await page.evaluate(async ({ ids, darkness, globalLight, fog, MODULE_ID, defaults }) => {
      for (const app of foundry.applications.instances.values()) {
        if (app.hasFrame && app.options.window?.frame !== false && app.id !== "sidebar") await app.close({ animate: false });
      }
      const stage = game.modules.get(MODULE_ID)?.api?.stage;
      stage?.hud?.close();
      stage?.bridge?.send("tracker", JSON.stringify({ action: "out", id: "" }));
      const player = game.users.get(ids.player);
      const restore = {};
      for (const k of ["SHOW_CURSOR", "SHOW_RULER", "PING_CANVAS", "QUERY_USER", "TOKEN_CREATE"]) {
        if (player._source.permissions[k] !== defaults.permissions[k]) {
          restore[`permissions.${k}`] = defaults.permissions[k] ?? new foundry.data.operators.ForcedDeletion();
        }
      }
      if (Object.keys(restore).length) await player.update(restore);
      // Combat deletion can clear token tallies. Start each case outside any encounter,
      // even if the previous case failed before it recorded the new encounter's ID.
      if (game.combats.size) {
        // V14 activates the viewed encounter on deletion. Don't race activation
        // against the bulk removal of that same encounter.
        ui.combat.viewed = null;
        await foundry.documents.Combat.implementation.deleteDocuments(game.combats.map(c => c.id));
      }
      if (ui.menu?.rendered) await ui.menu.toggle();
      if (game.paused) await game.togglePause(false, { broadcast: true });
      if (ui.controls?.controls?.tokens?.tools?.unconstrainedMovement?.active) {
        await ui.controls.activate({ control: "tokens", toggles: { unconstrainedMovement: false } });
      }
      if (game.settings.get(MODULE_ID, "gmGlobalLight")) {
        await game.settings.set(MODULE_ID, "gmGlobalLight", false);
      }
      if (game.settings.get(MODULE_ID, "perfMetrics")) {
        await game.settings.set(MODULE_ID, "perfMetrics", false);
      }
      if (!game.settings.get(MODULE_ID, "flicker")) {
        await game.settings.set(MODULE_ID, "flicker", true);
      }
      if (game.settings.get(MODULE_ID, "graphicsQuality") !== "medium") {
        await game.settings.set(MODULE_ID, "graphicsQuality", "medium");
      }
      if (game.settings.get("core", "gridDiagonals") !== CONST.GRID_DIAGONALS.EQUIDISTANT) {
        await game.settings.set("core", "gridDiagonals", CONST.GRID_DIAGONALS.EQUIDISTANT);
        const s = game.scenes.get(ids.iso);
        s?.reset();
      }
      const scene = game.scenes.get(ids.iso);
      if (canvas.scene?.id !== ids.iso) await scene.view();
      else if (canvas.grid?.diagonals !== CONST.GRID_DIAGONALS.EQUIDISTANT) await canvas.draw();
      canvas.tokens.releaseAll();
      await ui.controls.activate({ control: "tokens", tool: "select" });
      for (const aid of [ids.hero, ids.goblin, ids.scout]) {
        const actor = game.actors.get(aid);
        if (!foundry.utils.objectsEqual(actor.ownership, defaults.access[aid])) {
          await actor.update({ ownership: new foundry.data.operators.ForcedReplacement(defaults.access[aid]) });
        }
        const effs = actor?.effects.map(e => e.id) ?? [];
        if (effs.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effs);
      }
      for (const id of Object.values(ids.tokens)) {
        const t = scene.tokens.get(id);
        if (!t.actorLink && t.actor?.effects.size) await t.actor.deleteEmbeddedDocuments("ActiveEffect", t.actor.effects.map(e => e.id));
      }
      const regionIds = scene.regions.map(r => r.id);
      if (regionIds.length) await scene.deleteEmbeddedDocuments("Region", regionIds);
      await scene.update({
        "environment.darknessLevel": darkness, "environment.globalLight.enabled": globalLight, tokenVision: true,
        "grid.distance": 5, "grid.units": "ft",
        [`flags.${MODULE_ID}.doors`]: new foundry.data.operators.ForcedDeletion(),
        [`flags.${MODULE_ID}.doorsEncoded`]: new foundry.data.operators.ForcedDeletion(),
        [`flags.${MODULE_ID}.doorStates`]: new foundry.data.operators.ForcedDeletion(),

        [`flags.${MODULE_ID}.features`]: new foundry.data.operators.ForcedDeletion(),
        [`flags.${MODULE_ID}.templates`]: new foundry.data.operators.ForcedDeletion(),
        "fog.mode": fog ? CONST.FOG_EXPLORATION_MODES.INDIVIDUAL : CONST.FOG_EXPLORATION_MODES.DISABLED,
      });
      const cell = (x, y) => ({ x: x * 100, y: y * 100 });
      const del = () => new foundry.data.operators.ForcedDeletion();
      const light = new foundry.data.LightData().toObject();
      await scene.updateEmbeddedDocuments("Token", [
        { _id: ids.tokens.Hero, ...cell(5, 5), elevation: 0, width: 1, height: 1, rotation: 0, lockRotation: false, hidden: false, locked: false,
          actorLink: true, disposition: 1, level: defaults.level,
          light, movementAction: null, "sight.enabled": true, "sight.range": 30, "sight.angle": 360,
          "sight.visionMode": "basic", [`flags.${MODULE_ID}.spritesheet`]: ids.sheet,
          [`flags.${MODULE_ID}.moved`]: del(), [`flags.${MODULE_ID}.semiGhost`]: del(), [`flags.${MODULE_ID}.surface`]: del() },
        { _id: ids.tokens.Goblin, ...cell(3, 6), elevation: 0, width: 1, height: 1, rotation: 270, lockRotation: false, hidden: false, locked: false,
          actorLink: false, disposition: -1, level: defaults.level,
          light, movementAction: null, "sight.enabled": true, "sight.range": 15, "sight.angle": 120,
          [`flags.${MODULE_ID}.spritesheet`]: "",
          [`flags.${MODULE_ID}.moved`]: del(), [`flags.${MODULE_ID}.semiGhost`]: del(), [`flags.${MODULE_ID}.surface`]: del() },
        { _id: ids.tokens.Scout, ...cell(14, 4), elevation: 0, width: 1, height: 1, rotation: 0, lockRotation: false, hidden: false, locked: false,
          actorLink: false, disposition: 0, level: defaults.level, "sight.enabled": false, "sight.angle": 360,
          light, movementAction: null, [`flags.${MODULE_ID}.spritesheet`]: "",
          [`flags.${MODULE_ID}.moved`]: del(), [`flags.${MODULE_ID}.semiGhost`]: del(), [`flags.${MODULE_ID}.surface`]: del() },
      ], { animate: false });
      ui.notifications.clear();
    }, { ids: { ...ids, sheet: SPRITESHEET }, darkness, globalLight, fog, MODULE_ID, defaults });
    await page.waitForTimeout(250);
    await waitStage(page, ids.iso);
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await page.waitForTimeout(100);
    if (select) await select_(select);
    await page.mouse.move(720, 860);
    await settle(page);
  }

  // CUI's hidden textarea must not receive this keydown. On the first modified gesture
  // the renderer can learn the modifier only from pointer events, not a focused key.
  async function holdFromToolbar(key) {
    const button = page.locator('#scene-controls button.tool[data-tool="select"]');
    await button.focus();
    assert.ok(await button.evaluate(el => document.activeElement === el), `${key} starts on Foundry's toolbar`);
    await page.keyboard.down(key);
  }

  /** Controls Token `name` through Foundry (not through the map). */
  async function select_(name) {
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T[name]);
    await waitStats(page, "s => s.mode === 'sight' || s.viewers === 0");
    await settle(page);
  }

  /** Zooms in `notches` wheel steps on map cell (x, y), then parks the pointer off the map. */
  async function zoomAt(x, y, notches) {
    const cursor = await cellPoint(page, x, y);
    await page.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < notches; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.mouse.move(720, 860);
    await page.waitForTimeout(250);
    await settle(page);
  }

  /** The mean color of the screenshot at map cell (x, y). */
  async function colorAt(image, x, y, lift = 0, radius = 3) {
    const p = await cellPoint(page, x, y, lift);
    return mean(image, p.x, p.y, radius);
  }

  await viewScene(page, ids.iso);
  await waitStage(page, ids.iso);

  await run("1. mounts the WebGL2 renderer on an isometric Scene and tears it down on a normal one", async () => {
    await reset();
    const state = await stageState(page);
    assert.equal(state.phase.state, "ready");
    assert.equal(state.webgl, process.env.ISOMAP_TEST_WEBGL ?? "hardware");
    const dom = await page.evaluate(() => ({
      stage: !!document.querySelector("#isomap-stage > canvas"),
      webgl2: document.querySelector("#isomap-stage > canvas").getContext("webgl2") !== null,
      active: document.body.classList.contains("isomap-active"),
      board: getComputedStyle(document.getElementById("board")).visibility,
    }));
    assert.deepEqual(dom, { stage: true, webgl2: true, active: true, board: "hidden" });
    const image = await shot(page, "01-gm-full-map");
    const lit = count(image, 200, 150, 1300, 760, c => luma(c) > 40);
    assert.ok(lit > 60000, `the map covers the stage (${lit} lit pixels)`);

    // A normal Scene: the stage goes away and Foundry's own canvas is back.
    await viewScene(page, ids.plain);
    await page.waitForFunction(id => canvas.ready && canvas.scene?.id === id
      && !document.getElementById("isomap-stage"), ids.plain, { timeout: 30000 });
    const plain = await page.evaluate(() => ({
      stage: game.modules.get("foundry-isomap").api.stage,
      active: document.body.classList.contains("isomap-active"),
      board: getComputedStyle(document.getElementById("board")).visibility,
      controls: Object.keys(ui.controls.controls).sort(),
      canvases: document.querySelectorAll("canvas").length,
    }));
    assert.equal(plain.stage, null);
    assert.equal(plain.active, false);
    assert.equal(plain.board, "visible");
    assert.ok(plain.controls.includes("walls") && plain.controls.includes("lighting") && plain.controls.includes("regions"));
    assert.equal(plain.canvases, 1, "only Foundry's canvas remains");
    await page.waitForTimeout(500);
    await shot(page, "01-normal-scene");

    // And back: a fresh renderer, where the user left the map.
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    assert.equal((await stageState(page)).phase.state, "ready");
  });

  await run("2. reads the map from the Scene background's .isomap.webp bundle", async () => {
    await reset();
    const state = await stageState(page);
    assert.equal(state.map.name, "The Arcane Library");
    assert.deepEqual([state.map.cols, state.map.rows, state.map.tiles], [24, 24, 63]);
    assert.deepEqual(state.stats.doors, { hall: "open", library: "closed", passage: "closed", vault: "locked" });
    const scene = await page.evaluate(() => ({
      src: canvas.scene.firstLevel.background.src, iso: game.modules.get("foundry-isomap").api.isIsometric(canvas.scene),
      bundle: game.modules.get("foundry-isomap").api.sceneBundle(canvas.scene),
      width: canvas.scene.width, height: canvas.scene.height,
    }));
    assert.deepEqual(scene, { src: `#${BUNDLE}`, iso: true, bundle: BUNDLE, width: 2400, height: 2400 });
    // Tiles and lights: a floor cell beside a flame is bright and warm; outside the map is dark.
    const image = await shot(page, "02-bundle-map");
    const floor = await colorAt(image, 3, 3);
    const outside = await colorAt(image, 0, 12);
    assert.ok(luma(floor) > 90 && floor[0] > floor[2] * 1.3, `lit warm floor ${floor.map(Math.round)}`);
    assert.ok(luma(outside) < 12, `nothing outside the map ${outside.map(Math.round)}`);

    // A Scene whose bundle is missing says so instead of drawing.
    const broken = await page.evaluate(async () => (await Scene.create({ name: "Broken", padding: 0,
      levels: [{ name: "Ground", background: { src: "#modules/foundry-isomap/maps/missing.zip" } }] })).id);
    await page.evaluate(id => game.scenes.get(id).view(), broken);
    await page.waitForFunction(() => game.modules.get("foundry-isomap").api.stage?.state.phase.state === "failed",
      null, { timeout: 30000 });
    // On one card, whose text can be selected and copied; no notification repeats it.
    const card = await page.evaluate(() => {
      const box = document.querySelector("#isomap-stage .isomap-message");
      const style = getComputedStyle(box);
      return { text: box.textContent, error: box.classList.contains("error"), select: style.userSelect,
        pointer: style.pointerEvents };
    });
    assert.match(card.text, /could not be shown.*404/);
    assert.deepEqual([card.error, card.select, card.pointer], [true, "text", "auto"]);
    assert.ok(!(await notifications(page)).some(n => /could not be shown/.test(n)), "no notification repeats the card");
    await shot(page, "02-missing-bundle");
    await page.evaluate(async ([iso, broken]) => {
      await game.scenes.get(iso).view();
      await game.scenes.get(broken).delete();
    }, [ids.iso, broken]);
    await waitStage(page, ids.iso);
  });

  await run("3. token spritesheet field on TokenConfig and PrototypeToken; placeholder without one", async () => {
    await reset({ globalLight: true });
    // The Hero has the sample spritesheet; the Goblin and the Scout are placeholders.
    assert.equal((await tokenData(page, T.Hero)).sheet, SPRITESHEET);
    await zoomAt(4, 5.5, 6);
    const before = await shot(page, "03-placeholder-and-sprite");
    const goblin = await cellPoint(page, 3, 6, 10);
    const hero = await cellPoint(page, 5, 5, 10);
    const box = p => [p.x - 45, p.y - 50, p.x + 45, p.y + 40];
    // The placeholder carries its disposition's color: hostile red, neutral yellow.
    const red = count(before, ...box(goblin), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(red > 150, `the hostile placeholder is red (${red} pixels)`);
    const heroRed = count(before, ...box(hero), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(heroRed < 20, `the Hero is not a red pawn (${heroRed} pixels)`);

    // The placeholder shows the Token's facing.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ rotation: 90 }), T.Goblin);
    await settle(page);
    const turned = await shot(page, "03-placeholder-turned");
    assert.ok(difference(before, turned, ...box(goblin)) > 2, "turning the Token changes its picture");

    // TokenConfig: the field is in the Appearance tab and saves the flag on the TokenDocument.
    await page.evaluate(id => canvas.scene.tokens.get(id).sheet.render(true), T.Goblin);
    const field = `file-picker[name="${FLAG}"]`;
    await page.waitForSelector(`.token-config ${field}`, { state: "attached" });
    await page.click('.token-config nav.sheet-tabs [data-tab="appearance"]');
    await page.waitForSelector(`.token-config ${field} input[type="text"]`, { state: "visible" });
    await shot(page, "03-token-config-field");
    assert.ok(await page.isVisible(`.token-config ${field} button`), "the field has a FilePicker button");
    await page.fill(`.token-config ${field} input[type="text"]`, SPRITESHEET);
    await page.click('.token-config button[type="submit"]');
    await page.waitForFunction(([id, sheet]) =>
      canvas.scene.tokens.get(id).flags["foundry-isomap"]?.spritesheet === sheet, [T.Goblin, SPRITESHEET]);
    await page.waitForFunction(() => !document.querySelector(".token-config"));
    await page.mouse.move(720, 860);
    await page.waitForTimeout(600);
    await settle(page);
    const sprited = await shot(page, "03-goblin-with-spritesheet");
    const stillRed = count(sprited, ...box(goblin), c => c[0] > 110 && c[0] > c[1] * 1.8 && c[0] > c[2] * 1.8);
    assert.ok(stillRed < 20, `the Goblin is drawn from its spritesheet now (${stillRed} red pixels)`);

    // PrototypeToken: the same field, saved in the Actor's prototype token.
    await page.evaluate(id => new CONFIG.Token.prototypeSheetClass({ prototype: game.actors.get(id).prototypeToken })
      .render({ force: true }), ids.scout);
    const sheet = ".prototype-token-config";
    await page.waitForSelector(`${sheet} ${field}`, { state: "attached" });
    await page.click(`${sheet} nav.sheet-tabs [data-tab="appearance"]`);
    await page.fill(`${sheet} ${field} input[type="text"]`, SPRITESHEET);
    await shot(page, "03-prototype-token-field");
    await page.click(`${sheet} button[type="submit"]`);
    await page.waitForFunction(([id, sheet]) =>
      game.actors.get(id).prototypeToken.flags["foundry-isomap"]?.spritesheet === sheet, [ids.scout, SPRITESHEET]);
    await page.evaluate(id => game.actors.get(id).update({ "prototypeToken.flags.foundry-isomap.spritesheet": "" }), ids.scout);
  });

  await run("4a. sightlines come from TokenDocument.sight, rotation and position", async () => {
    await reset({ select: "Goblin" });
    // The Goblin at (3, 6) faces +x with a 120-degree cone and sees 15 ft (3 cells) in the dark.
    let state = await stageState(page);
    assert.equal(state.stats.mode, "sight");
    assert.equal(state.stats.viewers, 1);
    const narrow = await shot(page, "04-goblin-cone-15ft");
    const ahead = luma(await colorAt(narrow, 5, 6));
    const behind = luma(await colorAt(narrow, 2, 7));
    const far = luma(await colorAt(narrow, 7, 6));
    assert.ok(ahead > 60, `the floor ahead is seen (${ahead.toFixed(0)})`);
    assert.ok(behind < ahead * 0.35, `the floor behind is outside the cone (${behind.toFixed(0)})`);
    assert.ok(far < ahead * 0.5, `beyond its range the dark stays dark (${far.toFixed(0)})`);

    // A longer range lights the far floor; a full circle shows what is behind.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.range": 30, "sight.angle": 360 }), T.Goblin);
    await settle(page);
    const wide = await shot(page, "04-goblin-circle-30ft");
    assert.ok(luma(await colorAt(wide, 7, 6)) > far + 40, "sight.range reaches farther");
    assert.ok(luma(await colorAt(wide, 2, 7)) > behind + 40, "sight.angle 360 sees behind");

    // Rotation turns the cone.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.range": 15, "sight.angle": 120, rotation: 90 }), T.Goblin);
    await settle(page);
    const turned = await shot(page, "04-goblin-cone-turned");
    assert.ok(luma(await colorAt(turned, 5, 6)) < ahead * 0.5, "the cone left the floor it lit");

    // Sight disabled: the Token sees nothing, so nothing is shown through it.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ "sight.enabled": false }), T.Goblin);
    await waitStats(page, "s => s.viewers === 0");
    state = await stageState(page);
    assert.equal(state.stats.mode, "full", "the GM falls back to the whole map");
  });

  await run("4b. tile size and unit come from scene.grid", async () => {
    await reset({ select: "Goblin" });
    const five = await shot(page, "04-grid-5ft");
    const ahead = luma(await colorAt(five, 5, 6));
    // The same 15 ft of sight on a 10 ft grid is 1.5 cells instead of 3.
    await page.evaluate(() => canvas.scene.update({ "grid.distance": 10 }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await select_("Goblin");
    const ten = await shot(page, "04-grid-10ft");
    assert.ok(luma(await colorAt(ten, 5, 6)) < ahead * 0.5, "15 ft covers fewer cells of a 10 ft grid");
  });

  await run("4c. global illumination lights the whole Scene; sightlines still apply to a selected token", async () => {
    await reset();
    const dark = await shot(page, "04-global-light-off");
    const corridorDark = luma(await colorAt(dark, 6, 12));
    assert.ok(corridorDark < 45, `the unlit corridor is dark (${corridorDark.toFixed(0)})`);
    await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": true }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await settle(page);
    const lit = await shot(page, "04-global-light-on");
    const corridorLit = luma(await colorAt(lit, 6, 12));
    assert.ok(corridorLit > corridorDark + 60, `global light reaches it (${corridorLit.toFixed(0)})`);
    assert.equal((await stageState(page)).stats.mode, "full");

    // With the Hero selected its sightlines apply: its room is lit, the library it cannot see is not.
    await select_("Hero");
    const sight = await shot(page, "04-global-light-hero-selected");
    const state = await stageState(page);
    assert.equal(state.stats.mode, "sight");
    assert.ok(luma(await colorAt(sight, 6, 6)) > 90, "the Hero's room is lit");
    const library = luma(await colorAt(sight, 16, 10));
    assert.ok(library < luma(await colorAt(lit, 16, 10)) * 0.3, `the library is out of sight (${library.toFixed(0)})`);
    assert.ok(!state.stats.shown.includes(T.Scout), "the Scout in the library is not shown");
    assert.ok(state.stats.shown.includes(T.Goblin), "the Goblin in the Hero's room is");
  });

  await run("5. wall, light and region tools are blocked; the measure tool works in grid units", async () => {
    await reset();
    const controls = await page.evaluate(() => ({
      names: Object.keys(ui.controls.controls), tools: Object.keys(ui.controls.controls.tokens.tools),
      buttons: [...document.querySelectorAll("#scene-controls button.layer")].map(b => b.dataset.control),
    }));
    assert.deepEqual(controls.names, ["tokens"]);
    assert.deepEqual(controls.buttons, ["tokens"]);
    assert.ok(controls.tools.includes("select") && controls.tools.includes("ruler"));
    // Creating the documents the bundle defines is refused, also from a macro or another module.
    const created = await page.evaluate(async () => {
      const scene = canvas.scene;
      const walls = await scene.createEmbeddedDocuments("Wall", [{ c: [100, 100, 300, 100] }]);
      const lights = await scene.createEmbeddedDocuments("AmbientLight", [{ x: 200, y: 200, config: { dim: 20 } }]);
      const regions = await scene.createEmbeddedDocuments("Region", [{ name: "R", shapes: [] }]);
      return { walls: walls.length, lights: lights.length, regions: regions.length,
        stored: scene.walls.size + scene.lights.size + scene.regions.size };
    });
    assert.deepEqual(created, { walls: 0, lights: 0, regions: 0, stored: 0 });
    const notes = await notifications(page);
    assert.ok(notes.some(n => /Wall.*cannot be created/.test(n)), notes.join(" | "));
    await page.evaluate(() => ui.notifications.clear());

    // The measure tool: three cells along x are 15 ft; three diagonal cells also 15 ft (5-5-5 grid).
    await page.click('#scene-controls button.tool[data-tool="ruler"]');
    await waitStats(page, "s => s.tool === 'ruler'");
    const from = await cellPoint(page, 4, 6);
    let label = "";
    await drag(page, from, await cellPoint(page, 7, 6), { hold: async () => {
      await waitStats(page, "s => s.path !== ''");
      label = (await stageState(page)).stats.path;
      await shot(page, "05-measure-15ft");
    } });
    assert.equal(label, "15 ft");
    const expected = await page.evaluate(() => canvas.grid.measurePath([{ x: 450, y: 650 }, { x: 750, y: 650 }]).distance);
    assert.equal(expected, 15, "the same as Foundry's own grid measurement");
    // Measuring moves no Token and changes no selection.
    assert.deepEqual(await controlled(page), []);
    // The Scene's own unit: 2 m cells.
    await page.evaluate(() => canvas.scene.update({ "grid.distance": 2, "grid.units": "m" }));
    await page.waitForTimeout(300);
    await waitStage(page, ids.iso);
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "ruler" }));
    await waitStats(page, "s => s.tool === 'ruler'");
    await drag(page, await cellPoint(page, 4, 6), await cellPoint(page, 4, 2), { hold: async () => {
      await waitStats(page, "s => s.path !== ''");
      label = (await stageState(page)).stats.path;
    } });
    assert.equal(label, "8 m");
  });

  await run("6a. mouse moves a token through Foundry, around walls and closed doors", async () => {
    await reset();
    // Drag the Hero two cells: Foundry's TokenDocument moves, and the renderer follows it.
    await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 6, 6), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
      await shot(page, "06-drag-path");
    } });
    await waitTokenCell(page, T.Hero, 6, 6);
    assert.deepEqual(await controlled(page), ["Hero"], "dragging a Token selects it");
    await settle(page);

    const untouched = await tokenData(page, T.Hero);
    const floor = await cellPoint(page, 7, 3);
    await click(page, floor, { button: "right" });
    await settle(page);
    assert.deepEqual(await tokenData(page, T.Hero), untouched, "a floor right-click cannot move or charge Hero");
    await drag(page, floor, { x: floor.x + 65, y: floor.y + 40 }, { button: "right" });
    await settle(page);
    assert.deepEqual(await tokenData(page, T.Hero), untouched, "a right drag only pans");
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await settle(page);
    // Aim directly through the blocked center of the pillar at (6,4), forcing a detour.
    await zoomAt(6, 4, 6);
    await drag(page, await cellPoint(page, 6, 6, 30), await cellPoint(page, 6, 3), { hold: async () => {
      await waitStats(page, "s => s.pathOk && s.pathPoints > 2");
      await shot(page, "06-routed-drag");
    } });
    await waitTokenCell(page, T.Hero, 6, 3);
    await settle(page);
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await settle(page);

    // The library door is closed: a drag from the corridor into the library is refused.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
    await settle(page);
    let blocked = null;
    await drag(page, await cellPoint(page, 9, 10, 16), await cellPoint(page, 12, 10), { hold: async () => {
      blocked = (await stageState(page)).stats;
      await shot(page, "06-blocked-by-closed-door");
    } });
    assert.equal(blocked.pathOk, false);
    await page.waitForTimeout(400);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [900, 1000]);

    // Holding Alt targets the door deliberately.
    await altClick(page, await cellPoint(page, 10.5, 10, 30));
    await waitLibraryDoorFlag(page, "open");
    await waitStats(page, "s => s.doors.library === 'open'");
    await settle(page);
    await drag(page, await cellPoint(page, 9, 10, 16), await cellPoint(page, 12, 10));
    await waitTokenCell(page, T.Hero, 12, 10);
    await settle(page);
    await shot(page, "06-through-open-door");

    // A wall between two rooms stops a straight walk: the vault is locked, there is no way in.
    await page.evaluate(() => ui.notifications.clear());
    await drag(page, await cellPoint(page, 12, 10, 28), await cellPoint(page, 17, 18));
    await page.waitForTimeout(500);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [1200, 1000]);
    assert.ok((await notifications(page)).some(n => /no way there/.test(n)));
  });

  await run("6b. arrow keys step the selected token along the isometric axes", async () => {
    await reset({ select: "Hero" });
    const steps = [["ArrowRight", 6, 5], ["ArrowDown", 6, 6], ["ArrowLeft", 5, 6], ["ArrowUp", 5, 5]];
    for (const [key, x, y] of steps) {
      await page.keyboard.press(key, { delay: 40 });
      await waitTokenCell(page, T.Hero, x, y);
      await settle(page);
    }
    // On screen: Right is down-right (+x), Down is down-left (+y).
    const origin = await cellPoint(page, 5, 5);
    const right = await cellPoint(page, 6, 5);
    const down = await cellPoint(page, 5, 6);
    assert.ok(right.x > origin.x && right.y > origin.y && down.x < origin.x && down.y > origin.y);
    assert.equal((await tokenData(page, T.Hero)).rotation, 270, "omnidirectional idle faces front");

    // Against a wall the Token turns but stays: (5, 2) is the top row of the room.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 600, y: 200 }, { animate: false }), T.Hero);
    await settle(page);
    await page.keyboard.press("ArrowUp", { delay: 40 });
    await page.waitForTimeout(500);
    const data = await tokenData(page, T.Hero);
    assert.deepEqual([data.x, data.y], [600, 200]);
    assert.equal(data.rotation, 180, "blocked steps still turn toward the wall");
    await shot(page, "06-arrow-keys");
  });

  await run("7. selection is Foundry's; double-click opens the actor sheet, right-click the token sheet", async () => {
    await reset();
    await click(page, await cellPoint(page, 5, 5, 16));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Hero"]);
    assert.equal((await tokenData(page, T.Hero)).controlled, true);
    await settle(page);
    await shot(page, "07-hero-selected");
    // Another Token replaces the selection; Shift adds to it.
    await page.waitForTimeout(500);
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.waitForFunction(() => canvas.tokens.controlled[0]?.document.name === "Goblin");
    assert.deepEqual(await controlled(page), ["Goblin"]);
    await page.waitForTimeout(500);
    await holdFromToolbar("Shift");
    try {
      await click(page, await cellPoint(page, 5, 5, 16));
    } finally {
      await page.keyboard.up("Shift");
    }
    await page.waitForFunction(() => canvas.tokens.controlled.length === 2);
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"], "unfocused Shift-click adds to the selection");
    // A click on the empty floor releases.
    await click(page, await cellPoint(page, 6, 3));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 0);
    assert.equal((await stageState(page)).stats.mode, "full");

    // Double-click: the Actor's sheet.
    await page.waitForTimeout(500);
    const hero = await cellPoint(page, 5, 5, 16);
    await page.mouse.move(hero.x, hero.y);
    await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up();
    await page.waitForTimeout(140);
    await page.mouse.down(); await page.waitForTimeout(50); await page.mouse.up();
    await page.waitForSelector(".isomap-test-actor .actor-name");
    assert.equal(await page.textContent(".isomap-test-actor .actor-name"), "Hero");
    await page.waitForTimeout(300);
    await shot(page, "07-double-click-actor-sheet");
    await page.evaluate(() => { for (const a of foundry.applications.instances.values()) if (a.document?.documentName === "Actor") a.close({ animate: false }); });

    // Right-click: opens the simplified Token HUD (not TokenConfig directly); its Config button opens TokenConfig.
    await click(page, await cellPoint(page, 3, 6, 16), { button: "right" });
    await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Goblin}"]:not([hidden])`);
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false, "HUD opens instead of config");
    await page.click('.isomap-token-hud button[data-action="config"]');
    await page.waitForSelector(".token-config");
    assert.equal(await page.evaluate(() => document.querySelector(".isomap-token-hud")?.hidden), true, "HUD closes on config");
    const config = await page.evaluate(() => [...foundry.applications.instances.values()]
      .filter(a => a.document?.documentName === "Token").map(a => a.document.name));
    assert.deepEqual(config, ["Goblin"]);
    await page.waitForTimeout(300);
    await shot(page, "07-right-click-token-sheet");
  });

  await run("8. cursor-anchored wheel zoom; only right and middle drags pan", async () => {
    await reset();
    const before = (await stageState(page)).view;
    const cursor = await cellPoint(page, 5, 5);
    await page.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(250);
    await settle(page);
    const zoomed = (await stageState(page)).view;
    assert.ok(zoomed.zoom > before.zoom * 1.8, `zoomed in (${before.zoom} -> ${zoomed.zoom})`);
    const anchored = await cellPoint(page, 5, 5);
    assert.ok(Math.hypot(anchored.x - cursor.x, anchored.y - cursor.y) < 2,
      `the cell under the cursor stayed there (${JSON.stringify(anchored)} vs ${JSON.stringify(cursor)})`);
    await shot(page, "08-zoomed-at-cursor");

    // Drag with the right button pans: the map follows the pointer.
    const grab = await cellPoint(page, 6, 4);
    await drag(page, grab, { x: grab.x + 180, y: grab.y + 90 }, { button: "right" });
    await settle(page);
    const moved = await cellPoint(page, 6, 4);
    assert.ok(Math.abs(moved.x - grab.x - 180) < 40 && Math.abs(moved.y - grab.y - 90) < 30,
      `the grabbed cell followed the pointer (${JSON.stringify(moved)})`);
    await drag(page, moved, { x: moved.x - 120, y: moved.y - 60 }, { button: "middle" });
    await settle(page);
    const back = await cellPoint(page, 6, 4);
    assert.ok(back.x < moved.x - 80, "a middle drag pans too");
    await drag(page, back, { x: back.x + 120, y: back.y + 60 });
    await settle(page);
    assert.deepEqual(await cellPoint(page, 6, 4), back, "left drag selects without panning");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false);
    await shot(page, "08-panned");
    // Zoom out past the limit stops at the whole map.
    await page.mouse.move(720, 450);
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 240);
    await page.waitForTimeout(300);
    await settle(page);
    assert.ok(Math.abs((await stageState(page)).view.zoom - before.zoom) < 0.01);
  });

  await run("9a. the GM sees the whole map with nothing selected, and a token's sightlines when it is", async () => {
    await reset();
    let state = await stageState(page);
    assert.equal(state.stats.mode, "full");
    assert.deepEqual(state.stats.shown.sort(), Object.values(T).sort(), "every Token is shown");
    const full = await shot(page, "09-gm-nothing-selected");
    assert.ok(luma(await colorAt(full, 20, 4)) > 60, "the library is lit by its own lights");
    await click(page, await cellPoint(page, 5, 5, 16));
    await waitStats(page, "s => s.mode === 'sight'");
    await settle(page);
    state = await stageState(page);
    const sight = await shot(page, "09-gm-hero-selected");
    assert.ok(!state.stats.shown.includes(T.Scout));
    // The GM keeps a faint view of what the Token cannot see.
    const unseen = luma(await colorAt(sight, 20, 4));
    assert.ok(unseen < luma(await colorAt(full, 20, 4)) * 0.3 && unseen > 2, `what the Hero cannot see is dimmed (${unseen.toFixed(1)})`);
    assert.ok(luma(await colorAt(sight, 6, 6)) > 60, "what it sees is shown");
  });

  await run("9b. a player keeps an owned token selected and sees only its sightlines", async () => {
    await reset();
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.controlled === 1 && s.mode === 'sight'");
      await p.evaluate(async () => {
        for (const app of foundry.applications.instances.values()) if (app.hasFrame) await app.close({ animate: false });
      });
      await p.mouse.move(720, 860);
      await settle(p);
      let state = await stageState(p);
      assert.ok(await p.evaluate(() => !game.user.isGM));
      assert.equal(state.stats.mode, "sight");
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.ok(state.stats.shown.includes(T.Hero) && state.stats.shown.includes(T.Goblin));
      assert.ok(!state.stats.shown.includes(T.Scout), "the Scout is out of sight");
      const seeing = await shot(p, "09-player-hero-selected");
      const room = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(6, 6));
      const library = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(16, 10));
      assert.ok(luma(mean(seeing, room.x, room.y)) > 60, "their Token's room is shown");
      // What their Token cannot see leaves no trace, not even an outline: the library, the vault
      // and the hall are exactly the background.
      const shows = c => c[0] + c[1] + c[2] > 0;
      const traces = count(seeing, 900, 300, 1300, 740, shows) + count(seeing, 200, 440, 480, 740, shows);
      assert.equal(traces, 0, `${traces} pixels of the unseen rooms show to a player`);
      assert.deepEqual(mean(seeing, library.x, library.y), [0, 0, 0]);

      // Clicking empty floor or Shift-clicking their only token does not deselect it (map stays visible).
      const floor = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(6, 3));
      await click(p, floor);
      await settle(p);
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.equal((await stageState(p)).stats.mode, "sight");
      const hero = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(5, 5, 16));
      await p.keyboard.down("Shift");
      await click(p, hero);
      await p.keyboard.up("Shift");
      await settle(p);
      assert.deepEqual(await p.evaluate(() => canvas.tokens.controlled.map(t => t.document.name)), ["Hero"]);
      assert.equal((await stageState(p)).stats.mode, "sight");

      // Even an external releaseAll re-selects their owned token immediately.
      await p.evaluate(() => canvas.tokens.releaseAll());
      await p.waitForFunction(() => canvas.tokens.controlled.length === 1);
      await waitStats(p, "s => s.mode === 'sight'");
      await settle(p);
      await shot(p, "09-player-released");

      // The Goblin is not theirs: Foundry refuses control of it and Hero stays selected.
      const control = await p.evaluate(id => canvas.scene.tokens.get(id).object.control(), T.Goblin);
      assert.equal(control, false);
      assert.equal((await stageState(p)).stats.mode, "sight");

      // A player may open an unlocked door (the GM's client stores it) but not a locked one.
      await p.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
      await settle(p);
      const door = await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30));
      await altClick(p, door);
      await waitLibraryDoorFlag(p, "open");
      await waitStats(p, "s => s.doors.library === 'open'");
    } finally {
      await player.context.close();
    }
  });

  await run("10. walls in front of what a selected token sees are cut away", async () => {
    await reset();
    // The Hero stands against the room's front wall, which covers it on screen.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 700 }, { animate: false }), T.Hero);
    await settle(page);
    await zoomAt(5, 7, 6);
    const solid = await shot(page, "10-wall-solid");
    await select_("Hero");
    const cut = await shot(page, "10-wall-cut-away");
    const state = await stageState(page);
    assert.ok(state.stats.faded > 0, `pieces covering the selected Token fade (${state.stats.faded})`);
    // The wall face in front of the Hero's room shows the floor behind it now.
    const wall = await cellPoint(page, 4, 7.5, 40);
    const change = difference(solid, cut, wall.x - 30, wall.y - 30, wall.x + 30, wall.y + 30);
    assert.ok(change > 6, `the wall in front changed (${change.toFixed(1)})`);
    // The Hero itself is visible through it: its sprite's pixels are on screen.
    const hero = await cellPoint(page, 5, 7, 40);
    const heroChange = difference(solid, cut, hero.x - 20, hero.y - 40, hero.x + 20, hero.y + 40);
    assert.ok(heroChange > 6, `the covered Token shows through (${heroChange.toFixed(1)})`);
  });

  await run("10b. cutaway falls off with distance from the selected token", async () => {
    await reset();
    // The Hero in the hall's far corner: pillars two to four cells away, the front wall six.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await settle(page);
    await zoomAt(6.0, 18.0, 5);
    await select_("Hero");
    const cut = await shot(page, "10-cutaway-falloff");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", false));
    await page.waitForTimeout(300);
    await settle(page);
    const solid = await shot(page, "10-cutaway-off");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", true));
    const around = async (x, y, lift, w, h) => {
      const p = await cellPoint(page, x, y, lift);
      return difference(solid, cut, p.x - w, p.y - h, p.x + w, p.y + h);
    };
    const near = await around(5, 17, 45, 14, 30);
    const middle = await around(7, 19, 45, 14, 30);
    const far = await around(6.5, 21.5, 40, 60, 20);
    assert.ok(near > 12, `the pillar next to the Token is cut away (${near.toFixed(1)})`);
    assert.ok(middle < near * 0.6, `the pillar farther off less so (${middle.toFixed(1)} vs ${near.toFixed(1)})`);
    assert.ok(far < near * 0.15, `the wall six cells away stays solid (${far.toFixed(2)} vs ${near.toFixed(1)})`);
  });

  await run("11. a token hidden behind tiles is outlined", async () => {
    await reset();
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 700 }, { animate: false }), T.Goblin);
    await settle(page);
    await zoomAt(4, 7, 6);
    // GM, nothing selected: the Goblin behind the front wall would be invisible; its silhouette is not.
    let state = await stageState(page);
    assert.ok(state.stats.occluded >= 1, `occluded Tokens are marked (${state.stats.occluded})`);
    const image = await shot(page, "11-occluded-token-gm");
    const at = await cellPoint(page, 4, 7, 40);
    const red = count(image, at.x - 40, at.y - 70, at.x + 40, at.y + 50, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.ok(red > 40, `a silhouette in the Token's disposition color (${red} pixels)`);

    // Seen from a selected Token, too: the Hero sees the Goblin, the wall still covers it on screen.
    await select_("Hero");
    state = await stageState(page);
    assert.ok(state.stats.shown.includes(T.Goblin));
    await shot(page, "11-occluded-token-from-hero");
    // In the open, no silhouette.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 300, y: 300 }, { animate: false }), T.Goblin);
    await page.evaluate(() => canvas.tokens.releaseAll());
    await waitStats(page, "s => s.occluded === 0 && s.mode === 'full'");
  });

  await run("12. shadows have a penumbra instead of a hard edge", async () => {
    // The flame at (3, 15) and the pillar at (5, 17): across the pillar's shadow, a cell and a half behind it.
    await reset({ globalLight: true });
    await zoomAt(6.0, 18.0, 7);
    const albedo = await shot(page, "12-soft-shadow-albedo");
    await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": false }));
    await page.waitForTimeout(400);
    await waitStage(page, ids.iso);
    await page.mouse.move(720, 860);
    await settle(page);
    const lit = await shot(page, "12-soft-shadow");
    // The light factor (lit / unlit color) along a line across the shadow, every 0.03 cells.
    const factors = [];
    for (let t = -0.7; t <= 0.7; t += 0.02) {
      const p = await cellPoint(page, 6.0 + t * 0.707, 18.0 - t * 0.707);
      factors.push(luma(mean(lit, p.x, p.y, 2)) / Math.max(1, luma(mean(albedo, p.x, p.y, 2))));
    }
    const low = Math.min(...factors), high = Math.max(...factors);
    assert.ok(low < high * 0.6, `the pillar casts a shadow (${low.toFixed(2)} .. ${high.toFixed(2)})`);
    const between = factors.filter(f => f > low + (high - low) * 0.25 && f < low + (high - low) * 0.75).length;
    assert.ok(between >= 8, `its edge is a gradient (${between} of ${factors.length} samples are half lit)`);
    // The same for sightlines: the edge of what a Token sees past the pillar.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await settle(page);
    await select_("Hero");
    await shot(page, "12-soft-sightline");
  });

  await run("13. Scene configuration takes a bundle; the Scene fits its map; actors drop onto cells", async () => {
    await reset();
    // A new Scene with Foundry's default size, given the bundle through the configuration form.
    const fresh = await page.evaluate(async () => (await Scene.create({ name: "Fresh", padding: 0,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100 } })).id);
    await page.evaluate(id => game.scenes.get(id).sheet.render(true), fresh);
    const picker = '.scene-config file-picker[name$="background.src"]';
    await page.waitForSelector(picker, { state: "attached" });
    const form = await page.evaluate(sel => {
      const group = document.querySelector(sel).closest(".form-group");
      return { hint: group.querySelector(".isomap-hint")?.textContent ?? "", browse: !!group.querySelector(".isomap-browse") };
    }, picker);
    assert.match(form.hint, /\.isomap\.webp map bundle/);
    assert.equal(form.browse, true);
    // A typed .isomap.webp path becomes a bundle source.
    await page.evaluate(([sel, path]) => {
      const el = document.querySelector(sel);
      el.value = path;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, [picker, BUNDLE]);
    assert.equal(await page.evaluate(sel => document.querySelector(sel).value, picker), `#${BUNDLE}`);
    await shot(page, "13-scene-config-bundle");
    await page.click('.scene-config button[type="submit"]');
    await page.waitForFunction(([id, src]) => game.scenes.get(id).firstLevel?.background?.src === src, [fresh, `#${BUNDLE}`]);
    // Viewed, it takes the size of its map.
    await page.evaluate(id => game.scenes.get(id).view(), fresh);
    await page.waitForFunction(id => game.scenes.get(id).width === 2400 && game.scenes.get(id).height === 2400, fresh,
      { timeout: 30000 });
    await waitStage(page, fresh);
    assert.ok((await notifications(page)).some(n => /now measures 24 × 24 grid spaces/.test(n)));

    // An Actor dragged from the sidebar onto the map becomes a Token on the cell under the pointer.
    const target = await cellPoint(page, 4, 4);
    await page.evaluate(([actor, x, y]) => {
      const data = new DataTransfer();
      data.setData("text/plain", JSON.stringify({ type: "Actor", uuid: `Actor.${actor}` }));
      const stage = document.getElementById("isomap-stage");
      stage.dispatchEvent(new DragEvent("drop", { clientX: x, clientY: y, dataTransfer: data, bubbles: true, cancelable: true }));
    }, [ids.goblin, target.x, target.y]);
    await page.waitForFunction(() => canvas.scene.tokens.size === 1, null, { timeout: 10000 });
    const dropped = await page.evaluate(() => { const t = canvas.scene.tokens.contents[0]; return [t.name, t.x, t.y]; });
    assert.deepEqual(dropped, ["Goblin", 400, 400]);
    await waitStats(page, "s => s.shown.length === 1");
    await settle(page);
    await shot(page, "13-dropped-actor");
    await page.evaluate(async ([iso, fresh]) => {
      await game.scenes.get(iso).view();
      await game.scenes.get(fresh).delete();
    }, [ids.iso, fresh]);
    await waitStage(page, ids.iso);
  });

  await run("14. explored ground stays dimly visible once out of sight; tokens on it do not", async () => {
    await reset({ fog: true });
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
    // The Hero looks around the shrine.
    await select_("Hero");
    await waitStats(page, "s => s.explored > 0");
    const seeing = await shot(page, "14-exploring");
    const seen = luma(await colorAt(seeing, 4, 3));
    let state = await stageState(page);
    assert.ok(state.stats.shown.includes(T.Goblin), "the Goblin in the shrine is seen");
    // Then it is in the hall: the shrine is out of sight, and remembered.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 1600 }, { animate: false }), T.Hero);
    await waitStats(page, "s => s.exploredSaved");
    await settle(page);
    const after = await shot(page, "14-explored-remembered");
    const remembered = luma(await colorAt(after, 4, 3));
    const never = luma(await colorAt(after, 16, 10));
    assert.ok(remembered > never * 2 + 4, `explored ground shows (${remembered.toFixed(1)} against ${never.toFixed(1)} unexplored)`);
    assert.ok(remembered < seen * 0.6, `dimmer than when it is seen (${remembered.toFixed(1)} against ${seen.toFixed(1)})`);
    state = await stageState(page);
    assert.ok(!state.stats.shown.includes(T.Goblin), "the Goblin there is not");
    const explored = state.stats.explored;

    // It is stored in the user's FogExploration of the Scene, and is there after a reload.
    await page.waitForFunction(() => game.collections.get("FogExploration").some(d =>
      (d.scene?.id ?? d.scene) === canvas.scene.id && d.flags["foundry-isomap"]?.explored?.startsWith("isomap-explored 1 ")),
      null, { timeout: 10000 });
    await page.reload();
    await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60000 });
    await waitStage(page, ids.iso);
    await select_("Hero");
    await waitStats(page, `s => s.explored >= ${explored}`);
    await page.mouse.move(720, 860);
    await settle(page);
    const reloaded = await shot(page, "14-explored-after-reload");
    const again = luma(await colorAt(reloaded, 4, 3));
    assert.ok(Math.abs(again - remembered) < 4, `the same after a reload (${again.toFixed(1)} against ${remembered.toFixed(1)})`);

    // Foundry's "Reset Fog" toolbar button forgets it after confirmation.
    await page.click('#scene-controls button.tool[data-tool="resetFog"]');
    await page.waitForSelector('dialog.application button[data-action="yes"]', { timeout: 5000 });
    await page.click('dialog.application button[data-action="yes"]');
    await waitStats(page, `s => s.explored < ${explored}`);
    await settle(page);
    const forgotten = await shot(page, "14-explored-reset");
    const gone = luma(await colorAt(forgotten, 4, 3));
    assert.ok(gone < remembered * 0.5, `forgotten after a fog reset (${gone.toFixed(1)} against ${remembered.toFixed(1)})`);
  });


  await run("15. a right-button drag pans without touching the selection, even from a token", async () => {
    await reset({ select: "Hero" });
    await zoomAt(5, 5, 4);
    const before = (await stageState(page)).view;
    // From the selected Token itself, past the click slop.
    const from = await cellPoint(page, 5, 5, 16);
    await drag(page, from, { x: from.x + 160, y: from.y + 60 }, { button: "right", hold: async () => {
      await waitStats(page, "s => s.gesture === 2");
    } });
    await settle(page);
    const after = (await stageState(page)).view;
    assert.ok(Math.hypot(after.camX - before.camX, after.camY - before.camY) > 100, "the map moved");
    assert.deepEqual(await controlled(page), ["Hero"], "the Token stays selected");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false, "no sheet opened");
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [500, 500]);
    // From the empty floor too; and the middle button pans the same way.
    const floor = await cellPoint(page, 7, 3);
    await drag(page, floor, { x: floor.x - 120, y: floor.y - 40 }, { button: "middle" });
    await settle(page);
    assert.ok((await stageState(page)).view.camX > after.camX + 60);
    assert.deepEqual(await controlled(page), ["Hero"]);
    await shot(page, "15-right-drag-pan-keeps-selection");
  });

  await run("16. Shift-click toggles a token; a keyboard step moves every selected token", async () => {
    await reset({ select: "Hero" });
    await page.keyboard.down("Shift");
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 2);
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);
    // Shift-click on a selected Token releases it (and two Shift-clicks open no sheet).
    await page.waitForTimeout(500);
    await click(page, await cellPoint(page, 3, 6, 16));
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Hero"]);
    assert.equal(await page.evaluate(() => !!document.querySelector(".isomap-test-actor")), false);
    // Both selected: a single step preserves their relative positions.
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: false }), T.Goblin);
    await waitStats(page, "s => s.controlled === 2");
    const chatBefore = await page.evaluate(() => game.messages.size);
    await page.keyboard.press("ArrowRight");
    await waitTokenCell(page, T.Hero, 6, 5);
    await waitTokenCell(page, T.Goblin, 4, 6);
    await page.waitForFunction(({ h, g }) =>
      (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) > 0
      && (canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0) > 0, { h: T.Hero, g: T.Goblin });
    await settle(page);
    // No chat spam; both tokens carry their floating movement tallies.
    assert.equal(await page.evaluate(() => game.messages.size), chatBefore, "stepping a group posts no chat message");
    const movedAfterRight = await page.evaluate(({ h, g }) => [
      canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0,
      canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0,
    ], { h: T.Hero, g: T.Goblin });
    assert.deepEqual(movedAfterRight, [5, 5], "each Token charged one straight step");
    await zoomAt(5, 5, 6);
    await shot(page, "16-step-selection");
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);

    // Move only Hero a second step before testing each independent reset.
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
    await waitStats(page, "s => s.controlled === 1");
    await page.keyboard.press("ArrowRight", { delay: 40 });
    await waitTokenCell(page, T.Hero, 7, 5);
    await page.waitForFunction(({ h, prev }) =>
      (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) > prev, { h: T.Hero, prev: movedAfterRight[0] });
    await settle(page);
    // Click directly on Hero's floating tally pill to reset Hero while keeping Goblin's tally.
    const top = await cellPoint(page, 7, 5, 72);
    const pill = { x: top.x, y: top.y - 14 };
    await page.mouse.move(pill.x, pill.y);
    await waitStats(page, `s => s.hoverTally === '${T.Hero}'`);
    await click(page, pill);
    await page.waitForFunction(h => (canvas.scene.tokens.get(h)?.flags["foundry-isomap"]?.moved ?? 0) === 0, T.Hero);
    assert.equal(await page.evaluate(g => canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0, T.Goblin), movedAfterRight[1]);
    // Toolbar Reset Movement clears remaining tallies when GM has none with a tally selected.
    await page.click('#scene-controls button.tool[data-tool="resetMovement"]');
    await page.waitForFunction(g => (canvas.scene.tokens.get(g)?.flags["foundry-isomap"]?.moved ?? 0) === 0, T.Goblin);
  });

  await run("17. selected tokens stand on a ring; a wall that is not cut away shows them as a silhouette", async () => {
    await reset();
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 700 }, { animate: false }), T.Goblin);
    await settle(page);
    await zoomAt(4, 7, 6);
    const ring = async image => {
      const p = await cellPoint(page, 4, 7);
      return count(image, p.x - 70, p.y - 30, p.x + 70, p.y + 30, c => c[0] > 180 && c[1] > 140 && c[2] < c[1] * 0.75);
    };
    const plain = await shot(page, "17-goblin-not-selected");
    await select_("Goblin");
    const selected = await shot(page, "17-goblin-selected-ring");
    assert.ok(await ring(selected) > (await ring(plain)) + 30, "a ring under the selected Token");
    // Cutaway off: the wall in front stays solid, and the selected Goblin behind it is outlined.
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", false));
    await waitStats(page, "s => s.faded === 0");
    await settle(page);
    const state = await stageState(page);
    assert.ok(state.stats.occluded >= 1, `the selected Token behind the wall is marked (${state.stats.occluded})`);
    const image = await shot(page, "17-selected-silhouette-cutaway-off");
    const at = await cellPoint(page, 4, 7, 40);
    const red = count(image, at.x - 40, at.y - 70, at.x + 40, at.y + 50, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.ok(red > 40, `a silhouette in the Token's disposition color (${red} pixels)`);
    // Only where the wall hides it: none of the silhouette's color above the wall's top.
    const above = count(image, at.x - 40, at.y - 160, at.x + 40, at.y - 90, c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
    assert.equal(above, 0, "no silhouette outside the wall");
    await page.evaluate(() => game.settings.set("foundry-isomap", "cutaway", true));
  });

  await run("18. the Ruler measures in grid units, a right click clears it, switching tools clears it", async () => {
    await reset({ select: "Hero" });
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "ruler" }));
    await waitStats(page, "s => s.tool === 'ruler'");
    // Measuring from a Token measures; it does not move or select the Token. The measurement stays.
    await drag(page, await cellPoint(page, 5, 5), await cellPoint(page, 5, 8));
    await waitStats(page, "s => s.path === '15 ft'");
    await page.waitForTimeout(300);
    assert.equal((await stageState(page)).stats.path, "15 ft");
    await shot(page, "18-ruler-from-token");
    // A right click clears it (and opens no sheet).
    await click(page, await cellPoint(page, 5, 5, 16), { button: "right" });
    await waitStats(page, "s => s.path === '' && s.pathPoints === 0");
    assert.equal(await page.evaluate(() => !!document.querySelector(".token-config")), false);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [500, 500]);
    // A measurement left on the map goes away with the tool.
    await drag(page, await cellPoint(page, 4, 6), await cellPoint(page, 7, 6));
    await waitStats(page, "s => s.path === '15 ft'");
    await page.evaluate(() => ui.controls.activate({ control: "tokens", tool: "select" }));
    await waitStats(page, "s => s.tool === 'select' && s.path === ''");
    // The tools that work, and the one that shows the whole map; no Target tool.
    const tools = await page.evaluate(() => Object.keys(ui.controls.controls.tokens.tools));
    assert.ok(!tools.includes("target") && tools.includes("isomapFit") && tools.includes("resetMovement")
      && tools.includes("resetFog") && tools.includes("templateCircle") && tools.includes("templateCone")
      && tools.includes("templateLine") && tools.includes("clearTemplates"), tools.join(", "));
    await zoomAt(5, 5, 6);
    const zoomed = (await stageState(page)).view.zoom;
    await page.click('#scene-controls button.tool[data-tool="isomapFit"]');
    await waitStats(page, `(s, v) => v.zoom < ${zoomed} * 0.5`);
  });

  await run("19. players cannot open doors or move tokens while the game is paused", async () => {
    await reset();
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await p.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Hero);
      await waitStats(p, "s => s.mode === 'sight'");
      await settle(p);
      await page.evaluate(() => game.togglePause(true, { broadcast: true }));
      await p.waitForFunction(() => game.paused);
      await p.evaluate(() => ui.notifications.clear());
      await altClick(p, await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30)));
      await p.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => /paused/i.test(n.textContent)));
      // A request sent anyway (from an older client, say) is refused by the Gamemaster's client.
      await p.evaluate(sceneId => game.socket.emit("module.foundry-isomap",
        { action: "door", scene: sceneId, id: "library", state: "open", user: game.user.id }), ids.iso);
      await p.keyboard.press("ArrowRight", { delay: 40 });
      await p.waitForTimeout(800);
      assert.equal((await libraryDoorFlag(page)) ?? "closed", "closed");
      assert.equal(await page.evaluate(() => canvas.scene.flags["foundry-isomap"]?.doors?.library ?? "closed"), "closed");
      assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [900, 1000]);
      await shot(p, "19-paused-door-refused");
      // Running again, the same click opens it.
      await page.evaluate(() => game.togglePause(false, { broadcast: true }));
      await p.waitForFunction(() => !game.paused);
      await altClick(p, await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.cellToClient(10.5, 10, 30)));
      await waitLibraryDoorFlag(page, "open");
    } finally {
      await player.context.close();
      await page.evaluate(() => game.paused && game.togglePause(false, { broadcast: true }));
    }
  });

  await run("20. numpad diagonals step along the map's axes; the movement keys can be rebound", async () => {
    await reset({ select: "Hero" });
    await page.keyboard.press("Numpad3", { delay: 40 });
    await waitTokenCell(page, T.Hero, 6, 6);
    await settle(page);
    await page.keyboard.press("Numpad7", { delay: 40 });
    await waitTokenCell(page, T.Hero, 5, 5);
    const bindings = await page.evaluate(() => ["moveUp", "moveUpLeft", "moveDownRight", "fitView"].map(name => {
      const action = game.keybindings.actions.get(`foundry-isomap.${name}`);
      return [name, action.editable.map(b => b.key).join(","), action.uneditable.length];
    }));
    assert.deepEqual(bindings, [["moveUp", "ArrowUp,KeyW,Numpad8", 0], ["moveUpLeft", "Numpad7", 0],
      ["moveDownRight", "Numpad3", 0], ["fitView", "Digit0,Home", 0]]);
    // Through a diagonal gap between two walls' ends there is no step: (10, 9) -> (11, 10) crosses
    // the library's wall beside its door.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1000, y: 900 }, { animate: false }), T.Hero);
    await settle(page);
    await page.keyboard.press("Numpad3", { delay: 40 });
    await page.waitForTimeout(600);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [1000, 900]);
  });

  await run("21. sprites are lit in linear light, and partial coverage counts once", async () => {
    // A bundle of two tiles: red at half coverage, and opaque sRGB gray 128.
    publish(dataPath, "isomap-tests/linear.zip", mapBundle({
      name: "Linear light", cols: 3, rows: 1,
      tiles: { red: diamond([255, 0, 0, 128]), gray: diamond([128, 128, 128, 255]) },
      floor: [{ tile: "red", x: 0, y: 0 }, { tile: "gray", x: 2, y: 0 }],
    }));
    const scene = await page.evaluate(async () => (await Scene.create({ name: "Linear", padding: 0, tokenVision: true,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 0, globalLight: { enabled: true } },
      levels: [{ name: "Ground", background: { src: "#isomap-tests/linear.zip" } }] })).id);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      // Global light (1.0): the half-covered red over the black ground is 128, not 64.
      let image = await shot(page, "21-linear-light-white");
      const red = await colorAt(image, 0, 0, 0, 2);
      assert.ok(Math.abs(red[0] - 128) <= 2 && red[1] < 3, `half-covered red under white light (${red.map(Math.round)})`);
      // Light 0.5 (linear): darkness d with 1 - 0.9 d = 0.5^(1/2.2) leaves the red channel 0.5. Gray
      // 128 (linear 0.216) lit by 0.5 is linear 0.108: 92 or 93 encoded (not 64).
      const darkness = (1 - Math.pow(0.5, 1 / 2.2)) / 0.9;
      await page.evaluate(d => canvas.scene.update({ "environment.globalLight.enabled": false,
        "environment.darknessLevel": d }), darkness);
      await waitStats(page, "s => s.settled");
      await page.waitForTimeout(300);
      await settle(page);
      image = await shot(page, "21-linear-light-half");
      const gray = await colorAt(image, 2, 0, 0, 2);
      assert.ok(gray[0] >= 91 && gray[0] <= 94, `gray 128 under linear light 0.5 (${gray.map(Math.round)})`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  await run("22. a 200 x 200 map draws every one of its 40,000 floor tiles", async () => {
    const floor = [];
    for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) floor.push({ tile: (x + y) % 2 ? "a" : "b", x, y });
    publish(dataPath, "isomap-tests/huge.zip", mapBundle({
      name: "Huge", cols: 200, rows: 200, floor,
      tiles: { a: diamond([150, 120, 90, 255]), b: diamond([110, 100, 95, 255]) },
    }));
    const scene = await page.evaluate(async () => (await Scene.create({ name: "Huge", padding: 0, tokenVision: true,
      width: 20000, height: 20000, grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 0, globalLight: { enabled: true } },
      levels: [{ name: "Ground", background: { src: "#isomap-tests/huge.zip" } }] })).id);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      const state = await stageState(page);
      assert.deepEqual([state.map.cols, state.map.rows], [200, 200]);
      assert.ok(state.stats.quads >= 40000, `every tile is drawn (${state.stats.quads} quads)`);
      const image = await shot(page, "22-huge-map");
      // Both far corners of the diamond are drawn.
      const left = await colorAt(image, 0, 199, 0, 1);
      const right = await colorAt(image, 199, 0, 0, 1);
      assert.ok(luma(left) > 30 && luma(right) > 30, `the far corners show (${left.map(Math.round)} / ${right.map(Math.round)})`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  /** The explored record stored in the Gamemaster's FogExploration of the isometric Scene ("" for none). */
  const storedRecord = () => page.evaluate(({ sceneId, MODULE_ID }) => {
    const docs = game.collections.get("FogExploration").filter(d => ((d.user?.id ?? d.user) === game.user.id)
      && ((d.scene?.id ?? d.scene) === sceneId) && d.flags[MODULE_ID]?.explored);
    docs.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
    return docs[0]?.flags[MODULE_ID].explored ?? "";
  }, { sceneId: ids.iso, MODULE_ID });

  /** The explored cells of a record, as a set of texel indices. */
  const explored = record => {
    const parts = record.split(" ").slice(4).map(Number);
    const cells = new Set();
    let at = 0;
    parts.forEach((run, k) => {
      if (k % 2) for (let i = 0; i < run; i++) cells.add(at + i);
      at += run;
    });
    return cells;
  };

  await run("23. a slow read of the stored exploration loses nothing explored meanwhile", async () => {
    await reset({ fog: true });
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
    // The Hero explores the shrine, and it is stored.
    await select_("Hero");
    await waitStats(page, "s => s.explored > 0 && s.exploredSaved");
    const shrine = explored(await storedRecord());
    assert.equal(shrine.size, (await stageState(page)).stats.explored);

    // Back on the map, Foundry is slow to give the module the stored record; the Hero is in the
    // hall meanwhile, and explores it.
    await viewScene(page, ids.plain);
    await page.evaluate(({ iso, hero }) => game.scenes.get(iso).tokens.get(hero).update({ x: 400, y: 1600 },
      { animate: false }), { iso: ids.iso, hero: T.Hero });
    await page.evaluate(() => {
      const cls = foundry.documents.FogExploration.implementation;
      const load = cls.load;
      const held = new Promise(resolve => { globalThis.isomapReleaseFog = resolve; });
      // Only the module's read (Foundry's own canvas asks without a Scene).
      cls.load = async function (query, ...rest) {
        if (query?.scene) await held;
        return load.call(this, query, ...rest);
      };
      globalThis.isomapRestoreFog = () => { cls.load = load; };
    });
    try {
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await select_("Hero");
      await waitStats(page, "s => s.explored > 0");
      const hall = (await stageState(page)).stats.explored;
      // Nothing is stored before the stored record is in: it would replace it.
      await page.waitForTimeout(2600);
      assert.equal((await stageState(page)).stats.exploredSaved, false);
      assert.equal(explored(await storedRecord()).size, shrine.size, "the stored record is untouched");
      await page.evaluate(() => globalThis.isomapReleaseFog());
      await waitStats(page, `s => s.explored > ${Math.max(hall, shrine.size)} && s.exploredSaved`);
    } finally {
      await page.evaluate(() => { globalThis.isomapReleaseFog?.(); globalThis.isomapRestoreFog?.(); });
    }
    // Both rooms, in memory and in Foundry.
    const union = (await stageState(page)).stats.explored;
    const stored = explored(await storedRecord());
    assert.equal(stored.size, union);
    assert.ok([...shrine].every(c => stored.has(c)), "the shrine is still stored");
    await page.evaluate(() => canvas.tokens.releaseAll());
    await page.evaluate(() => canvas.fog.reset());
    await waitStats(page, "s => s.explored === 0");
  });

  await run("24. a WebGL2 context lost while the renderer builds its pipelines comes back", async () => {
    await reset();
    await viewScene(page, ids.plain);
    // The first shader the map's renderer makes loses the context; it is restored 50 ms later.
    await page.evaluate(() => {
      const create = WebGL2RenderingContext.prototype.createShader;
      globalThis.isomapLoss = { armed: true, lost: false, restored: false };
      WebGL2RenderingContext.prototype.createShader = function (...args) {
        const loss = globalThis.isomapLoss;
        const stage = game.modules.get("foundry-isomap").api.stage;
        if (loss.armed && this.canvas.closest?.("#isomap-stage") && stage?.state.phase.state === "ready") {
          loss.armed = false;
          const extension = this.getExtension("WEBGL_lose_context");
          this.canvas.addEventListener("webglcontextrestored", () => { loss.restored = true; }, { once: true });
          extension.loseContext();
          loss.lost = this.isContextLost();
          setTimeout(() => extension.restoreContext(), 50);
        }
        return create.apply(this, args);
      };
      globalThis.isomapRestoreShader = () => { WebGL2RenderingContext.prototype.createShader = create; };
    });
    try {
      await viewScene(page, ids.iso);
      await page.waitForFunction(() => globalThis.isomapLoss.restored, null, { timeout: 20000 });
      await waitStage(page, ids.iso);
    } finally {
      await page.evaluate(() => globalThis.isomapRestoreShader());
    }
    const state = await stageState(page);
    assert.deepEqual(await page.evaluate(() => globalThis.isomapLoss), { armed: false, lost: true, restored: true });
    assert.equal(state.phase.state, "ready");
    await page.mouse.move(720, 860);
    await settle(page);
    const image = await page.screenshot().then(decodeShot);
    const lit = count(image, 200, 150, 1300, 760, c => luma(c) > 40);
    assert.ok(lit > 60000, `the map is drawn again (${lit} lit pixels)`);
  });

  await run("25. a burrowed token sees nothing, as Foundry blinds it", async () => {
    await reset({ fog: true });
    // Burrowed before the player comes (Foundry selects their only Token as it draws the Scene).
    let effect = await page.evaluate(async id => (await game.actors.get(id).createEmbeddedDocuments("ActiveEffect",
      [{ name: "Burrowed", img: "icons/svg/mole.svg", statuses: [CONFIG.specialStatusEffects.BURROW] }]))[0].id, ids.hero);
    await page.evaluate(() => canvas.fog.reset());
    let player = null;
    try {
      player = await join(browser, "Player One");
      const p = player.page;
      await waitStage(p, ids.iso);
      await p.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
      await waitStats(p, "s => s.controlled === 1 && s.viewers === 0 && s.mode === 'blank'");
      // What Foundry has: a blinded vision source. Nothing shows, nothing is explored.
      assert.equal(await p.evaluate(id => canvas.scene.tokens.get(id).object.vision?.isBlinded ?? true, T.Hero), true);
      await p.waitForTimeout(600);
      assert.equal((await stageState(p)).stats.explored, 0);
      // Out of the ground again: its sightlines.
      await page.evaluate(([actor, id]) => game.actors.get(actor).deleteEmbeddedDocuments("ActiveEffect", [id]),
        [ids.hero, effect]);
      effect = null;
      await waitStats(p, "s => s.viewers === 1 && s.mode === 'sight' && s.explored > 0");
    } finally {
      if (effect) await page.evaluate(([actor, id]) => game.actors.get(actor).deleteEmbeddedDocuments("ActiveEffect", [id]),
        [ids.hero, effect]);
      await player?.context.close();
      await page.evaluate(() => canvas.fog.reset());
    }
  });

  await run("26. a map that needs more than 16 vertex buffers draws all its pieces and its tokens", async () => {
    // Two floor layers and three layers of corner pieces (two quads each) on 200 x 200 cells: 320,000 quads.
    const ground = [], upright = [];
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        ground.push({ tile: "a", x, y });
        upright.push({ tile: "c", x, y, kind: "corner-s" });
      }
    }
    publish(dataPath, "isomap-tests/dense.zip", mapBundle({
      name: "Dense", cols: 200, rows: 200, floor: ground,
      tiles: { a: diamond([150, 120, 90, 255]), c: diamond([120, 110, 100, 30]) },
      layers: [{ name: "rugs", kind: "ground", elevation: 0, tiles: ground },
        ...[1, 2, 3].map(n => ({ name: `corners ${n}`, kind: "upright", elevation: 0, tiles: upright }))],
    }));
    const scene = await page.evaluate(async goblin => {
      const s = await Scene.create({ name: "Dense", padding: 0, tokenVision: true, width: 20000, height: 20000,
        grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
        environment: { darknessLevel: 0, globalLight: { enabled: true } },
        levels: [{ name: "Ground", background: { src: "#isomap-tests/dense.zip" } }] });
      // A big hostile Token at the far corner: drawn after every floor and nearly every piece.
      const level = s.levels.contents[0].id;
      const actor = game.actors.get(goblin);
      await s.createEmbeddedDocuments("Token", [{ ...(await actor.getTokenDocument({ x: 18600, y: 18600 })).toObject(),
        x: 18600, y: 18600, width: 12, height: 12, level, sight: { enabled: false } }]);
      return s.id;
    }, ids.goblin);
    try {
      await viewScene(page, scene);
      await waitStage(page, scene);
      await page.mouse.move(720, 860);
      await settle(page);
      const state = await stageState(page);
      assert.ok(state.stats.quads >= 320000, `every quad is drawn (${state.stats.quads})`);
      assert.equal(state.stats.shown.length, 1);
      const image = await page.screenshot().then(decodeShot);
      const at = await cellPoint(page, 192, 192, 40);
      const red = count(image, at.x - 60, at.y - 80, at.x + 60, at.y + 40,
        c => c[0] > 120 && c[0] > c[1] * 1.6 && c[0] > c[2] * 1.6);
      assert.ok(red > 30, `the Token at the far corner is drawn (${red} pixels)`);
    } finally {
      await viewScene(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), scene);
      await waitStage(page, ids.iso);
    }
  });

  /** Switches Foundry's `core.gridDiagonals` rule live on the active Scene and waits for stage ready. */
  async function setDiagonalRule(rule) {
    await page.evaluate(async ({ rule, isoId }) => {
      await game.settings.set("core", "gridDiagonals", rule);
      const scene = game.scenes.get(isoId);
      scene.reset();
      await canvas.draw();
    }, { rule, isoId: ids.iso });
    await waitStage(page, ids.iso);
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await page.waitForTimeout(100);
    await settle(page);
  }

  await run("27. true diagonal movement, Foundry diagonal rules (ILLEGAL, ALTERNATING_1/2), and keyboard chord", async () => {
    await reset({ select: "Hero" });
    try {
      // Open-floor smooth diagonal in EQUIDISTANT: (5,5) -> (7,7) collapses to 2 direct waypoints (10 ft).
      let dragStats = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 7), { hold: async () => {
        await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
        dragStats = (await stageState(page)).stats;
      } });
      assert.equal(dragStats.pathPoints, 2, `smooth open diagonal has 2 waypoints (${dragStats.pathPoints})`);
      assert.equal(dragStats.path, "10 ft");
      await waitTokenCell(page, T.Hero, 7, 7);
      await settle(page);

      // Single interior prop corner relaxation: (4,5) is a solid lectern; diagonal (5,5) -> (4,6) passes because (5,6) is walkable.
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
      await settle(page);
      let propCorner = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 4, 6), { hold: async () => {
        await waitStats(page, "s => s.pathPoints >= 2");
        propCorner = (await stageState(page)).stats;
      } });
      assert.equal(propCorner.pathOk, true, "diagonal past a single interior prop corner is allowed");
      await waitTokenCell(page, T.Hero, 4, 6);
      await settle(page);

      // Keyboard two-key diagonal chord (ArrowRight + ArrowDown within 100 ms) steps diagonally in one move.
      await page.evaluate(async ({ id, MODULE_ID }) => {
        await canvas.scene.tokens.get(id).update({
          x: 500, y: 500, rotation: 0, "light.angle": 90,
          [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion(),
        }, { animate: false });
      }, { id: T.Hero, MODULE_ID });
      await settle(page);
      await page.keyboard.down("ArrowRight");
      await page.waitForTimeout(30);
      await page.keyboard.down("ArrowDown");
      await page.waitForTimeout(120);
      await page.keyboard.up("ArrowDown");
      await page.keyboard.up("ArrowRight");
      await waitTokenCell(page, T.Hero, 6, 6);
      await settle(page);
      const chordData = await tokenData(page, T.Hero);
      assert.equal(chordData.moved, 5, `single diagonal chord step costs 5 ft (${chordData.moved})`);
      assert.equal(chordData.rotation, 315, `diagonal (+1,+1) faces 315° (${chordData.rotation})`);

      // GRID_DIAGONALS.ILLEGAL: open diagonal (5,5) -> (7,7) must NOT smooth into a diagonal; orthogonal only = 20 ft.
      await setDiagonalRule(6); // CONST.GRID_DIAGONALS.ILLEGAL
      await select_("Hero");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
      await settle(page);
      let illegalStats = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 7), { hold: async () => {
        await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
        illegalStats = (await stageState(page)).stats;
      } });
      assert.ok(illegalStats.pathPoints > 2, `ILLEGAL forbids diagonal smoothing (${illegalStats.pathPoints} points)`);
      assert.equal(illegalStats.path, "20 ft", `ILLEGAL measures 4 orthogonal steps = 20 ft (${illegalStats.path})`);
      await waitTokenCell(page, T.Hero, 7, 7);
      await settle(page);
      // Numpad diagonal blocked under ILLEGAL.
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
      await settle(page);
      await page.keyboard.press("Numpad3", { delay: 40 });
      await page.waitForTimeout(400);
      const stayed = await tokenData(page, T.Hero);
      assert.deepEqual([stayed.x, stayed.y], [500, 500], "Numpad diagonal blocked under ILLEGAL");

      // GRID_DIAGONALS.ALTERNATING_1 (5-10-5): 2 diagonals (5,5)->(7,7) = 15 ft; mixed (4,6)->(7,5) = 15 ft.
      await setDiagonalRule(4); // ALTERNATING_1
      await select_("Hero");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
      await settle(page);
      let alt1 = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 7), { hold: async () => {
        await waitStats(page, "s => s.path !== '' && s.pathOk");
        alt1 = (await stageState(page)).stats;
      } });
      const expectedAlt1 = await page.evaluate(() => canvas.grid.measurePath([{ x: 550, y: 550 }, { x: 750, y: 750 }]).distance);
      assert.equal(alt1.path, `${expectedAlt1} ft`, `ALTERNATING_1 2-diag matches Foundry (${alt1.path} vs ${expectedAlt1})`);
      await waitTokenCell(page, T.Hero, 7, 7);
      await settle(page);

      // Mixed steps in ALTERNATING_1: (4,6) -> (7,5) (1 diag + 2 straight = 15 ft).
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 600 }, { animate: false }), T.Hero);
      await settle(page);
      let alt1Mix = null;
      await drag(page, await cellPoint(page, 4, 6, 16), await cellPoint(page, 7, 5), { hold: async () => {
        await waitStats(page, "s => s.path !== '' && s.pathOk");
        alt1Mix = (await stageState(page)).stats;
      } });
      const expectedAlt1Mix = await page.evaluate(() => canvas.grid.measurePath([{ x: 450, y: 650 }, { x: 750, y: 550 }]).distance);
      assert.equal(alt1Mix.path, `${expectedAlt1Mix} ft`, `ALTERNATING_1 mixed matches Foundry (${alt1Mix.path})`);
      await waitTokenCell(page, T.Hero, 7, 5);
      await settle(page);

      // GRID_DIAGONALS.ALTERNATING_2 (10-5-10): 1st diag (5,5)->(6,6) = 10 ft; mixed (4,6)->(7,5) = 20 ft.
      await setDiagonalRule(5); // ALTERNATING_2
      await select_("Hero");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
      await settle(page);
      let alt2One = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 6, 6), { hold: async () => {
        await waitStats(page, "s => s.path !== '' && s.pathOk");
        alt2One = (await stageState(page)).stats;
      } });
      const expectedAlt2One = await page.evaluate(() => canvas.grid.measurePath([{ x: 550, y: 550 }, { x: 650, y: 650 }]).distance);
      assert.equal(alt2One.path, `${expectedAlt2One} ft`, `ALTERNATING_2 1st diag = 10 ft (${alt2One.path})`);
      await waitTokenCell(page, T.Hero, 6, 6);
      await settle(page);

      // GRID_DIAGONALS.RECTILINEAR (3): 4-way orthogonal only on BOTH mouse drag AND keyboard chord/Numpad (no 315° shortcut).
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ "light.angle": 90 }), T.Hero);
      await setDiagonalRule(3); // CONST.GRID_DIAGONALS.RECTILINEAR
      await select_("Hero");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500, rotation: 0 }, { animate: false }), T.Hero);
      await settle(page);
      let rectStats = null;
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 7), { hold: async () => {
        await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
        rectStats = (await stageState(page)).stats;
      } });
      assert.ok(rectStats.pathPoints > 2, `RECTILINEAR mouse drag routes 4-way orthogonal (${rectStats.pathPoints} points)`);
      assert.equal(rectStats.path, "20 ft", `RECTILINEAR measures 4 orthogonal steps = 20 ft (${rectStats.path})`);
      await waitTokenCell(page, T.Hero, 7, 7);
      await settle(page);
      const rectRot = (await tokenData(page, T.Hero)).rotation;
      assert.equal(rectRot % 90, 0, `RECTILINEAR mouse walk ends on orthogonal facing, not diagonal (${rectRot}°)`);

      // Keyboard diagonal chord & Numpad diagonal blocked under RECTILINEAR; orthogonal arrow step still works.
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500, rotation: 0 }, { animate: false }), T.Hero);
      await settle(page);
      await page.keyboard.down("ArrowRight");
      await page.waitForTimeout(30);
      await page.keyboard.down("ArrowDown");
      await page.waitForTimeout(120);
      await page.keyboard.up("ArrowDown");
      await page.keyboard.up("ArrowRight");
      await page.keyboard.press("Numpad3", { delay: 40 });
      await page.waitForTimeout(350);
      const rectStayed = await tokenData(page, T.Hero);
      assert.deepEqual([rectStayed.x, rectStayed.y], [500, 500], "RECTILINEAR blocks diagonal chord & Numpad step");
      await page.keyboard.press("ArrowRight", { delay: 40 });
      await waitTokenCell(page, T.Hero, 6, 5);
      await settle(page);
    } finally {
      await setDiagonalRule(0); // Restore EQUIDISTANT
    }
  });

  await run("28. top-left condition icons, stacking/overflow, dead bloodsplat visibility policy, and context-loss recovery", async () => {
    await reset({ globalLight: true });
    await zoomAt(5, 5, 6);
    const before = await shot(page, "28-no-icons");
    // Top-left icon area around Hero at (5,5): frame is 62x79 anchored at (31,72) -> top-left ~ (-31, -72) in iso px.
    const heroFeet = await cellPoint(page, 5, 5, 0);
    const view = (await stageState(page)).view;
    const iconBox = [
      heroFeet.x - 35 * view.zoom, heroFeet.y - 80 * view.zoom,
      heroFeet.x + 70 * view.zoom, heroFeet.y - 35 * view.zoom,
    ];

    // Add 2 brightly tinted SVG status effects.
    await page.evaluate(async id => {
      const actor = game.actors.get(id);
      await actor.createEmbeddedDocuments("ActiveEffect", [
        { name: "Burning", img: "icons/svg/fire.svg", tint: "#ff8800", showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS, statuses: ["burning"] },
        { name: "Shielded", img: "icons/svg/shield.svg", tint: "#00e5ff", showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS, statuses: ["shielded"] },
      ]);
    }, ids.hero);
    await page.waitForTimeout(500);
    await settle(page);
    const withTwo = await shot(page, "28-condition-icons");
    const orangePx = count(withTwo, ...iconBox, c => c[0] > 170 && c[1] > 70 && c[1] < 170 && c[2] < 70);
    const cyanPx = count(withTwo, ...iconBox, c => c[2] > 170 && c[1] > 150 && c[0] < 80);
    assert.ok(orangePx > 15 && cyanPx > 15, `top-left condition icons visible (orange=${orangePx}, cyan=${cyanPx})`);
    assert.ok(difference(before, withTwo, ...iconBox) > 2, "condition icons visibly change top-left corner");

    // Multi-effect overflow (>8 icons shows +N badge in slot 8 without crashing).
    await page.evaluate(async id => {
      const actor = game.actors.get(id);
      const extras = Array.from({ length: 8 }, (_, i) => ({
        name: `Buff ${i}`, img: "icons/svg/aura.svg", tint: "#ffee44",
        showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS, statuses: [`buff${i}`],
      }));
      await actor.createEmbeddedDocuments("ActiveEffect", extras);
    }, ids.hero);
    await page.waitForTimeout(500);
    await settle(page);
    const withMany = await page.screenshot().then(decodeShot);
    assert.ok(difference(withTwo, withMany, ...iconBox) > 1, "stacked effects + overflow badge render");

    // Dead bloodsplat policy (PO #3): hide condition icons on dead bloodsplats unless hovered or selected.
    await page.evaluate(async id => {
      await game.actors.get(id).toggleStatusEffect("dead", { active: true });
      canvas.tokens.releaseAll();
    }, ids.hero);
    await page.mouse.move(720, 860);
    await settle(page);
    const deadBox = [
      heroFeet.x - 85 * view.zoom, heroFeet.y - 50 * view.zoom,
      heroFeet.x + 85 * view.zoom, heroFeet.y + 35 * view.zoom,
    ];
    const deadIdle = await page.screenshot().then(decodeShot);
    const deadCyanIdle = count(deadIdle, ...deadBox, c => c[2] > 170 && c[1] > 150 && c[0] < 80);
    assert.equal(deadCyanIdle, 0, `condition icons hidden on unselected dead bloodsplat (cyan=${deadCyanIdle})`);
    // Select dead Hero: condition icons appear on the bloodsplat.
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
    await waitStats(page, "s => s.controlled === 1");
    await settle(page);
    const deadSel = await page.screenshot().then(decodeShot);
    const deadCyanSel = count(deadSel, ...deadBox, c => c[2] > 170 && c[1] > 150 && c[0] < 80);
    assert.ok(deadCyanSel > 10, `condition icons appear on selected dead bloodsplat (cyan=${deadCyanSel})`);

    // WebGL2 context loss recovery: revive Hero, lose and restore context -> cached RGBA icons redraw cleanly.
    await page.evaluate(async id => {
      await game.actors.get(id).toggleStatusEffect("dead", { active: false });
      canvas.tokens.releaseAll();
    }, ids.hero);
    await settle(page);
    await page.evaluate(() => {
      const canvasEl = document.querySelector("#isomap-stage > canvas");
      const gl = canvasEl?.getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_lose_context");
      globalThis.isomapIconLossRestored = false;
      canvasEl.addEventListener("webglcontextrestored", () => { globalThis.isomapIconLossRestored = true; }, { once: true });
      ext.loseContext();
      setTimeout(() => ext.restoreContext(), 80);
    });
    await page.waitForFunction(() => globalThis.isomapIconLossRestored === true, null, { timeout: 15000 });
    await page.waitForTimeout(400);
    await settle(page);
    const afterLoss = await page.screenshot().then(decodeShot);
    const orangeAfter = count(afterLoss, ...iconBox, c => c[0] > 170 && c[1] > 70 && c[1] < 170 && c[2] < 70);
    const cyanAfter = count(afterLoss, ...iconBox, c => c[2] > 170 && c[1] > 150 && c[0] < 80);
    assert.ok(orangeAfter > 15 && cyanAfter > 15, `icons survive WebGL2 context loss (orange=${orangeAfter}, cyan=${cyanAfter})`);
  });

  await run("29. simplified Token HUD on right-click (config, actor sheet, conditions toggle, V14 Default & movement modes)", async () => {
    await reset({ globalLight: true });
    await zoomAt(5, 5, 5);
    // Only a GM can hide or reveal a token from the HUD.
    await click(page, await cellPoint(page, 5, 5, 36), { button: "right" });
    await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Hero}"]:not([hidden])`);
    const actions = await page.evaluate(() => [...document.querySelectorAll(".isomap-token-hud .isomap-hud-btn")].map(b => b.dataset.action));
    assert.deepEqual(actions, ["config", "sheet", "effects", "movement", "combat", "visibility"]);
    const visibility = '.isomap-token-hud button[data-action="visibility"]';
    for (const hidden of [true, false]) {
      await page.click(visibility);
      await page.waitForFunction(([id, hidden]) => canvas.scene.tokens.get(id).hidden === hidden, [T.Hero, hidden]);
      await page.waitForSelector(`${visibility}[aria-pressed="${hidden}"]`);
      assert.equal(await page.locator(visibility).evaluate(b => b.classList.contains("active")), hidden);
    }

    // Actor Sheet button opens Actor sheet and closes HUD.
    await page.click('.isomap-token-hud button[data-action="sheet"]');
    await page.waitForSelector(".isomap-test-actor .actor-name");
    assert.equal(await page.textContent(".isomap-test-actor .actor-name"), "Hero");
    assert.equal(await page.evaluate(() => document.querySelector(".isomap-token-hud")?.hidden), true);
    await page.evaluate(() => { for (const a of foundry.applications.instances.values()) if (a.document?.documentName === "Actor") a.close({ animate: false }); });

    // Re-open HUD -> Conditions palette toggles statuses live while staying open.
    await click(page, await cellPoint(page, 5, 5, 36), { button: "right" });
    await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Hero}"]:not([hidden])`);
    await page.click('.isomap-token-hud button[data-action="effects"]');
    await page.waitForSelector('.isomap-hud-effects button[data-status-id="prone"]');
    await page.click('.isomap-hud-effects button[data-status-id="prone"]');
    await page.waitForFunction(id => canvas.scene.tokens.get(id).actor.statuses.has("prone"), T.Hero);
    assert.equal(await page.evaluate(() => document.querySelector('.isomap-hud-effects button[data-status-id="prone"]')?.classList.contains("active")), true);
    await page.click('.isomap-hud-effects button[data-status-id="stun"]');
    await page.waitForFunction(id => canvas.scene.tokens.get(id).actor.statuses.has("stun"), T.Hero);
    await page.waitForTimeout(300);
    await settle(page);
    await shot(page, "29-token-hud-conditions");

    // Movement Mode panel: exposes V14 native Default (inferred, movementAction: null) + explicit modes.
    await page.click('.isomap-token-hud button[data-action="movement"]');
    await page.waitForSelector('.isomap-hud-movement button[data-movement-action=""]');
    const defaultActive = await page.evaluate(() =>
      document.querySelector('.isomap-hud-movement button[data-movement-action=""]')?.classList.contains("active"));
    assert.equal(defaultActive, true, "Default (inferred) mode is active when _source.movementAction is null");
    await page.click('.isomap-hud-movement button[data-movement-action="fly"]');
    await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.movementAction === "fly", T.Hero);
    assert.equal((await tokenData(page, T.Hero)).movementAction, "fly");
    await page.click('.isomap-token-hud button[data-action="movement"]');
    await page.waitForSelector('.isomap-hud-movement button[data-movement-action="blink"]');
    await page.click('.isomap-hud-movement button[data-movement-action="blink"]');
    await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.movementAction === "blink", T.Hero);
    // Reset back to Default (null).
    await page.click('.isomap-token-hud button[data-action="movement"]');
    await page.waitForSelector('.isomap-hud-movement button[data-movement-action=""]');
    await page.click('.isomap-hud-movement button[data-movement-action=""]');
    await page.waitForFunction(id => canvas.scene.tokens.get(id)._source.movementAction === null, T.Hero);

    // Escape closes HUD WITHOUT falling through to Foundry's main menu (`ui.menu`); unowned right-click stays closed.
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".isomap-token-hud")?.hidden === true);
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => Boolean(ui.menu?.rendered)), false,
      "pressing Escape to close Token HUD must not open Foundry main menu");

    // PO Bug #1 regression: expanded #sidebar must never clip or intercept clicks on east-side Token HUD & Conditions palette!
    await page.evaluate(async () => {
      if (!ui.sidebar.expanded) await ui.sidebar.expand();
      game.modules.get("foundry-isomap").api.stage.fitView();
    });
    await page.waitForTimeout(200);
    await settle(page);
    await click(page, await cellPoint(page, 14, 4, 16), { button: "right" });
    await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Scout}"]:not([hidden])`);
    await page.click('.isomap-token-hud button[data-action="effects"]');
    await page.waitForSelector(".isomap-hud-effects button[data-status-id]");
    const sidebarCheck = await page.evaluate(() => {
      const sb = document.getElementById("sidebar").getBoundingClientRect();
      const hud = document.querySelector(".isomap-token-hud").getBoundingClientRect();
      const btns = [...document.querySelectorAll(".isomap-hud-effects button[data-status-id]")];
      let rightmost = null;
      for (const b of btns) {
        const r = b.getBoundingClientRect();
        if (!rightmost || r.right > rightmost.rect.right) rightmost = { id: b.dataset.statusId, rect: r, el: b };
      }
      const cx = rightmost.rect.left + rightmost.rect.width / 2;
      const cy = rightmost.rect.top + rightmost.rect.height / 2;
      const topEl = document.elementFromPoint(cx, cy);
      const combat = document.querySelector('.isomap-token-hud [data-action="combat"]');
      const box = combat.getBoundingClientRect();
      return {
        combatClickable: combat.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
        sbLeft: sb.left, sbWidth: sb.width, hudLeft: hud.left, hudRight: hud.right,
        rightmostId: rightmost.id, hitButton: topEl === rightmost.el || rightmost.el.contains(topEl),
      };
    });
    assert.ok(sidebarCheck.sbWidth > 200, `sidebar is expanded (width=${sidebarCheck.sbWidth})`);
    assert.ok(sidebarCheck.hudRight <= sidebarCheck.sbLeft + 1,
      `east-side HUD clears expanded #sidebar (hudRight=${sidebarCheck.hudRight} <= sbLeft=${sidebarCheck.sbLeft})`);
    assert.equal(sidebarCheck.combatClickable, true, "Toggle Combat is reachable alongside the open Conditions palette");
    assert.equal(sidebarCheck.hitButton, true,
      `rightmost status button (${sidebarCheck.rightmostId}) is unobstructed and clickable`);
    await page.click(`.isomap-hud-effects button[data-status-id="${sidebarCheck.rightmostId}"]`);
    await page.waitForFunction(([tid, sid]) => canvas.scene.tokens.get(tid).actor.statuses.has(sid),
      [T.Scout, sidebarCheck.rightmostId]);
    // Collapse then re-expand #sidebar while HUD is open: HUD repositions cleanly inside unobstructed area!
    await page.evaluate(() => { ui.sidebar.collapse(); });
    await page.waitForTimeout(350);
    await page.evaluate(() => { ui.sidebar.expand(); });
    await page.waitForTimeout(350);
    const afterReexpand = await page.evaluate(() => ({
      sbLeft: document.getElementById("sidebar").getBoundingClientRect().left,
      hudRight: document.querySelector(".isomap-token-hud").getBoundingClientRect().right,
    }));
    assert.ok(afterReexpand.hudRight <= afterReexpand.sbLeft + 1,
      `HUD repositions clear of #sidebar on collapseSidebar (hudRight=${afterReexpand.hudRight} <= sbLeft=${afterReexpand.sbLeft})`);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector(".isomap-token-hud")?.hidden === true);

    const player = await join(browser, "Player One");
    try {
      await waitStage(player.page, ids.iso);
      await click(player.page, await cellPoint(player.page, 3, 6, 16), { button: "right" });
      await player.page.waitForTimeout(250);
      assert.equal(await player.page.evaluate(() => document.querySelector(".isomap-token-hud")?.hidden !== false), true,
        "player cannot open Token HUD on unowned Goblin");
      await click(player.page, await cellPoint(player.page, 5, 5, 36), { button: "right" });
      await player.page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Hero}"]:not([hidden])`);
      assert.deepEqual(await player.page.locator(".isomap-token-hud .isomap-hud-btn")
        .evaluateAll(buttons => buttons.map(b => b.dataset.action)), ["config", "sheet", "effects", "movement", "combat"]);
    } finally {
      await player.context.close();
    }
  });

  await run("30. animated integrated bloodsplats (multi-tier, settled load, living-over-dead layering & click priority, revive)", async () => {
    await reset({ globalLight: true });
    await zoomAt(4.5, 5.5, 6);
    const before = await page.screenshot().then(decodeShot);
    const heroPt = await cellPoint(page, 5, 5, 0);
    const floorBox = [heroPt.x - 70, heroPt.y - 40, heroPt.x + 70, heroPt.y + 40];
    const headBox = [heroPt.x - 25, heroPt.y - 95, heroPt.x + 25, heroPt.y - 50];

    // Live alive -> dead transition triggers growing one-shot splash animation (transient !settled -> settled resting pool).
    const clipBox = {
      x: Math.max(0, Math.floor(floorBox[0])), y: Math.max(0, Math.floor(floorBox[1])),
      width: Math.ceil(floorBox[2] - floorBox[0]), height: Math.ceil(floorBox[3] - floorBox[1]),
    };
    const isCrimson = c => c[0] > 70 && c[0] > c[1] * 2.0 && c[0] > c[2] * 2.0;
    const waitUnsettled = waitStats(page, "s => !s.settled", 4000);
    const killPromise = page.evaluate(id => game.actors.get(id).toggleStatusEffect("dead", { active: true }), ids.hero);
    await waitUnsettled;
    const earlyClip = decodeShot(await page.screenshot({ clip: clipBox }));
    const earlyCrimson = count(earlyClip, 0, 0, earlyClip.width, earlyClip.height, isCrimson);
    await killPromise;
    await settle(page);
    const lateClip = decodeShot(await page.screenshot({ clip: clipBox }));
    const lateCrimson = count(lateClip, 0, 0, lateClip.width, lateClip.height, isCrimson);
    assert.ok(lateCrimson > earlyCrimson && lateCrimson > 120,
      `one-shot bloodsplat visibly grows from transient to resting pool (early=${earlyCrimson}, settled=${lateCrimson})`);
    assert.ok(difference(earlyClip, lateClip, 0, 0, earlyClip.width, earlyClip.height) > 0.5,
      "transient splash frame visibly differs from resting bloodsplat");
    const dead1 = await shot(page, "30-bloodsplat-tier1");
    const crimson1 = count(dead1, ...floorBox, isCrimson);
    assert.ok(crimson1 > 120, `Tier 1 bloodsplat drawn on floor (${crimson1} crimson pixels)`);
    assert.ok(difference(before, dead1, ...headBox) > 2, "upright Hero sprite replaced by ground bloodsplat");

    // Tier 2 (2x2) and Tier 3 (3x3) bloodsplats generate lazily without atlas/GPU errors.
    await page.evaluate(async ({ g, s }) => {
      await canvas.scene.updateEmbeddedDocuments("Token", [
        { _id: g, x: 300, y: 500, width: 2, height: 2 },
        { _id: s, x: 1400, y: 400, width: 3, height: 3 },
      ], { animate: false });
      await game.actors.get(canvas.scene.tokens.get(g).actorId).toggleStatusEffect("dead", { active: true });
      await game.actors.get(canvas.scene.tokens.get(s).actorId).toggleStatusEffect("dead", { active: true });
    }, { g: T.Goblin, s: T.Scout });
    await settle(page);
    assert.equal((await stageState(page)).phase.state, "ready", "Tier 2 & Tier 3 bloodsplat atlases uploaded cleanly");
    const gobPt = await cellPoint(page, 3.5, 5.5, 0);
    const dead2 = await page.screenshot().then(decodeShot);
    const crimson2 = count(dead2, gobPt.x - 140, gobPt.y - 75, gobPt.x + 140, gobPt.y + 75,
      c => c[0] > 70 && c[0] > c[1] * 2.0 && c[0] > c[2] * 2.0);
    assert.ok(crimson2 > crimson1 * 1.5, `Tier 2 (2x2) bloodsplat larger than Tier 1 (${crimson2} vs ${crimson1})`);

    // Already-dead on fresh scene load starts settled immediately at resting Frame 7.
    await viewScene(page, ids.plain);
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    assert.equal((await stageState(page)).stats.settled, true, "already-dead token starts settled");

    // Living token standing over dead bloodsplat renders above it AND wins click priority.
    await page.evaluate(async ({ s }) => {
      await game.actors.get(canvas.scene.tokens.get(s).actorId).toggleStatusEffect("dead", { active: false });
      await canvas.scene.tokens.get(s).update({ x: 500, y: 500, width: 1, height: 1 }, { animate: false });
      canvas.tokens.releaseAll();
    }, { s: T.Scout });
    await zoomAt(5, 5, 6);
    await shot(page, "30-living-over-bloodsplat");
    await click(page, await cellPoint(page, 5, 5, 16));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Scout"], "living token over bloodsplat wins click priority");

    // Moving Scout off lets GM still select the dead Hero bloodsplat, and reviving Hero restores its sprite.
    await page.evaluate(async s => {
      await canvas.scene.tokens.get(s).update({ x: 600, y: 500 }, { animate: false });
      canvas.tokens.releaseAll();
    }, T.Scout);
    await settle(page);
    await click(page, await cellPoint(page, 5, 5, 0));
    await page.waitForFunction(() => canvas.tokens.controlled.length === 1);
    assert.deepEqual(await controlled(page), ["Hero"], "GM can still select uncovered dead bloodsplat");

    await page.evaluate(async id => {
      await game.actors.get(id).toggleStatusEffect("dead", { active: false });
      canvas.tokens.releaseAll();
    }, ids.hero);
    await settle(page);
    const revived = await page.screenshot().then(decodeShot);
    const hp2 = await cellPoint(page, 5, 5, 0);
    const crimsonRevived = count(revived, hp2.x - 70, hp2.y - 40, hp2.x + 70, hp2.y + 40,
      c => c[0] > 70 && c[0] > c[1] * 2.0 && c[0] > c[2] * 2.0);
    assert.ok(crimsonRevived < 25, `reviving Hero clears bloodsplat (${crimsonRevived} crimson pixels)`);
  });

  await run("31. front rest pose persists across reload with lockRotation:true; Ctrl+Left/Right cycles all 8 facings", async () => {
    await reset({ globalLight: true, select: "Hero" });
    // Lock Hero's rotation (Foundry default for many systems) at rotation 0, then detour around pillar (6,4) to (7,3).
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ lockRotation: true, rotation: 0 }, { animate: false }), T.Hero);
    await settle(page);
    await drag(page, await cellPoint(page, 5, 5, 28), await cellPoint(page, 7, 3));
    await waitTokenCell(page, T.Hero, 7, 3);
    await settle(page);
    const afterWalk = await tokenData(page, T.Hero);
    assert.equal(afterWalk.lockRotation, true);
    assert.equal(afterWalk.rotation, 270, "front pose persists even with lockRotation:true");
    const savedRot = afterWalk.rotation;

    // Reload scene cleanly: rotation and rendered facing survive reload (compare unselected at identical zoom).
    await page.evaluate(() => canvas.tokens.releaseAll());
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await page.waitForTimeout(100);
    await settle(page);
    await zoomAt(7, 3, 6);
    const beforeReload = await page.screenshot().then(decodeShot);
    await viewScene(page, ids.plain);
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    assert.equal((await tokenData(page, T.Hero)).rotation, savedRot, "persisted facing survives scene reload");
    await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
    await page.waitForTimeout(100);
    await settle(page);
    await zoomAt(7, 3, 6);
    const afterReload = await page.screenshot().then(decodeShot);
    const p73 = await cellPoint(page, 7, 3, 25);
    assert.ok(difference(beforeReload, afterReload, p73.x - 40, p73.y - 50, p73.x + 40, p73.y + 40) < 3,
      "sprite orientation visually matches before and after reload");

    // Ctrl+ArrowRight cycles all 8 facings clockwise (+45°), even with lockRotation:true; Ctrl+ArrowLeft steps back.
    await select_("Hero");
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ rotation: 0, lockRotation: true }, { animate: false }), T.Hero);
    await settle(page);
    const seenRots = [];
    for (let i = 1; i <= 8; i++) {
      const expected = (i * 45) % 360;
      await page.keyboard.press("Control+ArrowRight");
      await page.waitForFunction(([id, rot]) => canvas.scene.tokens.get(id).rotation === rot, [T.Hero, expected], { timeout: 5000 });
      seenRots.push((await tokenData(page, T.Hero)).rotation);
    }
    assert.deepEqual(seenRots, [45, 90, 135, 180, 225, 270, 315, 0]);
    await page.keyboard.press("Control+ArrowLeft");
    await page.waitForFunction(([id, rot]) => canvas.scene.tokens.get(id).rotation === rot, [T.Hero, 315], { timeout: 5000 });
    await page.keyboard.press("Control+ArrowLeft");
    await page.waitForFunction(([id, rot]) => canvas.scene.tokens.get(id).rotation === rot, [T.Hero, 270], { timeout: 5000 });
  });

  await run("32. teleport (Ctrl+Left-Drag, HUD blink, Ctrl+X/V rigid formation & rejection, remote two-phase anim, fog boundary)", async () => {
    await reset({ globalLight: true, select: "Hero" });
    // 1. Ctrl+Left-Drag ignores walls & closed doors and adds 0 to movement tally.
    let tpPreview = null;
    await holdFromToolbar("Control");
    try {
      await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 14, 6), { hold: async () => {
        await waitStats(page, "s => s.pathTeleport && s.pathOk");
        tpPreview = (await stageState(page)).stats;
      } });
    } finally {
      await page.keyboard.up("Control");
    }
    assert.equal(tpPreview.pathTeleport, true, "unfocused Ctrl-drag previews a teleport");
    await waitTokenCell(page, T.Hero, 14, 6);
    await settle(page);
    assert.equal((await tokenData(page, T.Hero)).moved, 0, "Ctrl+Left-Drag teleport adds 0 to movement tally");

    // Releasing Ctrl BEFORE dropping across closed door/wall recomputes live state at release (no stale teleport commit).
    await page.keyboard.down("Control");
    try {
      await drag(page, await cellPoint(page, 14, 6, 16), await cellPoint(page, 5, 5), { hold: async () => {
        await waitStats(page, "s => s.pathTeleport && s.pathOk");
        await page.keyboard.up("Control");
        await page.waitForTimeout(150);
      } });
    } finally {
      await page.keyboard.up("Control");
    }
    await page.waitForTimeout(300);
    await settle(page);
    assert.deepEqual([(await tokenData(page, T.Hero)).x, (await tokenData(page, T.Hero)).y], [1400, 600],
      "releasing Ctrl before pointerup does not commit stale teleport across wall");

    // PO Bug #2 regression: simultaneous human release (`mouse.up()` immediately followed by `keyboard.up("Control")` with 0 ms delay
    // in the same rAF) MUST still commit teleport (not silently turn into a normal walk or fail to cross the closed door)!
    await page.keyboard.down("Control");
    try {
      const fromSim = await cellPoint(page, 14, 6, 16);
      const toSim = await cellPoint(page, 5, 5);
      await moveTo(page, fromSim, 3);
      await page.mouse.down({ button: "left" });
      try {
        await page.waitForTimeout(60);
        await moveTo(page, { x: (fromSim.x + toSim.x) / 2, y: (fromSim.y + toSim.y) / 2 }, 8);
        await moveTo(page, toSim, 8);
        await waitStats(page, "s => s.pathTeleport && s.pathOk");
      } finally {
        // Start just after a frame boundary and send both real inputs in order, with
        // no round trip between them. The drop must use Ctrl as of pointerup.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        await Promise.all([page.mouse.up({ button: "left" }), page.keyboard.up("Control")]);
      }
    } finally {
      await page.keyboard.up("Control");
    }
    await waitTokenCell(page, T.Hero, 5, 5);
    await settle(page);
    assert.equal((await tokenData(page, T.Hero)).moved, 0,
      "simultaneous mouse.up + Ctrl keyup commits teleport with 0 movement tally (not normal walk)");

    // 2. HUD blink mode ignores walls/doors AND records measured movement tally.
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: "blink" }), T.Hero);
    await page.waitForTimeout(150);
    await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 14, 6));
    await waitTokenCell(page, T.Hero, 14, 6);
    await settle(page);
    assert.ok((await tokenData(page, T.Hero)).moved > 0, "HUD blink teleport counts distance in movement tally");
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Hero);
    await page.evaluate(async ({ id, MODULE_ID }) => {
      await canvas.scene.tokens.get(id).update({
        movementAction: null, [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion(),
      }, { animate: false });
    }, { id: T.Hero, MODULE_ID });
    await settle(page);

    // 3. Cut & Paste (Ctrl+X / Ctrl+V): multi-size formation preservation + atomic void rejection.
    await page.evaluate(async ({ g, h }) => {
      await canvas.scene.updateEmbeddedDocuments("Token", [
        { _id: g, x: 300, y: 500, width: 2, height: 2 },
        { _id: h, x: 500, y: 500, width: 1, height: 1 },
      ], { animate: false });
      canvas.scene.tokens.get(g).object.control({ releaseOthers: true });
      canvas.scene.tokens.get(h).object.control({ releaseOthers: false });
    }, { g: T.Goblin, h: T.Hero });
    await waitStats(page, "s => s.controlled === 2");
    await settle(page);
    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 2");
    // Unfocused Escape cancels cut buffer cleanly without opening Foundry's Main Menu (`ui.menu`).
    await page.keyboard.press("Escape");
    await waitStats(page, "s => s.cutCount === 0");
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => Boolean(ui.menu?.rendered)), false,
      "Escape cancelling cut buffer must not open Foundry main menu");

    // Cut -> intervening token move -> paste: must either reject cleanly or paste to exact requested cell (never drift by +1 cell!).
    await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
    await waitStats(page, "s => s.controlled === 1");
    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 1");
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 600, y: 500 }, { animate: false }), T.Hero);
    await settle(page);
    await page.evaluate(() => ui.notifications.clear());
    await moveTo(page, await cellPoint(page, 15, 6));
    await page.keyboard.press("Control+KeyV");
    await page.waitForTimeout(350);
    await settle(page);
    await waitTokenCell(page, T.Hero, 15, 6);
    await settle(page);
    const afterIntervene = await tokenData(page, T.Hero);
    assert.deepEqual([afterIntervene.x, afterIntervene.y], [1500, 600],
      `cut-then-move paste lands on exact requested cell (15,6) without +1 drift (got ${afterIntervene.x},${afterIntervene.y})`);
    // Clear any leftover cut buffer and restore formation at (3,5) & (5,5) for multi-size Cut & Paste checks.
    if ((await stageState(page)).stats.cutCount > 0) {
      await page.keyboard.press("Escape");
      await waitStats(page, "s => s.cutCount === 0");
    }
    await page.evaluate(async ({ g, h }) => {
      await canvas.scene.updateEmbeddedDocuments("Token", [
        { _id: g, x: 300, y: 500, width: 2, height: 2 },
        { _id: h, x: 500, y: 500, width: 1, height: 1 },
      ], { animate: false });
      canvas.scene.tokens.get(g).object.control({ releaseOthers: true });
      canvas.scene.tokens.get(h).object.control({ releaseOthers: false });
    }, { g: T.Goblin, h: T.Hero });
    await waitStats(page, "s => s.controlled === 2");
    await settle(page);
    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 2");
    // Atomic rejection when pasting onto void (0, 0): both tokens stay put and cut buffer remains intact.
    await page.evaluate(() => ui.notifications.clear());
    await moveTo(page, await cellPoint(page, 0, 0));
    await page.keyboard.press("Control+KeyV");
    await page.waitForTimeout(350);
    assert.equal((await stageState(page)).stats.cutCount, 2, "rejected paste keeps cut buffer");
    assert.deepEqual([(await tokenData(page, T.Goblin)).x, (await tokenData(page, T.Hero)).x], [300, 500], "rejected paste moves nobody");
    assert.ok((await notifications(page)).some(n => /cannot teleport/i.test(n)), "warns on invalid paste");

    // Valid paste into Library (15, 6): preserves exact relative offset between 2x2 Goblin and 1x1 Hero.
    await moveTo(page, await cellPoint(page, 15, 6));
    await page.keyboard.press("Control+KeyV");
    await page.waitForFunction(id => canvas.scene.tokens.get(id).x >= 1200, T.Hero, { timeout: 8000 });
    await settle(page);
    const pastedG = await tokenData(page, T.Goblin);
    const pastedH = await tokenData(page, T.Hero);
    assert.equal(pastedH.x - pastedG.x, 200, `formation X preserved (${pastedH.x} - ${pastedG.x})`);
    assert.equal(pastedH.y - pastedG.y, 0, `formation Y preserved (${pastedH.y} - ${pastedG.y})`);
    assert.equal((await stageState(page)).stats.cutCount, 0);

    // Edge-of-map rigid formation shift (GM unconstrained on west map edge (0, 6)): shifts whole group rigidly inside bounds without crushing!
    await page.evaluate(async ({ g, h }) => {
      await ui.controls.activate({ control: "tokens", toggles: { unconstrainedMovement: true } });
      canvas.scene.tokens.get(g).object.control({ releaseOthers: true });
      canvas.scene.tokens.get(h).object.control({ releaseOthers: false });
    }, { g: T.Goblin, h: T.Hero });
    await page.waitForTimeout(100);
    await page.keyboard.press("Control+KeyX");
    await waitStats(page, "s => s.cutCount === 2");
    await page.evaluate(() => ui.notifications.clear());
    await moveTo(page, await cellPoint(page, 0, 6));
    await page.keyboard.press("Control+KeyV");
    await page.waitForFunction(id => canvas.scene.tokens.get(id).x === 0, T.Goblin, { timeout: 8000 });
    await settle(page);
    const edgeG = await tokenData(page, T.Goblin);
    const edgeH = await tokenData(page, T.Hero);
    assert.equal(edgeH.x - edgeG.x, 200, `edge shift preserved formation X (${edgeH.x} - ${edgeG.x})`);
    assert.equal(edgeH.y - edgeG.y, 0, `edge shift preserved formation Y (${edgeH.y} - ${edgeG.y})`);
    assert.ok(edgeG.x >= 0 && edgeG.y >= 0 && edgeH.x >= 0 && edgeH.y >= 0, "all footprints stay in map bounds");
    await page.evaluate(() => ui.controls.activate({ control: "tokens", toggles: { unconstrainedMovement: false } }));

    // 4. Remote client two-phase teleport animation (ordered forward@origin + reverse@dest), rejected/no-op, rapid walk->tp->walk, paused guard & fog boundary!
    // Distinct ordered teleport colors: idle=blue, frames 1..3=magenta, frames 4..6=yellow at 4 fps (1.5s/phase: 0.75s each half).
    const tpSheetRel = "isomap-tests/tp-sheet.png";
    const tpSheetBytes = spritesheet({
      frame: [64, 64], anchor: [32, 56], facings: ["s"],
      animations: {
        idle: { start: 0, count: 1, fps: 4 },
        run: { start: 0, count: 1, fps: 8 },
        teleport: { start: 1, count: 6, fps: 4, loop: false },
      },
    }, 7, 1, (col, _row, lx, ly) => {
      if (Math.hypot(lx - 32, ly - 32) > 22) return [0, 0, 0, 0];
      if (col === 0) return [30, 100, 255, 255];
      return col <= 3 ? [250, 20, 230, 255] : [250, 240, 20, 255];
    });
    // Lighting-safe, pairwise-disjoint predicates (under MODE_SIGHT basic vision ~0.54-0.60 linear light).
    const isTpBlue = c => c[2] > 90 && c[2] > c[0] + 40 && c[2] > c[1] + 15;
    const isTpMagenta = c => c[0] > 95 && c[2] > 80 && c[1] < 55;
    const isTpYellow = c => c[0] > 100 && c[1] > 90 && c[2] < 55;
    publish(dataPath, tpSheetRel, tpSheetBytes);
    await reset({ darkness: 0.85, globalLight: false, fog: false });
    await page.evaluate(async ({ h, g, sheet, MODULE_ID }) => {
      await canvas.scene.updateEmbeddedDocuments("Token", [
        { _id: h, x: 500, y: 500, [`flags.${MODULE_ID}.spritesheet`]: sheet },
        { _id: g, x: 600, y: 600, [`flags.${MODULE_ID}.spritesheet`]: sheet },
      ], { animate: false });
    }, { h: T.Hero, g: T.Goblin, sheet: tpSheetRel, MODULE_ID });
    await page.waitForTimeout(400);
    await settle(page);

    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.mode === 'sight' && s.controlled === 1");
      await settle(p);

      // Positive control: Player One visibly renders Hero at (5,5) and Goblin at (6,6) before teleporting!
      const pOrig = await cellPoint(p, 5, 5, 24);
      const pDest = await cellPoint(p, 7, 5, 24);
      const pGob = await cellPoint(p, 6, 6, 24);
      const boxOf = pt => ({ x: Math.max(0, Math.floor(pt.x - 32)), y: Math.max(0, Math.floor(pt.y - 32)), width: 64, height: 64 });
      const origBox = boxOf(pOrig), destBox = boxOf(pDest), gobBox = boxOf(pGob);
      const preOrig = decodeShot(await p.screenshot({ clip: origBox }));
      const preGob = decodeShot(await p.screenshot({ clip: gobBox }));
      assert.ok(count(preOrig, 0, 0, preOrig.width, preOrig.height, isTpBlue) > 25, "positive control: remote sees Hero idle at origin (5,5)");
      assert.ok(count(preGob, 0, 0, preGob.width, preGob.height, isTpBlue) > 25, "positive control: remote sees Goblin idle at (6,6)");

      // Player-paused Cut/Paste guard: paused player Ctrl+X warns without cutting (`cutCount` stays 0).
      await page.evaluate(() => game.togglePause(true, { broadcast: true }));
      await p.waitForFunction(() => game.paused);
      await p.evaluate(() => ui.notifications.clear());
      await p.keyboard.press("Control+KeyX");
      await p.waitForTimeout(250);
      assert.equal((await stageState(p)).stats.cutCount, 0, "paused player cannot cut token");
      assert.ok((await notifications(p)).some(n => /paused/i.test(n)), "paused player cut shows paused warning");
      await page.evaluate(() => game.togglePause(false, { broadcast: true }));
      await p.waitForFunction(() => !game.paused);

      // GM teleports Hero within Shrine: remote Player One MUST observe ordered Phase 1 forward (magenta -> yellow at origin)
      // followed by Phase 2 REVERSE (yellow -> magenta at destination), then blue idle at destination!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), T.Hero);
      await waitStats(page, "s => s.controlled === 1");
      const dragPromise = (async () => {
        await page.keyboard.down("Control");
        try {
          await drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 5));
        } finally {
          await page.keyboard.up("Control");
        }
      })();
      await waitStats(p, "s => s.teleporting === true", 6000);
      // Move the GM's shared cursor and name off the destination before sampling
      // sprite colors. User colors (including yellow) are independent of the sheet.
      await dragPromise;
      await page.mouse.move(720, 860);
      await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      let origMag = -1, origYel = -1, destYel = -1, destMag = -1;
      for (let step = 0; step < 36; step++) {
        const [oImg, dImg] = await Promise.all([
          p.screenshot({ clip: origBox }).then(decodeShot),
          p.screenshot({ clip: destBox }).then(decodeShot),
        ]);
        const oM = count(oImg, 0, 0, oImg.width, oImg.height, isTpMagenta);
        const oY = count(oImg, 0, 0, oImg.width, oImg.height, isTpYellow);
        const dY = count(dImg, 0, 0, dImg.width, dImg.height, isTpYellow);
        const dM = count(dImg, 0, 0, dImg.width, dImg.height, isTpMagenta);
        if (origMag < 0 && oM > 20) origMag = step;
        if (origYel < 0 && oY > 20) origYel = step;
        if (destYel < 0 && dY > 20) destYel = step;
        if (destMag < 0 && destYel >= 0 && dM > 20) destMag = step;
        if (!(await stageState(p)).stats.teleporting && destMag >= 0) break;
        await p.waitForTimeout(80);
      }
      await waitTokenCell(page, T.Hero, 7, 5);
      await settle(page);
      await settle(p);
      assert.ok(origMag >= 0 && origYel > origMag,
        `Phase 1 plays forward at origin (magenta@${origMag} -> yellow@${origYel})`);
      assert.ok(destYel > origMag && destMag > destYel,
        `Phase 2 plays REVERSE at destination (yellow@${destYel} -> magenta@${destMag})`);
      const postDest = decodeShot(await p.screenshot({ clip: destBox }));
      assert.ok(count(postDest, 0, 0, postDest.width, postDest.height, isTpBlue) > 25,
        "positive control: destination renders settled blue Hero after teleport");

      // Rejected update (preUpdateToken returning false) must NOT trigger teleport animation!
      await page.evaluate(() => {
        globalThis.isomapVetoId = Hooks.on("preUpdateToken", () => false);
      });
      try {
        await page.keyboard.down("Control");
        try {
          await drag(page, await cellPoint(page, 7, 5, 16), await cellPoint(page, 5, 5));
        } finally {
          await page.keyboard.up("Control");
        }
        await page.waitForTimeout(350);
        assert.equal((await stageState(page)).stats.teleporting, false, "rejected move does not animate teleport");
        assert.equal((await tokenData(page, T.Hero)).x, 700, "rejected move keeps position");
      } finally {
        await page.evaluate(() => { Hooks.off("preUpdateToken", globalThis.isomapVetoId); });
      }

      // Rapid walk -> teleport -> walk settles cleanly at final destination.
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: "walk" }), T.Hero);
      await drag(page, await cellPoint(page, 7, 5, 24), await cellPoint(page, 3, 6));
      await waitStats(page, "s => s.moving && !s.teleporting");
      await page.evaluate(id => canvas.scene.tokens.get(id).move({ x: 500, y: 500, action: "blink" }, {
        animate: false, autoRotate: false, showRuler: false,
        constrainOptions: { ignoreWalls: true, ignoreCost: true }, isomapMove: "teleport",
      }), T.Hero);
      await waitStats(page, "s => s.teleporting");
      await page.keyboard.press("ArrowUp");
      await waitTokenCell(page, T.Hero, 5, 4);
      await settle(page);
      assert.deepEqual([(await stageState(page)).stats.moving, (await stageState(page)).stats.teleporting], [false, false]);

      // Origin-visible / dest-fogged visibility boundary: GM teleports Goblin from Shrine (6,6) into unseen Library (15,6).
      // Player One saw Goblin at (6,6) above, and MUST see ZERO magenta/yellow/blue pixels at unseen (15,6)!
      const unseenPt = await cellPoint(p, 15, 6, 24);
      const unseenBox = boxOf(unseenPt);
      await page.evaluate(id => canvas.scene.tokens.get(id).move({ x: 1500, y: 600, action: "blink" }, {
        animate: false, autoRotate: false, showRuler: false,
        constrainOptions: { ignoreWalls: true, ignoreCost: true }, isomapMove: "teleport",
      }), T.Goblin);
      let leakedDest = 0;
      for (let i = 0; i < 8; i++) {
        await p.waitForTimeout(180);
        const frame = decodeShot(await p.screenshot({ clip: unseenBox }));
        leakedDest += count(frame, 0, 0, frame.width, frame.height, c => isTpMagenta(c) || isTpYellow(c) || isTpBlue(c));
      }
      assert.equal(leakedDest, 0, `unseen teleport destination leaked 0 pixels (got ${leakedDest})`);
      await settle(p);
    } finally {
      await player.context.close();
    }
  });

  await run("33. semi-ghost tokens (2x2 normal vs fly vs semiGhost) and TokenConfig/PrototypeTokenConfig persistence", async () => {
    await reset({ globalLight: true });
    // Place 2x2 Goblin in Corridor at (6,13) north of the 1-cell open hall door at (6,15) S.
    await page.evaluate(async id => {
      await canvas.scene.tokens.get(id).update({ x: 600, y: 1300, width: 2, height: 2, movementAction: null }, { animate: false });
      canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
    }, T.Goblin);
    await waitStats(page, "s => s.controlled === 1");
    await settle(page);

    // 1. Normal 2x2 Goblin cannot squeeze through 1-cell open hall doorway into Hall (6,16) or stand on prop (4,5).
    let normalDoor = null;
    await drag(page, await cellPoint(page, 6.5, 13.5, 16), await cellPoint(page, 6.5, 16.5), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2");
      normalDoor = (await stageState(page)).stats;
    } });
    assert.equal(normalDoor.pathOk, false, "normal 2x2 token blocked by 1-cell doorway");

    // 2. 2x2 FLY (without semiGhost) CAN stand over interior prop (4,5), STILL blocked by 1-cell doorway!
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: "fly" }), T.Goblin);
    await page.waitForTimeout(150);
    let flyDoor = null;
    await drag(page, await cellPoint(page, 6.5, 13.5, 16), await cellPoint(page, 6.5, 16.5), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2");
      flyDoor = (await stageState(page)).stats;
    } });
    assert.equal(flyDoor.pathOk, false, "2x2 fly still respects 1-cell doorway width");
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 500, y: 500 }, { animate: false }), T.Goblin);
    await settle(page);
    let flyProp = null;
    await drag(page, await cellPoint(page, 5.5, 5.5, 16), await cellPoint(page, 4.5, 5.5), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2");
      flyProp = (await stageState(page)).stats;
    } });
    assert.equal(flyProp.pathOk, true, "2x2 fly can pass over interior prop (4,5)");
    await settle(page);

    // 3. TokenConfig checkbox persists `flags.foundry-isomap.semiGhost`, and 2x2 semiGhost squeezes through 1-cell doorway
    //    and over interior props while STILL blocked by closed door and solid walls!
    await page.evaluate(async id => {
      await canvas.scene.tokens.get(id).update({ x: 600, y: 1300, movementAction: null }, { animate: false });
      canvas.scene.tokens.get(id).sheet.render(true);
    }, T.Goblin);
    const sgField = `input[name="flags.${MODULE_ID}.semiGhost"]`;
    await page.waitForSelector(`.token-config ${sgField}`, { state: "attached" });
    await page.click('.token-config nav.sheet-tabs [data-tab="appearance"]');
    await page.waitForSelector(`.token-config ${sgField}`, { state: "visible" });
    await page.check(`.token-config ${sgField}`);
    await page.click('.token-config button[type="submit"]');
    await page.waitForFunction(([id, MODULE_ID]) => canvas.scene.tokens.get(id).flags[MODULE_ID]?.semiGhost === true,
      [T.Goblin, MODULE_ID]);
    await page.waitForFunction(() => !document.querySelector(".token-config"));
    await settle(page);

    // 2x2 semiGhost squeezes through 1-cell open door `hall` into Hall (6,16)!
    let sgDoor = null;
    await drag(page, await cellPoint(page, 6.5, 13.5, 16), await cellPoint(page, 6.5, 16.5), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2 && s.pathOk");
      sgDoor = (await stageState(page)).stats;
    } });
    assert.equal(sgDoor.pathOk, true, "2x2 semiGhost squeezes through 1-cell open door");
    await page.waitForFunction(id => canvas.scene.tokens.get(id).y >= 1500, T.Goblin, { timeout: 8000 });
    await settle(page);

    // 2x2 semiGhost is STILL blocked by closed `library` door and solid walls!
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 900, y: 1000 }, { animate: false }), T.Goblin);
    await settle(page);
    let sgClosed = null;
    await drag(page, await cellPoint(page, 9.5, 10.5, 16), await cellPoint(page, 12.5, 10.5), { hold: async () => {
      await waitStats(page, "s => s.pathPoints >= 2");
      sgClosed = (await stageState(page)).stats;
    } });
    assert.equal(sgClosed.pathOk, false, "2x2 semiGhost still blocked by closed door/wall");

    // PrototypeTokenConfig checkbox persists `prototypeToken.flags.foundry-isomap.semiGhost`.
    await page.evaluate(id =>
      new foundry.applications.sheets.PrototypeTokenConfig({ prototype: game.actors.get(id).prototypeToken }).render({ force: true }),
      ids.scout);
    await page.waitForSelector(`.prototype-token-config ${sgField}`, { state: "attached" });
    await page.click('.prototype-token-config nav.sheet-tabs [data-tab="appearance"]');
    await page.waitForSelector(`.prototype-token-config ${sgField}`, { state: "visible" });
    await page.check(`.prototype-token-config ${sgField}`);
    await page.click('.prototype-token-config button[type="submit"]');
    await page.waitForFunction(([id, MODULE_ID]) => game.actors.get(id).prototypeToken.flags[MODULE_ID]?.semiGhost === true,
      [ids.scout, MODULE_ID]);
    await page.evaluate(([id, MODULE_ID]) =>
      game.actors.get(id).update({ [`prototypeToken.flags.${MODULE_ID}.semiGhost`]: false }), [ids.scout, MODULE_ID]);
  });

  await run("34. extended spritesheet animations (fly, jump, teleport, stun->stunned, non-looping prone, unconscious, low-FPS idle, legacy defaults) & tile_size auto-rescaling", async () => {
    await reset({ globalLight: true });
    // 1. Extended multi-animation sheet with pairwise-disjoint RGB colors + 2 fps ambient idle + non-looping prone.
    const extRel = "isomap-tests/extended-anims.png";
    const colColors = [
      [20, 40, 250, 255], [20, 225, 95, 255],     // 0..1 idle (f0 pure blue, f1 emerald-teal, 2 fps looping)
      [50, 170, 25, 255], [50, 170, 25, 255],     // 2..3 run (dark green)
      [10, 235, 245, 255], [10, 235, 245, 255],   // 4..5 fly (pure cyan, looping)
      [250, 240, 15, 255], [250, 240, 15, 255],   // 6..7 jump (pure yellow)
      [245, 20, 235, 255], [245, 20, 235, 255],   // 8..9 teleport (magenta)
      [255, 115, 10, 255], [255, 115, 10, 255],   // 10..11 stunned (pure orange, looping)
      [145, 30, 245, 255], [145, 245, 30, 255],   // 12..13 prone (f0 violet -> f1 chartreuse, non-looping!)
      [245, 20, 25, 255],                         // 14 unconscious (pure red)
    ];
    const isIdle0 = c => c[2] > 170 && c[0] < 70 && c[1] < 90;
    const isIdle1 = c => c[1] > 165 && c[0] < 65 && c[2] > 55 && c[2] < 140;
    const isCyan = c => c[1] > 170 && c[2] > 170 && c[0] < 65;
    const isYellow = c => c[0] > 180 && c[1] > 175 && c[2] < 60;
    const isOrange = c => c[0] > 185 && c[1] > 70 && c[1] < 155 && c[2] < 55;
    const isProneEnd = c => c[1] > 180 && c[0] > 95 && c[0] < 185 && c[2] < 65;
    const isRed = c => c[0] > 180 && c[1] < 65 && c[2] < 65;
    publish(dataPath, extRel, spritesheet({
      frame: [64, 64], anchor: [32, 56], facings: ["s"],
      animations: {
        idle: { start: 0, count: 2, fps: 2 },
        run: { start: 2, count: 2, fps: 12 },
        fly: { start: 4, count: 2, fps: 8 },
        jump: { start: 6, count: 2, fps: 10, loop: false },
        teleport: { start: 8, count: 2, fps: 6, loop: false },
        stunned: { start: 10, count: 2, fps: 4 },
        prone: { start: 12, count: 2, fps: 4, loop: false },
        unconscious: { start: 14, count: 1, fps: 1 },
      },
    }, 15, 1, (col, _row, lx, ly) => (Math.hypot(lx - 32, ly - 32) <= 22 ? colColors[col] : [0, 0, 0, 0])));

    // Disable flicker so ONLY ambient request_wakeup drives the quiet 2 fps idle loop.
    await page.evaluate(async ({ id, sheet, MODULE_ID }) => {
      await game.settings.set(MODULE_ID, "flicker", false);
      await canvas.scene.tokens.get(id).update({ [`flags.${MODULE_ID}.spritesheet`]: sheet }, { animate: false });
    }, { id: T.Hero, sheet: extRel, MODULE_ID });
    await zoomAt(5, 5, 5);
    await page.waitForTimeout(350);
    // Looping 2 fps idle MUST settle cleanly (uses request_wakeup, not animating=true).
    await settle(page);
    const hp = await cellPoint(page, 5, 5, 24);
    const hBox = [hp.x - 45, hp.y - 45, hp.x + 45, hp.y + 45];
    const hClip = {
      x: Math.max(0, Math.floor(hBox[0])), y: Math.max(0, Math.floor(hBox[1])),
      width: Math.ceil(hBox[2] - hBox[0]), height: Math.ceil(hBox[3] - hBox[1]),
    };
    // With flicker disabled and zero pointer/DOM activity, 2 fps idle MUST advance between frame 0 (blue) and frame 1 (emerald).
    let sawIdle0 = false, sawIdle1 = false;
    for (let i = 0; i < 12 && !(sawIdle0 && sawIdle1); i++) {
      const snap = decodeShot(await page.screenshot({ clip: hClip }));
      if (count(snap, 0, 0, snap.width, snap.height, isIdle0) > 150) sawIdle0 = true;
      if (count(snap, 0, 0, snap.width, snap.height, isIdle1) > 150) sawIdle1 = true;
      if (!(sawIdle0 && sawIdle1)) await page.waitForTimeout(160);
    }
    assert.ok(sawIdle0 && sawIdle1, `quiet 2 fps idle advances with flicker off (f0=${sawIdle0}, f1=${sawIdle1})`);

    // Multiple copies of the same 4-frame looping idle sheet desynchronize their starting frames.
    const desyncRel = "isomap-tests/desync-idle.png";
    const desyncCols = [
      [20, 40, 250, 255],   // 0: blue
      [20, 225, 95, 255],   // 1: emerald
      [255, 115, 10, 255],  // 2: orange
      [245, 20, 235, 255],  // 3: magenta
    ];
    const isDesyncMag = c => c[0] > 180 && c[2] > 170 && c[1] < 65;
    const desyncPreds = [isIdle0, isIdle1, isOrange, isDesyncMag];
    publish(dataPath, desyncRel, spritesheet({
      frame: [64, 64], anchor: [32, 56], facings: ["s"],
      animations: { idle: { start: 0, count: 4, fps: 2, loop: true }, run: { start: 0, count: 1, fps: 8 } },
    }, 4, 1, (col, _row, lx, ly) => (Math.hypot(lx - 32, ly - 32) <= 14 ? desyncCols[col] : [0, 0, 0, 0])));
    const copyCells = [[3, 2], [6, 2], [2, 3], [4, 3], [6, 3], [2, 5], [6, 5], [4, 6], [5, 6], [6, 6]];
    const copyIds = await page.evaluate(async ({ actorId, sheet, cells, MODULE_ID }) => {
      const level = canvas.level.id;
      const actor = game.actors.get(actorId);
      const docs = [];
      for (const [x, y] of cells) {
        const d = (await actor.getTokenDocument({ level, x: x * 100, y: y * 100 })).toObject();
        d.flags = { ...(d.flags ?? {}), [MODULE_ID]: { spritesheet: sheet } };
        docs.push(d);
      }
      const created = await canvas.scene.createEmbeddedDocuments("Token", docs);
      return created.map(t => t.id);
    }, { actorId: ids.goblin, sheet: desyncRel, cells: copyCells, MODULE_ID });
    try {
      await page.keyboard.press("Home");
      await page.waitForTimeout(250);
      await zoomAt(5, 5, 2);
      await page.waitForTimeout(350);
      await settle(page);
      const groupShot = decodeShot(await page.screenshot());
      const observedFrames = new Set();
      const seenPerCell = [];
      let classified = 0;
      for (const [cx, cy] of copyCells) {
        const pt = await cellPoint(page, cx, cy, 24);
        const counts = desyncPreds.map(pred => count(groupShot, pt.x - 16, pt.y - 16, pt.x + 16, pt.y + 16, pred));
        const best = counts.reduce((bi, n, i) => (n > counts[bi] ? i : bi), 0);
        seenPerCell.push({ cell: [cx, cy], counts });
        if (counts[best] > 40) {
          classified++;
          observedFrames.add(best);
        }
      }
      assert.equal(classified, copyCells.length, `all ${copyCells.length} idle copies rendered cleanly (got ${classified}: ${JSON.stringify(seenPerCell)})`);
      assert.ok(observedFrames.size >= 2, `idle copies must not stay synchronized on one frame (saw ${observedFrames.size} distinct frames)`);
    } finally {
      await page.evaluate(ids => canvas.scene.deleteEmbeddedDocuments("Token", ids), copyIds);
      await page.keyboard.press("Home");
      await page.waitForTimeout(250);
      await zoomAt(5, 5, 5);
      await settle(page);
    }

    // Native Foundry V14 `stun` condition (same status toggled by Token HUD) maps to `"stunned"` (orange).
    await page.evaluate(id => game.actors.get(id).toggleStatusEffect("stun", { active: true }), ids.hero);
    await settle(page);
    const stunShot = decodeShot(await page.screenshot({ clip: hClip }));
    assert.ok(count(stunShot, 0, 0, stunShot.width, stunShot.height, isOrange) > 150, "native V14 stun maps to orange stunned anim");
    assert.ok(count(stunShot, 0, 0, stunShot.width, stunShot.height, isProneEnd) < 10, "orange stunned is disjoint from prone");

    // Non-looping `prone` (2 frames at 4 fps, loop: false) outranks `stun`, starts at transition, and completes on chartreuse frame 1.
    await page.evaluate(id => game.actors.get(id).toggleStatusEffect("prone", { active: true }), ids.hero);
    await page.waitForTimeout(500);
    await settle(page);
    const proneShot = decodeShot(await page.screenshot({ clip: hClip }));
    assert.ok(count(proneShot, 0, 0, proneShot.width, proneShot.height, isProneEnd) > 150, "non-looping prone completes on chartreuse end frame");
    assert.ok(count(proneShot, 0, 0, proneShot.width, proneShot.height, isOrange) < 10, "prone cleanly replaces stunned");

    // `unconscious` outranks `prone` -> pure red (disjoint from prone & stunned).
    await page.evaluate(id => game.actors.get(id).toggleStatusEffect("unconscious", { active: true }), ids.hero);
    await settle(page);
    const uncShot = decodeShot(await page.screenshot({ clip: hClip }));
    assert.ok(count(uncShot, 0, 0, uncShot.width, uncShot.height, isRed) > 150, "unconscious outranks prone (pure red)");
    assert.ok(count(uncShot, 0, 0, uncShot.width, uncShot.height, isProneEnd) < 10, "unconscious cleanly replaces prone");

    // Clear conditions -> fly mode idle renders looping cyan and settles cleanly.
    await page.evaluate(async ({ aid, tid }) => {
      const a = game.actors.get(aid);
      await a.deleteEmbeddedDocuments("ActiveEffect", a.effects.map(e => e.id));
      await canvas.scene.tokens.get(tid).update({ movementAction: "fly" });
    }, { aid: ids.hero, tid: T.Hero });
    await settle(page);
    const flyShot = decodeShot(await page.screenshot({ clip: hClip }));
    assert.ok(count(flyShot, 0, 0, flyShot.width, flyShot.height, isCyan) > 150, "fly idle renders cyan");

    // Actual `jump` movement animation: set `movementAction: "jump"`, move Hero (5,5) -> (7,7), observe yellow jump frame mid-move!
    await page.evaluate(async tid => {
      await canvas.scene.tokens.get(tid).update({ movementAction: "jump" });
      canvas.scene.tokens.get(tid).object.control({ releaseOthers: true });
    }, T.Hero);
    await waitStats(page, "s => s.controlled === 1");
    const p77 = await cellPoint(page, 7, 7, 24);
    const jumpClip = {
      x: Math.max(0, Math.floor(Math.min(hp.x, p77.x) - 60)),
      y: Math.max(0, Math.floor(Math.min(hp.y, p77.y) - 60)),
      width: Math.ceil(Math.abs(p77.x - hp.x) + 120),
      height: Math.ceil(Math.abs(p77.y - hp.y) + 120),
    };
    const moveDone = drag(page, await cellPoint(page, 5, 5, 16), await cellPoint(page, 7, 7));
    let sawJumpYellow = false;
    for (let i = 0; i < 12 && !sawJumpYellow; i++) {
      await page.waitForTimeout(45);
      const jf = decodeShot(await page.screenshot({ clip: jumpClip }));
      if (count(jf, 0, 0, jf.width, jf.height, isYellow) > 100) sawJumpYellow = true;
    }
    await moveDone;
    await waitTokenCell(page, T.Hero, 7, 7);
    await settle(page);
    assert.equal(sawJumpYellow, true, "jump movement actually plays yellow jump animation");
    await page.evaluate(async tid => {
      await canvas.scene.tokens.get(tid).update({ x: 500, y: 500, movementAction: null }, { animate: false });
      canvas.tokens.releaseAll();
    }, T.Hero);
    await settle(page);

    // Legacy core animation field defaults (`idle: { count: 2 }` omitting `start`, `run: { start: 2 }` omitting `count`) load as valid multi-frame sheet.
    const legacyRel = "isomap-tests/legacy-defaults.png";
    publish(dataPath, legacyRel, spritesheet({
      frame: [64, 64], anchor: [32, 56], facings: ["s"],
      animations: {
        idle: { count: 2, fps: 4 },
        run: { start: 2, fps: 8 },
      },
    }, 3, 1, (col, _row, lx, ly) => {
      if (Math.hypot(lx - 32, ly - 32) > 22) return [0, 0, 0, 0];
      return col === 0 ? [20, 40, 250, 255] : (col === 1 ? [20, 225, 95, 255] : [250, 240, 15, 255]);
    }));
    await page.evaluate(({ id, sheet, MODULE_ID }) =>
      canvas.scene.tokens.get(id).update({ [`flags.${MODULE_ID}.spritesheet`]: sheet }, { animate: false }),
      { id: T.Hero, sheet: legacyRel, MODULE_ID });
    await page.waitForTimeout(350);
    await settle(page);
    let legacyF0 = false, legacyF1 = false;
    for (let i = 0; i < 10 && !(legacyF0 && legacyF1); i++) {
      const snap = decodeShot(await page.screenshot({ clip: hClip }));
      if (count(snap, 0, 0, snap.width, snap.height, isIdle0) > 150) legacyF0 = true;
      if (count(snap, 0, 0, snap.width, snap.height, isIdle1) > 150) legacyF1 = true;
      if (!(legacyF0 && legacyF1)) await page.waitForTimeout(100);
    }
    assert.ok(legacyF0 && legacyF1, `legacy omitted start/count defaults animate both idle frames (f0=${legacyF0}, f1=${legacyF1})`);
    await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "flicker", true), MODULE_ID);

    // 2. `tile_size` auto-rescaling: native 128 vs 4x downscale (512) vs 2x upscale (64) + alpha-edge cleanliness + extreme clamp + invalid fallback.
    const discSheet = (fw, fh, tileSize) => spritesheet({
      frame: [fw, fh], anchor: [fw / 2, fh * 0.875], facings: ["s"], tile_size: tileSize,
      animations: { idle: { start: 0, count: 1, fps: 1 }, run: { start: 0, count: 1, fps: 1 } },
    }, 1, 1, (_c, _r, lx, ly) => {
      const rx = (lx + 0.5 - fw / 2) / (fw * 0.35);
      const ry = (ly + 0.5 - fh * 0.45) / (fh * 0.35);
      return rx * rx + ry * ry <= 1.0 ? [20, 230, 210, 255] : [0, 0, 0, 0];
    });
    const rel128 = "isomap-tests/ts-128.png";
    const rel512 = "isomap-tests/ts-512.png";
    const rel64 = "isomap-tests/ts-64.png";
    const relExtreme = "isomap-tests/ts-1-extreme.png";
    const relInvalid = "isomap-tests/ts-invalid.png";
    publish(dataPath, rel128, discSheet(64, 64, 128));
    publish(dataPath, rel512, discSheet(256, 256, 512));
    publish(dataPath, rel64, discSheet(32, 32, 64));
    publish(dataPath, relExtreme, spritesheet({
      frame: [64, 96], anchor: [32, 84], facings: ["s"], tile_size: 1,
      animations: { idle: { start: 0, count: 1, fps: 1 }, run: { start: 0, count: 1, fps: 1 } },
    }, 4, 8, (_c, _r, lx, ly) => (lx >= 12 && lx < 52 && ly >= 12 && ly < 84 ? [20, 230, 210, 255] : [0, 0, 0, 0])));
    publish(dataPath, relInvalid, discSheet(64, 64, -5));

    await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: null }), T.Hero);
    const measureTeal = async sheetPath => {
      await page.evaluate(({ id, sheet, MODULE_ID }) =>
        canvas.scene.tokens.get(id).update({ [`flags.${MODULE_ID}.spritesheet`]: sheet }, { animate: false }),
        { id: T.Hero, sheet: sheetPath, MODULE_ID });
      await page.waitForTimeout(450);
      await settle(page);
      const img = await page.screenshot().then(decodeShot);
      const teal = count(img, hp.x - 90, hp.y - 90, hp.x + 90, hp.y + 90, c => c[1] > 160 && c[2] > 150 && c[0] < 90);
      const darkFringe = count(img, hp.x - 90, hp.y - 90, hp.x + 90, hp.y + 90, c => luma(c) < 25);
      return { teal, darkFringe };
    };
    const m128 = await measureTeal(rel128);
    const m512 = await measureTeal(rel512);
    const m64 = await measureTeal(rel64);
    assert.ok(m128.teal > 300, `native tile_size=128 renders teal disc (${m128.teal})`);
    assert.ok(Math.abs(m512.teal - m128.teal) / m128.teal < 0.15, `4x downscale matches native size (${m512.teal} vs ${m128.teal})`);
    assert.ok(Math.abs(m64.teal - m128.teal) / m128.teal < 0.15, `2x upscale matches native size (${m64.teal} vs ${m128.teal})`);
    assert.ok(m512.darkFringe <= m128.darkFringe + 15, `downscale has clean premultiplied alpha edge (dark=${m512.darkFringe} vs ${m128.darkFringe})`);

    // Extreme tile_size: 1 clamps safely via preflight (no OOM/crash) and emits SheetRescaleClamped warning.
    await page.evaluate(() => ui.notifications.clear());
    await page.evaluate(({ id, sheet, MODULE_ID }) =>
      canvas.scene.tokens.get(id).update({ [`flags.${MODULE_ID}.spritesheet`]: sheet }, { animate: false }),
      { id: T.Hero, sheet: relExtreme, MODULE_ID });
    await page.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
      .some(n => /rescale|clamped|tile_size|limit/i.test(n.textContent)), null, { timeout: 6000 });
    await settle(page);
    assert.equal((await stageState(page)).phase.state, "ready", "extreme tile_size=1 does not crash renderer");
    assert.ok((await notifications(page)).some(n => /rescale|clamped|tile_size|limit/i.test(n)),
      `expected clamp warning, got: ${(await notifications(page)).join(" | ")}`);

    // Invalid tile_size: -5 falls back cleanly to unscaled display.
    const mBad = await measureTeal(relInvalid);
    assert.ok(mBad.teal > 300 && (await stageState(page)).phase.state === "ready", `invalid tile_size falls back cleanly (${mBad.teal})`);
  });

  await run("35. spell area templates: circles/cones/lines, Escape cancel, UI delete, GM+2 players auth/caps/concurrency, multi-level predicate, V14 Regions, fog clipping & MODE_BLANK", async () => {
    await reset({ globalLight: true });
    // 0. Escape cancels an in-progress held template drag cleanly without placing a template, restarting drag, or opening ui.menu!
    await page.click('#scene-controls button.tool[data-tool="templateCircle"]');
    await waitStats(page, "s => s.tool === 'templateCircle'");
    const tFrom = await cellPoint(page, 5, 5);
    const tTo = await cellPoint(page, 7, 5);
    await moveTo(page, tFrom, 3);
    await page.mouse.down({ button: "left" });
    try {
      await moveTo(page, tTo, 6);
      await waitStats(page, "s => s.gesture === 5");
      await page.keyboard.press("Escape");
      await waitStats(page, "s => s.tool === 'select' && s.gesture === 0");
      // Continuing to move while left button is still held MUST NOT start another gesture or place a template on release!
      await moveTo(page, await cellPoint(page, 6, 6), 4);
      await page.waitForTimeout(100);
      assert.equal((await stageState(page)).stats.gesture, 0, "held button after Escape cancel stays ignored until release");
    } finally {
      await page.mouse.up({ button: "left" });
    }
    await page.waitForTimeout(150);
    assert.equal((await stageState(page)).stats.templates, 0, "cancelled template drag placed 0 templates");
    assert.equal(await page.evaluate(() => Boolean(ui.menu?.rendered)), false, "Escape cancelling template drag did not open main menu");

    // 1. GM toolbar tools, floating options pill, placement, rendering, UI right-click/pill removal, and clear.
    await page.click('#scene-controls button.tool[data-tool="templateCircle"]');
    await waitStats(page, "s => s.tool === 'templateCircle'");
    await drag(page, await cellPoint(page, 5, 5), await cellPoint(page, 7, 5));
    await waitStats(page, "s => s.templates === 1");

    await page.click('#scene-controls button.tool[data-tool="templateCone"]');
    await waitStats(page, "s => s.tool === 'templateCone'");
    await page.waitForSelector(".isomap-template-options:not([hidden])");
    await page.click('.isomap-template-options button.isomap-template-opt[data-value="90"]');
    await drag(page, await cellPoint(page, 4, 6), await cellPoint(page, 7, 6));
    await waitStats(page, "s => s.templates === 2");

    await page.click('#scene-controls button.tool[data-tool="templateLine"]');
    await waitStats(page, "s => s.tool === 'templateLine'");
    await page.waitForSelector('.isomap-template-options button.isomap-template-opt[data-value="2"]');
    await page.click('.isomap-template-options button.isomap-template-opt[data-value="2"]');
    await drag(page, await cellPoint(page, 3, 3), await cellPoint(page, 7, 3));
    await waitStats(page, "s => s.templates === 3");
    await settle(page);
    await shot(page, "35-templates-full");

    // Verify stored template parameters & levelId scoping.
    const activeLevelId = await page.evaluate(() => canvas.level.id);
    const gmStored = await page.evaluate(MODULE_ID => Object.values(canvas.scene.getFlag(MODULE_ID, "templates") ?? {}), MODULE_ID);
    assert.equal(gmStored.length, 3);
    assert.ok(gmStored.every(t => typeof t.levelId === "string" && t.levelId === activeLevelId), "every template is level-scoped");
    assert.ok(gmStored.some(t => t.kind === "cone" && t.angle === 90), "cone angle persisted");
    assert.ok(gmStored.some(t => t.kind === "line" && t.width === 2), "line width persisted");

    // Actual UI deletion: right-click inside circle in template tool deletes it; left-click delete pill deletes another!
    await click(page, await cellPoint(page, 5, 5), { button: "right" });
    await waitStats(page, "s => s.templates === 2");
    await page.click('#scene-controls button.tool[data-tool="select"]');
    await waitStats(page, "s => s.tool === 'select'");
    // Hover and click the delete pill on the line template anchored at its origin (3, 3).
    const linePillPt = await cellPoint(page, 3, 3);
    await moveTo(page, linePillPt, 4);
    await waitStats(page, "s => s.hoverTemplate !== ''");
    await click(page, linePillPt);
    await waitStats(page, "s => s.templates === 1");

    // Clear Templates toolbar button clears remaining template for GM.
    await page.click('#scene-controls button.tool[data-tool="clearTemplates"]');
    await waitStats(page, "s => s.templates === 0");

    // Same footprint, same IDs and colors, opposite creation order. The last layer must be
    // both visibly on top and the one removed by a right-click away from the label.
    await page.click('#scene-controls button.tool[data-tool="templateCircle"]');
    await waitStats(page, "s => s.tool === 'templateCircle' && s.mode === 'full'");
    const overlap = await cellPoint(page, 6, 5);
    const stack = async order => {
      await page.evaluate(async ({ module, order }) => {
        for (const id of order) {
          await canvas.scene.update({ [`flags.${module}.templates.${id}`]: {
            levelId: canvas.level.id, author: game.user.id, kind: "circle", x: 5, y: 5,
            distance: 2.5, angle: 0, rotation: 0, width: 0, color: id === "zRed" ? "#ff0000" : "#00ff00",
          } });
        }
      }, { module: MODULE_ID, order });
      await waitStats(page, "s => s.templates === 2");
      await page.mouse.move(720, 860);
      await settle(page);
      const rgb = mean(decodeShot(await page.screenshot()), overlap.x, overlap.y, 3);
      await click(page, overlap, { button: "right" });
      await waitStats(page, "s => s.templates === 1");
      const kept = await page.evaluate(module => Object.keys(canvas.scene.getFlag(module, "templates")), MODULE_ID);
      assert.deepEqual(kept, [order[0]], "the topmost template was removed");
      await click(page, overlap, { button: "right" });
      await waitStats(page, "s => s.templates === 0");
      return rgb;
    };
    const greenTop = await stack(["zRed", "aGreen"]);
    const redTop = await stack(["aGreen", "zRed"]);
    assert.ok(greenTop[1] > redTop[1] + 5 && redTop[0] > greenTop[0] + 5,
      `overlay paint follows insertion order: ${greenTop} vs ${redTop}`);
    await page.click('#scene-controls button.tool[data-tool="select"]');
    await waitStats(page, "s => s.tool === 'select'");

    // 2. GM + two Players: auth, spoofed/cross-player delete, pause, clear isolation, hidden-nav Scene, concurrent adds & 7/8 cap.
    const p2Id = await page.evaluate(async goblinActorId => {
      const u = await User.create({ name: "Player Two", role: CONST.USER_ROLES.PLAYER });
      const actor = game.actors.get(goblinActorId);
      await actor.update({ ownership: { ...actor.ownership, [u.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER } });
      await u.update({ character: actor.id });
      return u.id;
    }, ids.goblin);

    const extraScenes = [];
    const player1 = await join(browser, "Player One");
    const player2 = await join(browser, "Player Two");
    const p1 = player1.page;
    const p2 = player2.page;
    try {
      await waitStage(p1, ids.iso);
      await waitStage(p2, ids.iso);

      // P1 places a circle template -> visible to GM, P1, and P2; author derived from authenticated caller.
      await p1.click('#scene-controls button.tool[data-tool="templateCircle"]');
      await waitStats(p1, "s => s.tool === 'templateCircle'");
      await drag(p1, await cellPoint(p1, 5, 5), await cellPoint(p1, 6, 5));
      await waitStats(page, "s => s.templates === 1");
      await waitStats(p1, "s => s.templates === 1");
      await waitStats(p2, "s => s.templates === 1");
      const p1Entries = await page.evaluate(MODULE_ID => Object.entries(canvas.scene.getFlag(MODULE_ID, "templates") ?? {}), MODULE_ID);
      assert.equal(p1Entries.length, 1);
      const [p1TplId, p1Tpl] = p1Entries[0];
      assert.ok(typeof p1TplId === "string" && p1TplId.length > 0, `template stored under real ID key (${p1TplId})`);
      assert.equal(p1Tpl.author, ids.player, "GM derived author from authenticated caller");
      const levelId = await page.evaluate(() => canvas.level.id);

      // P2 spoofed / cross-player delete using REAL template ID is rejected AND template persists!
      const crossDel = await p2.evaluate(({ sceneId, levelId, tplId, spoofAuthor }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "delete", scene: sceneId, levelId, id: tplId, author: spoofAuthor, user: spoofAuthor,
        }), { sceneId: ids.iso, levelId, tplId: p1TplId, spoofAuthor: ids.player });
      assert.deepEqual(crossDel, { ok: false, code: "denied" }, "cross-player spoofed delete denied with real ID");
      const stillAfterCross = await page.evaluate(({ MODULE_ID, id }) => Boolean(canvas.scene.getFlag(MODULE_ID, "templates")?.[id]),
        { MODULE_ID, id: p1TplId });
      assert.equal(stillAfterCross, true, "template persists after cross-player delete rejection");

      // Paused player add AND own delete (with real ID) are BOTH rejected, and template persists!
      await page.evaluate(() => game.togglePause(true, { broadcast: true }));
      await p1.waitForFunction(() => game.paused);
      const pausedAdd = await p1.evaluate(({ sceneId, levelId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 2 },
        }), { sceneId: ids.iso, levelId });
      assert.deepEqual(pausedAdd, { ok: false, code: "paused" }, "paused player add rejected");
      const pausedDel = await p1.evaluate(({ sceneId, levelId, tplId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "delete", scene: sceneId, levelId, id: tplId,
        }), { sceneId: ids.iso, levelId, tplId: p1TplId });
      assert.deepEqual(pausedDel, { ok: false, code: "paused" }, "paused player delete rejected");
      assert.equal(await page.evaluate(({ MODULE_ID, id }) => Boolean(canvas.scene.getFlag(MODULE_ID, "templates")?.[id]),
        { MODULE_ID, id: p1TplId }), true, "template persists after paused delete rejection");
      await page.evaluate(() => game.togglePause(false, { broadcast: true }));
      await p1.waitForFunction(() => !game.paused);

      // Positive own delete with real ID succeeds and actually removes the stored template!
      const ownDel = await p1.evaluate(({ sceneId, levelId, tplId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "delete", scene: sceneId, levelId, id: tplId,
        }), { sceneId: ids.iso, levelId, tplId: p1TplId });
      assert.deepEqual(ownDel, { ok: true }, "positive own delete succeeds with real ID");
      await waitStats(page, "s => s.templates === 0");
      assert.equal(await page.evaluate(({ MODULE_ID, id }) => Boolean(canvas.scene.getFlag(MODULE_ID, "templates")?.[id]),
        { MODULE_ID, id: p1TplId }), false, "deleted template removed from scene flag");

      // Re-add one template each for P1, GM, and P2 -> P1 clear deletes ONLY P1's template!
      await p1.evaluate(({ sceneId, levelId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1.5 },
        }), { sceneId: ids.iso, levelId });
      await page.evaluate(({ sceneId, levelId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 4, y: 4, distance: 1.5 },
        }), { sceneId: ids.iso, levelId });
      await p2.evaluate(({ sceneId, levelId }) =>
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 3, y: 6, distance: 1.5 },
        }), { sceneId: ids.iso, levelId });
      await waitStats(page, "s => s.templates === 3");
      await p1.click('#scene-controls button.tool[data-tool="clearTemplates"]');
      await waitStats(page, "s => s.templates === 2");
      const remainingAuthors = await page.evaluate(MODULE_ID =>
        Object.values(canvas.scene.getFlag(MODULE_ID, "templates") ?? {}).map(t => t.author), MODULE_ID);
      assert.ok(!remainingAuthors.includes(ids.player) && remainingAuthors.includes(p2Id),
        `P1 clear left GM and P2 templates intact (${remainingAuthors.join(",")})`);

      // Simultaneous concurrent P1 + P2 adds under cap: BOTH survive!
      await page.click('#scene-controls button.tool[data-tool="clearTemplates"]');
      await waitStats(page, "s => s.templates === 0");
      const [r1, r2] = await Promise.all([
        p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
        }), { sceneId: ids.iso, levelId }),
        p2.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 3, y: 6, distance: 1 },
        }), { sceneId: ids.iso, levelId }),
      ]);
      assert.ok(r1.ok && r2.ok, "concurrent P1+P2 adds both succeed");
      await waitStats(page, "s => s.templates === 2");

      // Simultaneous concurrent adds at 7/8 player cap: exactly #8 succeeds and #9 fails with `limit`!
      for (let i = 0; i < 6; i++) {
        const res = await p1.evaluate(({ sceneId, levelId, i }) => game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 3 + (i % 4), y: 3, distance: 1 },
        }), { sceneId: ids.iso, levelId, i });
        assert.equal(res.ok, true, `P1 template ${i + 2} added`);
      }
      const [raceA, raceB] = await p1.evaluate(({ sceneId, levelId }) => Promise.all([
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 6, distance: 1 },
        }),
        game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 6, y: 6, distance: 1 },
        }),
      ]), { sceneId: ids.iso, levelId });
      assert.equal([raceA.ok, raceB.ok].filter(Boolean).length, 1, `exactly 1 of 2 simultaneous adds at 7/8 cap succeeds`);
      assert.equal([raceA, raceB].find(r => !r.ok)?.code, "limit", "9th template rejected with code=limit");
      const p1Count = await page.evaluate(({ MODULE_ID, p1Id }) =>
        Object.values(canvas.scene.getFlag(MODULE_ID, "templates") ?? {}).filter(t => t.author === p1Id).length,
        { MODULE_ID, p1Id: ids.player });
      assert.equal(p1Count, 8, `serialized quota caps P1 at 8 (got ${p1Count})`);

      // Hidden-but-in-navigation Scene rejected for non-GM!
      const hiddenNav = await page.evaluate(async bundle => {
        const s = await Scene.create({
          name: "HiddenNav", active: false, navigation: true, ownership: { default: 0 },
          padding: 0, width: 2400, height: 2400,
          grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
          levels: [{ name: "Ground", background: { src: `#${bundle}` } }],
        });
        return { sceneId: s.id, levelId: s.levels.contents[0].id };
      }, BUNDLE);
      extraScenes.push(hiddenNav.sceneId);
      const hiddenRes = await p1.evaluate(arg => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: arg.sceneId, levelId: arg.levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
      }), hiddenNav);
      assert.deepEqual(hiddenRes, { ok: false, code: "denied" }, "hidden-but-in-navigation Scene denied to non-GM");

      // 3. Multi-level scoping & #12 caller-Level predicate (both opposite cases + non-iso Level).
      const multi = await page.evaluate(async ({ bundle, heroActorId }) => {
        const s = await Scene.create({
          name: "MultiIso", active: false, navigation: true, tokenVision: true,
          ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
          padding: 0, width: 2400, height: 2400,
          grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
          levels: [
            { name: "Level A", background: { src: `#${bundle}` } },
            { name: "Level B", background: { src: `#${bundle}` } },
            { name: "Level C Plain", background: { src: "" } },
          ],
        });
        const [lvlA, lvlB, lvlC] = s.levels.contents;
        const hero = game.actors.get(heroActorId);
        await s.createEmbeddedDocuments("Token", [
          { ...(await hero.getTokenDocument({ x: 500, y: 500, level: lvlB.id })).toObject(), x: 500, y: 500, level: lvlB.id },
        ]);
        return { sceneId: s.id, lvlA: lvlA.id, lvlB: lvlB.id, lvlC: lvlC.id };
      }, { bundle: BUNDLE, heroActorId: ids.hero });
      extraScenes.push(multi.sceneId);

      // tokenVision: true & P1 has OBSERVER token ONLY on Level B -> Level A (initialLevel) DENIED, Level B ALLOWED, Level C (non-iso) DENIED!
      const denyA = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlA });
      assert.deepEqual(denyA, { ok: false, code: "denied" }, "tokenVision:true denies initialLevel A when caller has token on B");
      const allowB1 = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlB });
      const allowB2 = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "cone", x: 6, y: 5, distance: 2, angle: 60, rotation: 90 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlB });
      assert.ok(allowB1.ok && allowB2.ok, "tokenVision:true allows 2 distinct templates on Level B where caller has OBSERVER token");
      const denyC = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlC });
      assert.deepEqual(denyC, { ok: false, code: "denied" }, "non-isometric Level C rejected");

      // Flip tokenVision: false -> Level A NOW ALLOWED (place 1 distinct line template); non-isometric Level C STILL DENIED!
      await page.evaluate(id => game.scenes.get(id).update({ tokenVision: false }), multi.sceneId);
      const allowANoVis = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "line", x: 6, y: 6, distance: 3, width: 1, rotation: 0 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlA });
      assert.equal(allowANoVis.ok, true, "tokenVision:false allows all isometric levels");
      const denyCNoVis = await p1.evaluate(({ sceneId, levelId }) => game.users.activeGM.query("foundry-isomap.template", {
        op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 5, y: 5, distance: 1 },
      }), { sceneId: multi.sceneId, levelId: multi.lvlC });
      assert.deepEqual(denyCNoVis, { ok: false, code: "denied" }, "non-isometric Level C still rejected with tokenVision:false");

      // Distinct Level A (1 line) vs Level B (2 circle+cone) isolation on render!
      await viewScene(page, multi.sceneId);
      await waitStage(page, multi.sceneId);
      assert.equal((await stageState(page)).stats.templates, 1, "Level A renders ONLY its 1 template (Level B's 2 hidden)");
      const multiStored = await page.evaluate(({ sid, MODULE_ID }) => Object.values(game.scenes.get(sid).getFlag(MODULE_ID, "templates") ?? {}),
        { sid: multi.sceneId, MODULE_ID });
      assert.equal(multiStored.filter(t => t.levelId === multi.lvlA).length, 1, "Level A has 1 stored template");
      assert.equal(multiStored.filter(t => t.levelId === multi.lvlB).length, 2, "Level B retains its 2 stored templates");
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);

      // 4. V14 RegionDocument visibility projection (ALWAYS vs GAMEMASTER vs hidden vs OBSERVER vs other Level).
      const regScene = await page.evaluate(async ({ bundle }) => {
        const s = await Scene.create({
          name: "RegionIso", active: false, navigation: true, tokenVision: false,
          ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
          padding: 0, width: 2400, height: 2400,
          grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
          levels: [{ name: "L1", background: { src: "" } }, { name: "L2", background: { src: "" } }],
        });
        const [l1, l2] = s.levels.contents;
        await s.createEmbeddedDocuments("Region", [
          { name: "PublicAlways", levels: [l1.id], visibility: CONST.REGION_VISIBILITY.ALWAYS, hidden: false,
            shapes: [{ type: "circle", x: 550, y: 550, radius: 150 }] },
          { name: "GmOnly", levels: [l1.id], visibility: CONST.REGION_VISIBILITY.GAMEMASTER, hidden: false,
            shapes: [{ type: "circle", x: 650, y: 550, radius: 150 }] },
          { name: "HiddenAlways", levels: [l1.id], visibility: CONST.REGION_VISIBILITY.ALWAYS, hidden: true,
            shapes: [{ type: "circle", x: 750, y: 550, radius: 150 }] },
          { name: "ObserverRestricted", levels: [l1.id], visibility: CONST.REGION_VISIBILITY.OBSERVER, hidden: false,
            ownership: { default: 0 }, shapes: [{ type: "circle", x: 450, y: 550, radius: 150 }] },
          { name: "OtherLevel", levels: [l2.id], visibility: CONST.REGION_VISIBILITY.ALWAYS, hidden: false,
            shapes: [{ type: "circle", x: 550, y: 550, radius: 150 }] },
        ]);
        await s.updateEmbeddedDocuments("Level", [{ _id: l1.id, "background.src": `#${bundle}` }]);
        return s.id;
      }, { bundle: BUNDLE });
      extraScenes.push(regScene);
      await viewScene(page, regScene);
      await waitStage(page, regScene);
      await viewScene(p1, regScene);
      await waitStage(p1, regScene);
      assert.equal((await stageState(page)).stats.templates, 4, "GM sees all 4 Level-1 Regions (not Level-2)");
      assert.equal((await stageState(p1)).stats.templates, 1, "Player One sees ONLY PublicAlways Level-1 Region");
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await viewScene(p1, ids.iso);
      await waitStage(p1, ids.iso);

      // 5. Partial fog boundary (including small radius-0.75 circle on closed-door fog edge) & MODE_BLANK suppression!
      await page.click('#scene-controls button.tool[data-tool="clearTemplates"]');
      await waitStats(page, "s => s.templates === 0");
      await p1.click('#scene-controls button.tool[data-tool="select"]');
      await page.evaluate(async ({ h, isoId }) => {
        await game.scenes.get(isoId).update({
          "environment.darknessLevel": 0.85, "environment.globalLight.enabled": false, tokenVision: true,
          "fog.mode": CONST.FOG_EXPLORATION_MODES.DISABLED,
        });
        await canvas.scene.tokens.get(h).update({ x: 900, y: 1000, rotation: 270, "sight.range": 30, "sight.angle": 360 }, { animate: false });
      }, { h: T.Hero, isoId: ids.iso });
      await p1.waitForFunction(h => canvas.scene?.tokens?.get(h)?.x === 900
        && canvas.scene?.environment?.globalLight?.enabled === false, T.Hero);
      await p1.waitForTimeout(200);
      await p1.evaluate(id => canvas.scene.tokens.get(id).object?.control({ releaseOthers: true }), T.Hero);
      await waitStats(p1, "s => s.mode === 'sight' && s.viewers === 1");
      await p1.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await p1.waitForTimeout(150);
      await settle(p1);
      // Zoom Player One onto the corridor/library closed door boundary: (10,10) is known, (11,10) across closed door is completely unseen!
      const p1DoorCursor = await cellPoint(p1, 10.5, 10);
      await p1.mouse.move(p1DoorCursor.x, p1DoorCursor.y);
      for (let i = 0; i < 6; i++) {
        await p1.mouse.wheel(0, -120);
        await p1.waitForTimeout(35);
      }
      await p1.mouse.move(720, 860);
      await settle(p1);
      const beforeFogTpl = await p1.screenshot().then(decodeShot);

      // Place a bright neon-green radius-0.75 circle at (10,10) AND a larger radius-2.5 circle straddling into unseen Library (11..13, 10).
      await page.evaluate(async ({ sceneId, levelId }) => {
        await game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 10, y: 10, distance: 0.75, color: "#00ff00" },
        });
        await game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 10, y: 10, distance: 2.5, color: "#00ff00" },
        });
      }, { sceneId: ids.iso, levelId });
      await waitStats(p1, "s => s.templates === 2");
      await settle(p1);
      const withFogTpl = await shot(p1, "35-templates-fog-clipped");

      // Known cell (10,10) MUST show green template pixels!
      const knownPt = await cellPoint(p1, 10, 10);
      const greenKnown = count(withFogTpl, knownPt.x - 40, knownPt.y - 25, knownPt.x + 40, knownPt.y + 25,
        c => c[1] > c[0] + 25 && c[1] > c[2] + 25);
      assert.ok(greenKnown > 30, `visible cell (10,10) renders clipped green template (${greenKnown} px)`);

      // Contiguous strip of actual unknown-side pixels RIGHT alongside the shared closed-door edge (x_g in [10.58, 11.45], y_g in [9.55, 10.45]):
      // MUST leak ZERO green fill/stroke/AA pixels and be byte-identical to `beforeFogTpl`!
      const p1View = (await stageState(p1)).view;
      const seamMinX = Math.floor(Math.min(
        (await cellPoint(p1, 10.58, 9.55)).x, (await cellPoint(p1, 10.58, 10.45)).x,
        (await cellPoint(p1, 11.45, 9.55)).x, (await cellPoint(p1, 11.45, 10.45)).x,
      ));
      const seamMaxX = Math.ceil(Math.max(
        (await cellPoint(p1, 10.58, 9.55)).x, (await cellPoint(p1, 10.58, 10.45)).x,
        (await cellPoint(p1, 11.45, 9.55)).x, (await cellPoint(p1, 11.45, 10.45)).x,
      ));
      const seamMinY = Math.floor(Math.min(
        (await cellPoint(p1, 10.58, 9.55)).y, (await cellPoint(p1, 10.58, 10.45)).y,
        (await cellPoint(p1, 11.45, 9.55)).y, (await cellPoint(p1, 11.45, 10.45)).y,
      ));
      const seamMaxY = Math.ceil(Math.max(
        (await cellPoint(p1, 10.58, 9.55)).y, (await cellPoint(p1, 10.58, 10.45)).y,
        (await cellPoint(p1, 11.45, 9.55)).y, (await cellPoint(p1, 11.45, 10.45)).y,
      ));
      let seamSamples = 0, seamLeaked = 0, seamDiff = 0;
      for (let py = Math.max(0, seamMinY); py <= Math.min(withFogTpl.height - 1, seamMaxY); py++) {
        for (let px = Math.max(0, seamMinX); px <= Math.min(withFogTpl.width - 1, seamMaxX); px++) {
          const ix = p1View.camX + (px - p1View.width / 2) / p1View.zoom;
          const iy = p1View.camY + (py - p1View.height / 2) / p1View.zoom;
          const a = ix / p1View.halfW, b = iy / p1View.halfH;
          const gx = (a + b) / 2, gy = (b - a) / 2;
          if (gx >= 10.58 && gx <= 11.45 && gy >= 9.55 && gy <= 10.45) {
            seamSamples++;
            const o = (py * withFogTpl.width + px) * 4;
            const r = withFogTpl.pixels[o], g = withFogTpl.pixels[o + 1], bl = withFogTpl.pixels[o + 2];
            if (g > r + 8 && g > bl + 8) seamLeaked++;
            if (r !== beforeFogTpl.pixels[o] || g !== beforeFogTpl.pixels[o + 1] || bl !== beforeFogTpl.pixels[o + 2]) seamDiff++;
          }
        }
      }
      assert.ok(seamSamples > 400, `sampled dense contiguous unknown-side edge strip (${seamSamples} px)`);
      assert.equal(seamLeaked, 0, `unknown-side seam strip leaked 0 green pixels (leaked=${seamLeaked})`);
      assert.equal(seamDiff, 0, `unknown-side seam strip is 100% byte-identical across boundary (diff=${seamDiff} px)`);

      // Low-zoom pill & stroke containment: zoom out to fitView where pill spans multiple cells across the fog edge -> ZERO bleed into unseen Library!
      await p1.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await p1.waitForTimeout(150);
      await settle(p1);
      const lowZoomWith = await p1.screenshot().then(decodeShot);
      await page.click('#scene-controls button.tool[data-tool="clearTemplates"]');
      await waitStats(p1, "s => s.templates === 0");
      await settle(p1);
      const lowZoomWithout = await p1.screenshot().then(decodeShot);
      const lowUnseen11 = await cellPoint(p1, 11.3, 10);
      const lowUnseen12 = await cellPoint(p1, 12, 10);
      const lowDiff11 = difference(lowZoomWithout, lowZoomWith, lowUnseen11.x - 14, lowUnseen11.y - 10, lowUnseen11.x + 14, lowUnseen11.y + 10);
      const lowDiff12 = difference(lowZoomWithout, lowZoomWith, lowUnseen12.x - 18, lowUnseen12.y - 12, lowUnseen12.x + 18, lowUnseen12.y + 12);
      assert.equal(lowDiff11 + lowDiff12, 0, `low-zoom pill/stroke leaks 0 pixels into unseen Library (d11=${lowDiff11}, d12=${lowDiff12})`);
      // Re-add templates briefly before MODE_BLANK test so MODE_BLANK actively suppresses live templates.
      await page.evaluate(async ({ sceneId, levelId }) => {
        await game.users.activeGM.query("foundry-isomap.template", {
          op: "add", scene: sceneId, levelId, template: { kind: "circle", x: 10, y: 10, distance: 2.5, color: "#00ff00" },
        });
      }, { sceneId: ids.iso, levelId });
      await waitStats(p1, "s => s.templates === 1");

      // MODE_BLANK suppresses all template geometry completely.
      await page.evaluate(id => game.actors.get(id).createEmbeddedDocuments("ActiveEffect",
        [{ name: "Burrowed", img: "icons/svg/mole.svg", statuses: [CONFIG.specialStatusEffects.BURROW] }]), ids.hero);
      await waitStats(p1, "s => s.mode === 'blank'");
      await settle(p1);
      const blankShot = await p1.screenshot().then(decodeShot);
      const blankGreen = count(blankShot, 150, 100, 1250, 800, c => c[1] > c[0] + 30 && c[1] > c[2] + 30 && c[1] > 80);
      assert.equal(blankGreen, 0, `MODE_BLANK suppresses all template pixels (got ${blankGreen})`);
    } finally {
      await player1.context.close();
      await player2.context.close();
      await page.evaluate(async ({ extraScenes, p2Id, goblinActorId, heroActorId }) => {
        const hero = game.actors.get(heroActorId);
        const effs = hero?.effects.map(e => e.id) ?? [];
        if (effs.length) await hero.deleteEmbeddedDocuments("ActiveEffect", effs);
        for (const sid of extraScenes) {
          const s = game.scenes.get(sid);
          if (s) await s.delete();
        }
        const goblin = game.actors.get(goblinActorId);
        if (goblin) await goblin.update({ [`ownership.${p2Id}`]: new foundry.data.operators.ForcedDeletion() });
        const u = game.users.get(p2Id);
        if (u) await u.delete();
      }, { extraScenes, p2Id, goblinActorId: ids.goblin, heroActorId: ids.hero });
    }
  });

  await runV2Tests({ run, browser, page, ids, reset, select_, zoomAt, colorAt });

  async function withFixtureScene(name, bundle, cols, rows, body) {
    const path = `isomap-tests/${name}.zip`;
    publish(dataPath, path, bundle);
    const id = await page.evaluate(async ({ name, path, cols, rows }) => (await Scene.create({
      name, padding: 0, width: cols * 100, height: rows * 100, tokenVision: true,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      environment: { darknessLevel: 1, globalLight: { enabled: false } },
      fog: { mode: CONST.FOG_EXPLORATION_MODES.INDIVIDUAL },
      levels: [{ name: "Ground", background: { src: `#${path}` } }],
    })).id, { name, path, cols, rows });
    try {
      await viewScene(page, id);
      await waitStage(page, id);
      await page.mouse.move(720, 860);
      await body();
    } finally {
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await page.evaluate(id => game.scenes.get(id).delete(), id);
    }
  }

  await run("51. GM Global Light: local full-map illumination, selection, performance metrics, privacy and stacked toolbar", async () => {
    const checkMetrics = async (client, gm) => {
      const bar = client.locator(".isomap-perf-bar");
      const toggle = bar.locator(".isomap-perf-toggle");
      const readout = bar.locator(".isomap-perf-readout");
      const copy = bar.locator(".isomap-perf-copy");
      const enabled = () => client.evaluate(id => game.settings.get(id, "perfMetrics"), MODULE_ID);
      assert.equal(await enabled(), false);
      assert.equal(await bar.isVisible(), gm);
      assert.equal(await readout.isVisible(), false);
      assert.equal(await copy.isVisible(), false);
      assert.equal((await stageState(client)).perf, undefined);
      if (gm) {
        assert.equal(await toggle.getAttribute("aria-pressed"), "false");
        await toggle.click();
      } else {
        await client.evaluate(id => game.settings.set(id, "perfMetrics", true), MODULE_ID);
      }
      await client.waitForFunction(id => !!game.modules.get(id).api.stage.state.perf, MODULE_ID);
      // Generate real input frames even with idle lights. Require a subsequent sample, not
      // just the first report (which has no inter-frame interval yet).
      await moveTo(client, { x: 735, y: 525 }, 25);
      await client.waitForFunction(id => game.modules.get(id).api.stage.state.perf?.dtP50 > 0, MODULE_ID);
      assert.equal(await enabled(), true);
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      assert.ok(await bar.isVisible() && await readout.isVisible() && await copy.isVisible());
      assert.match(await readout.innerText(), /\d+\s*fps.*ms.*cpu/i);
      const { perf, stats } = await stageState(client);
      for (const key of ["fps", "activeFps", "dtP50", "dtP95", "dtMax", "workP50", "workMax",
        "inMs", "compMs", "emitMs", "gpuMs", "ovlMs", "targetW", "targetH", "quads", "pieces"]) {
        assert.ok(Number.isFinite(perf[key]) && perf[key] >= 0, `${key}: ${perf[key]}`);
      }
      assert.ok(perf.dtP50 <= perf.dtP95 && perf.dtP95 <= perf.dtMax && perf.dtMax <= 500);
      assert.ok(perf.workMax >= perf.workP50 && perf.workMax > 0 && perf.activeFps >= perf.fps);
      assert.ok(perf.targetW > 0 && perf.targetH > 0 && perf.quads > 0);
      assert.equal(perf.quality, "medium");
      assert.equal(perf.mode, stats.mode);
      assert.ok(!("workP50" in stats) && !("fps" in stats), "opt-in samples stay off the stats topic");
      for (const k of ["lightRebuilds", "activeLights", "tokenLights", "mapTexels",
        "spriteEmits", "spriteUploads", "spriteHits"]) {
        if (gm) assert.ok(Number.isFinite(perf[k]), `missing GM diagnostic: ${k}`);
        else assert.ok(!(k in perf), `leaked GM diagnostic: ${k}`);
      }
      if (gm) {
        assert.equal(perf.targetW, stats.targetWidth);
        assert.equal(perf.targetH, stats.targetHeight);
        assert.equal(perf.activeLights, stats.activeLights);
      }
      // Even if a stale stylesheet makes the wrapper's children transparent to input,
      // controls must intercept the pointer while the gaps let it through to the map.
      const staleCss = await client.addStyleTag({ content: ".isomap-top-bar > * { pointer-events: none; }" });
      try {
        const hits = await client.locator(".isomap-top-bar").evaluate(root => {
          const pills = [...root.children].filter(el => !el.hidden);
          const blocked = [];
          for (const el of root.querySelectorAll("button")) {
            if (!el.getClientRects().length) continue;
            // A long Surface list scrolls horizontally when the gauge is expanded.
            // Test every control after revealing it, not the clipped part outside the pill.
            const pill = el.parentElement;
            if (pill.classList.contains("isomap-surface-bar")) {
              el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
            }
            const r = el.getBoundingClientRect();
            const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            if (!el.contains(top)) blocked.push({
              cls: el.className, text: el.textContent, x: r.x, w: r.width, pillWidth: pill.clientWidth,
              scrollWidth: pill.scrollWidth, scrollLeft: pill.scrollLeft, pointer: getComputedStyle(pill).pointerEvents,
              hit: top?.outerHTML.slice(0, 100) ?? "outside viewport",
            });
          }
          const gaps = [];
          for (let i = 1; i < pills.length; i++) {
            const a = pills[i - 1].getBoundingClientRect(), b = pills[i].getBoundingClientRect();
            const el = document.elementFromPoint((a.right + b.left) / 2, (a.top + a.bottom) / 2);
            gaps.push(el === document.querySelector("#isomap-stage > canvas"));
          }
          return { blocked, gaps };
        });
        assert.equal(hits.blocked.length, 0, `blocked ${gm ? "GM" : "player"} controls: ${JSON.stringify(hits.blocked)}`);
        if (gm) {
          assert.deepEqual(hits.gaps, [true, true], "both gaps pass through to the canvas");
          await client.click('.isomap-surface-btn[data-surface="base"]');
          await waitStats(client, "s => s.plane === 'base'");
          await client.click('.isomap-surface-btn[data-surface=""]');
          await waitStats(client, "s => s.plane === ''");
        }
        await toggle.click();
      } finally {
        await staleCss.evaluate(el => el.remove());
      }
      await client.waitForFunction(id => !game.settings.get(id, "perfMetrics")
        && !game.modules.get(id).api.stage.state.perf, MODULE_ID);
      assert.equal(await bar.isVisible(), gm);
      assert.equal(await readout.isVisible(), false);
      assert.equal(await copy.isVisible(), false);
    };
    await reset({ darkness: 1, fog: true });
    await page.evaluate(id => game.settings.set(id, "flicker", false), MODULE_ID);
    const sun = page.locator(".isomap-top-bar .isomap-gm-light-btn");
    assert.equal(await sun.isVisible(), true);
    assert.equal(await sun.getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator(".isomap-surface-bar").evaluate(el => el.hidden), true);
    const corridor = async () => luma(await colorAt(decodeShot(await page.screenshot()), 6, 12));
    const dark = await corridor();
    const before = (await stageState(page)).stats;
    await sun.click();
    await waitStats(page, "s => s.gmGlobalLight && s.mode === 'full'");
    assert.equal(await sun.getAttribute("aria-pressed"), "true");
    assert.ok(await corridor() > dark + 60, "the GM can see the previously dark corridor");
    assert.equal(await page.evaluate(() => canvas.scene.environment.globalLight.enabled), false);
    assert.equal((await stageState(page)).stats.explored, before.explored, "full map does not reveal fog");
    const player = await join(browser, "Player One");
    try {
      const p = player.page;
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.mode === 'sight'");
      assert.equal(await p.locator(".isomap-gm-light-bar").isVisible(), false);
      await checkMetrics(p, false);
      assert.equal(await p.evaluate(id => game.settings.get(id, "gmGlobalLight"), MODULE_ID), false);
      // A stale GM setting on a shared browser must not grant the player light or diagnostics.
      assert.equal(await p.evaluate(async id => {
        await game.settings.set(id, "gmGlobalLight", true);
        return JSON.parse(game.modules.get(id).api.stage.bridge.snapshot()).gmGlobalLight;
      }, MODULE_ID), false);
      const stats = (await stageState(p)).stats;
      assert.ok(!("gmGlobalLight" in stats) && !("tokenLights" in stats));
      assert.ok(!stats.shown.includes(T.Scout));
    } finally {
      await player.context.close();
    }
    await select_("Hero");
    const seen = (await stageState(page)).stats;
    assert.equal(seen.mode, "sight");
    assert.ok(!seen.shown.includes(T.Scout));
    const sight = await page.screenshot().then(decodeShot);
    await sun.click();
    await waitStats(page, "s => !s.gmGlobalLight && s.mode === 'sight'");
    const normal = await page.screenshot().then(decodeShot);
    assert.ok(difference(sight, normal, 350, 190, 1070, 770) < 0.4, "no ambient change through a token's eyes");
    assert.equal((await stageState(page)).stats.explored, seen.explored);

    await withFixtureScene("stacked-light", stackedDungeonFixture(), 16, 14, async () => {
      await page.evaluate(async () => { if (!ui.sidebar.expanded) await ui.sidebar.expand(); });
      await page.click('#scene-controls button.tool[data-tool="templateCone"]');
      await page.waitForSelector(".isomap-template-options:not([hidden])");
      await page.waitForSelector(".isomap-surface-bar:not([hidden])");
      await settle(page);
      const [perf, surface, gmLight, options, sidebar, controls] = await page.evaluate(() =>
        [".isomap-perf-bar", ".isomap-surface-bar", ".isomap-gm-light-bar", ".isomap-template-options", "#sidebar", "#scene-controls"]
          .map(s => document.querySelector(s).getBoundingClientRect().toJSON()));
      assert.ok(perf.width > 0 && perf.left > controls.right && perf.right < surface.left && perf.right < sidebar.left);
      assert.ok(perf.top > options.bottom && Math.max(perf.top, surface.top) < Math.min(perf.bottom, surface.bottom));
      assert.ok(surface.width > 0 && gmLight.width > 0 && surface.right < gmLight.left);
      assert.ok(Math.max(surface.top, gmLight.top) < Math.min(surface.bottom, gmLight.bottom));
      assert.ok(Math.min(surface.top, gmLight.top) > options.bottom);
      assert.ok(surface.left > controls.right && gmLight.right < sidebar.left);
      await checkMetrics(page, true);
      await sun.click();
      await waitStats(page, "s => s.gmGlobalLight");
    });
  });

  await run("52. token lights: shadows, cones, tint, suppression, exploration and emitter cleanup", async () => {
    await reset();
    const cols = 14, rows = 12;
    const bundle = mapBundle({
      name: "Token light", cols, rows, tiles: { stone: diamond([200, 200, 200, 255]) },
      floor: Array.from({ length: cols * rows }, (_, i) => ({ tile: "stone", x: i % cols, y: Math.floor(i / cols) })),
      walls: [{ a: [6.5, -0.5], b: [6.5, 4.5] }, { a: [6.5, 5.5], b: [6.5, 11.5] }],
      doors: [{ id: "gate", x: 7, y: 5, kind: "wall-e", a: [6.5, 4.5], b: [6.5, 5.5],
        state: "closed", tiles: { closed: "stone", open: "stone" } }],
    });
    await withFixtureScene("token-light", bundle, cols, rows, async () => {
      const [viewer, enemy, torch] = await page.evaluate(async ids => {
        const level = canvas.level.id;
        const tokens = await Promise.all([[ids.hero, 2, 5], [ids.goblin, 4, 7], [ids.scout, 4, 5]].map(
          async ([id, x, y]) => (await game.actors.get(id).getTokenDocument({ level, x: x * 100, y: y * 100,
            sight: { enabled: id === ids.hero, range: 0, angle: 360 }, rotation: 0 })).toObject()));
        const docs = await canvas.scene.createEmbeddedDocuments("Token", tokens);
        canvas.tokens.releaseAll();
        return [ids.hero, ids.goblin, ids.scout].map(id => docs.find(t => t.actorId === id).id);
      }, ids);
      const update = async (changes, lights = 1) => {
        await page.evaluate(([id, changes]) => canvas.scene.tokens.get(id).update(changes, { animate: false }), [torch, changes]);
        await waitStats(page, `s => s.tokenLights === ${lights}`);
        await settle(page);
      };
      const image = () => page.screenshot().then(decodeShot);
      const brightness = async (img, x, y) => luma(await colorAt(img, x, y));
      await waitStats(page, "s => s.shown.length === 3 && s.mode === 'full'");
      const dark = await image();
      assert.ok(await brightness(dark, 4, 3) < 40);
      await update({ light: { bright: 20, dim: 0, attenuation: 0, luminosity: 0.5 } });
      const lit = await image();
      assert.ok(await brightness(lit, 4, 3) > 170, "a token illuminates a dark room");
      assert.ok(await brightness(lit, 8, 5) < 40, "the closed gate casts a shadow");
      await page.evaluate(id => canvas.scene.setFlag(id, "doors", { gate: "open" }), MODULE_ID);
      await waitStats(page, "s => s.doors.gate === 'open'");
      await settle(page);
      const open = await image();
      const edge = await brightness(open, 8.15, 5);
      assert.ok(edge > 150, `20 ft on a 5 ft grid reaches 4.5 cells through the gate (luma ${edge})`);
      assert.ok(await brightness(open, 8.8, 5) < 40, "outside the token's light radius");
      assert.ok(await brightness(open, 7.4, 3) < 40, "the wall beside the gate still blocks light");
      await update({ "light.angle": 70, "light.color": "#ff0000", "light.alpha": 1 });
      const cone = await image();
      const red = await colorAt(cone, 4, 6.25);
      assert.ok(red[0] > 170 && red[1] < 50 && red[2] < 50, `red cone (${red.map(Math.round)})`);
      assert.ok(await brightness(cone, 4, 3) < 40, "outside cone");
      await update({ rotation: 180, "light.alpha": 0 });
      const turned = await image();
      assert.ok(await brightness(turned, 4, 3) > 170 && await brightness(turned, 4, 6.25) < 40,
        "turning rotates the cone and zero alpha removes the tint");
      await update({ "light.angle": 360, "light.attenuation": 1, "light.luminosity": 0 });
      assert.ok(await brightness(await image(), 4, 1.5) < 130, "low luminosity with falloff dims the perimeter");
      await update({ hidden: true }, 0);
      assert.ok(await brightness(await image(), 4, 3) < 40, "hiding the last emitter clears its light");
      await update({ hidden: false, "light.darkness.min": 0.4, "light.darkness.max": 0.75 }, 0);
      // Cross both thresholds without any Token or Scene document updates.
      for (const [darkness, lights] of [[0.7, 1], [0.3, 0], [0.5, 1], [1, 0]]) {
        await page.evaluate(darknessLevel => {
          canvas.environment.initialize({ environment: { darknessLevel } });
        }, darkness);
        await waitStats(page, `s => s.tokenLights === ${lights}`);
      }
      await update({ "light.darkness.min": 0, "light.darkness.max": 1 });
      // A system can change the prepared source separately from TokenDocument.light.
      for (const disabled of [true, false]) {
        await page.evaluate(([id, disabled]) => {
          canvas.scene.tokens.get(id).object.light.initialize({ disabled });
          canvas.effects.refreshLighting();
        }, [torch, disabled]);
        await waitStats(page, `s => s.tokenLights === ${disabled ? 0 : 1}`);
        await settle(page);
        const level = await brightness(await image(), 4, 3);
        assert.ok(disabled ? level < 40 : level > 100, `prepared disabled=${disabled}, luma ${level}`);
      }
      await update({ "light.negative": true }, 0);
      await update({ "light.negative": false, "light.bright": 0 }, 0);
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), viewer);
      await waitStats(page, "s => s.mode === 'sight' && s.shown.length === 1");
      const unseen = (await stageState(page)).stats.explored;
      await update({ "light.dim": 15, "light.luminosity": 0.5 });
      const ally = (await stageState(page)).stats;
      assert.ok(ally.shown.includes(enemy) && ally.shown.includes(torch), "a zero-range ally sees the lit enemy");
      assert.ok(ally.explored > unseen + 100, "lit ground in line of sight is explored");
      await page.evaluate(id => canvas.scene.tokens.get(id).actor.toggleStatusEffect(CONFIG.specialStatusEffects.BURROW,
        { active: true }), torch);
      await waitStats(page, "s => s.tokenLights === 0 && s.shown.length === 1");
      assert.equal((await stageState(page)).stats.explored, ally.explored, "explored terrain remains, the enemy does not");
      await page.evaluate(id => canvas.scene.tokens.get(id).actor.toggleStatusEffect(CONFIG.specialStatusEffects.BURROW,
        { active: false }), torch);
      await waitStats(page, "s => s.tokenLights === 1");
      await page.evaluate(() => canvas.tokens.releaseAll());
      await update({ x: 1000, y: 500, "light.attenuation": 0 });
      const moved = await image();
      assert.ok(await brightness(moved, 4, 3) < 40 && await brightness(moved, 10, 7) > 100, "light follows the emitter");
      await update({ "light.dim": 0 }, 0);
      assert.ok(await brightness(await image(), 10, 7) < 40, "removing the last token light clears the lightmap");
    });
  });

  await run("53. stable idle and footprint hits, Alt-only doors, and left-drag marquee selection", async () => {
    await reset({ globalLight: true });
    // A narrow sprite alternates between two disjoint silhouettes above the footprint.
    const path = "isomap-tests/rest-pose.png";
    publish(dataPath, path, spritesheet({
      frame: [80, 80], anchor: [40, 80], facings: ["sw"], animations: { idle: { count: 2, fps: 3 } },
    }, 2, 1, (col, row, x, y) => Math.abs(x - (col ? 58 : 22)) < 10 && Math.abs(y - 24) < 16
      ? [0, 245, 250, 255] : [0, 0, 0, 0]));
    await page.evaluate(async ({ id, path, flag }) => {
      await game.settings.set("foundry-isomap", "flicker", false);
      await canvas.scene.tokens.get(id).update({ [flag]: path });
    }, { id: T.Hero, path, flag: FLAG });
    await zoomAt(5, 5, 5);
    const base = await cellPoint(page, 5, 5);
    const z = (await stageState(page)).view.zoom;
    const probe = { x: base.x - 18 * z, y: base.y - 56 * z };
    const lowerEdge = [base.x - 35 * z, base.y + 12 * z, base.x + 35 * z, base.y + 34 * z];
    const plain = await page.screenshot().then(decodeShot);
    await moveTo(page, probe);
    await waitStats(page, `s => s.hoverToken === "${T.Hero}"`);
    const frames = new Set();
    for (let i = 0; i < 8; i++) {
      const img = await page.screenshot().then(decodeShot);
      const cyan = x => {
        const [r, g, b] = mean(img, x, probe.y);
        return r < 50 && g > 190 && b > 190;
      };
      if (cyan(probe.x)) frames.add(0);
      if (cyan(base.x + 18 * z)) frames.add(1);
      assert.equal((await stageState(page)).stats.hoverToken, T.Hero, "the rest silhouette stays pickable");
      assert.ok(difference(plain, img, ...lowerEdge) > 1, "the hover outline stays on the tile");
      await page.waitForTimeout(100);
    }
    assert.equal(frames.size, 2, "both disjoint idle poses actually appeared");
    const hold = () => waitStats(page, "s => s.gesture === 6");
    // The visual center of this 80 px frame is 40 px above its feet, outside the
    // 32 px half-height of the footprint. The box touches neither the rest sprite nor the tile.
    await drag(page, { x: base.x + 60 * z, y: base.y - 48 * z },
      { x: base.x - 3 * z, y: base.y - 37 * z }, { hold });
    assert.deepEqual(await controlled(page), ["Hero"], "visual center alone is sufficient");
    // Near the bottom-right corner of the bounding rectangle but not inside the diamond.
    await drag(page, { x: base.x + 80 * z, y: base.y + 32 * z },
      { x: base.x + 45 * z, y: base.y + 20 * z }, { hold });
    assert.deepEqual(await controlled(page), [], "the diamond excludes the AABB corner");
    const corner = async (x, y) => {
      const point = await cellPoint(page, x, y);
      await click(page, point);
      assert.deepEqual(await controlled(page), ["Hero"], `selected at corner ${x},${y}`);
      await click(page, point, { button: "right" });
      await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Hero}"]:not([hidden])`);
      await page.keyboard.press("Escape");
      await page.evaluate(() => canvas.tokens.releaseAll());
      await waitStats(page, "s => s.controlled === 0");
    };
    await corner(5.44, 4.56);
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ width: 2, height: 2 }), T.Hero);
    await settle(page);
    await corner(6.41, 4.59);
    await page.evaluate(async id => {
      await canvas.scene.tokens.get(id).update({ width: 1, height: 1, x: 1000, y: 1000 }, { animate: false });
      game.modules.get("foundry-isomap").api.stage.fitView();
    }, T.Hero);
    await settle(page);
    const door = await cellPoint(page, 10.38, 10);
    await moveTo(page, door);
    await waitStats(page, `s => s.hoverToken === '${T.Hero}' && !s.hoverDoor`);
    await click(page, door);
    assert.deepEqual(await controlled(page), ["Hero"]);
    await click(page, door, { button: "right" });
    await page.waitForSelector(`.isomap-token-hud[data-token-id="${T.Hero}"]:not([hidden])`);
    await page.keyboard.press("Escape");
    assert.equal((await stageState(page)).stats.doors.library, "closed");
    await withAlt(page, async () => {
      await moveTo(page, door);
      await waitStats(page, "s => s.hoverDoor === 'library' && !s.hoverToken");
      await click(page, door, { button: "right" });
      await waitStats(page, "s => s.doors.library === 'locked'");
      await click(page, door, { button: "right" });
      await waitStats(page, "s => s.doors.library === 'closed'");
      await click(page, door);
      await waitStats(page, "s => s.doors.library === 'open' && s.controlled === 1");
    });

    await reset({ globalLight: true });
    await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 700, y: 600 }, { animate: false }), T.Scout);
    await settle(page);
    const hero = await cellPoint(page, 5, 5);
    const goblin = await cellPoint(page, 3, 6);
    const scout = await cellPoint(page, 7, 6);
    const from = { x: goblin.x - 50, y: goblin.y - 55 };
    const to = { x: hero.x + 10, y: hero.y + 10 };
    const beforeBox = await page.screenshot().then(decodeShot);
    await drag(page, from, to, { hold: async () => {
      await hold();
      const box = await page.screenshot().then(decodeShot);
      const gold = ([r, g, b]) => r > 195 && g > 145 && r > b + 65;
      const top = [from.x + 4, from.y - 3, to.x - 4, from.y + 3];
      assert.ok(count(box, ...top, gold) > count(beforeBox, ...top, gold) + (to.x - from.x) * 0.5,
        "the marquee has a visible gold border");
      assert.ok(difference(beforeBox, box, from.x + 5, from.y + 5, from.x + 30, to.y - 5) > 5,
        "the marquee tints the area inside the border");
    } });
    assert.deepEqual(await controlled(page), ["Goblin", "Hero"]);
    assert.deepEqual(await cellPoint(page, 5, 5), hero, "the marquee never pans");
    await page.keyboard.down("Shift");
    try {
      await drag(page, { x: scout.x + 60, y: scout.y + 35 }, { x: hero.x - 5, y: hero.y - 15 }, { hold });
    } finally {
      await page.keyboard.up("Shift");
    }
    assert.deepEqual(await controlled(page), ["Goblin", "Hero", "Scout"], "Shift adds without toggling Hero");
    await drag(page, from, to, { hold: async () => {
      await hold();
      await page.keyboard.press("Escape");
      await waitStats(page, "s => s.gesture === 0");
      await moveTo(page, { x: to.x - 45, y: to.y + 15 });
      assert.equal((await stageState(page)).stats.gesture, 0);
    } });
    assert.deepEqual(await controlled(page), ["Goblin", "Hero", "Scout"], "Escape cancels through release");
    const empty = p => drag(p, { x: 430, y: 520 }, { x: 500, y: 550 },
      { hold: () => waitStats(p, "s => s.gesture === 6") });
    await empty(page);
    assert.deepEqual(await controlled(page), [], "GM can clear selection with an empty box");
    // At the right tip of the footprint, a box missing the sprite and center still selects the Hero.
    const tip = await cellPoint(page, 5.46, 4.54);
    await drag(page, { x: tip.x + 30, y: tip.y + 12 }, tip, { hold });
    assert.deepEqual(await controlled(page), ["Hero"]);
    const player = await join(browser, "Player One");
    try {
      const p = player.page;
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.controlled === 1");
      await page.evaluate(({ player, goblin }) => game.actors.get(goblin).update({
        [`ownership.${player}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
      }), ids);
      await waitStats(p, "s => s.owned === 2 && s.shown.length === 3 && s.controlled === 1");
      const a = await cellPoint(p, 3, 6);
      const b = await cellPoint(p, 7, 6);
      await drag(p, { x: a.x - 50, y: a.y - 55 }, { x: b.x + 50, y: b.y + 40 });
      assert.deepEqual(await controlled(p), ["Goblin", "Hero"], "both owned tokens, not the unowned Scout");
      await empty(p);
      assert.deepEqual(await controlled(p), ["Goblin", "Hero"], "empty box preserves the entire player selection");
    } finally {
      await player.context.close();
      await page.evaluate(({ player, goblin }) => game.actors.get(goblin).update({
        [`ownership.${player}`]: new foundry.data.operators.ForcedDeletion(),
      }), ids);
    }

    await withFixtureScene("stacked-selection", stackedDungeonFixture(), 16, 14, async () => {
      // As in test 37, the catwalk at (8,7) covers this pawn's center on the step below.
      await page.evaluate(async id => {
        const level = canvas.level.id;
        const goblin = await game.actors.get(id).getTokenDocument({ x: 600, y: 500, level,
          flags: { "foundry-isomap": { surface: { levelId: level, band: "base" } } } });
        await canvas.scene.createEmbeddedDocuments("Token", [goblin.toObject()]);
        canvas.tokens.releaseAll();
      }, ids.goblin);
      await waitStats(page, "s => s.shown.length === 1 && s.plane === '' && !s.controlled");
      const boxOverStep = async () => {
        const c = await cellPoint(page, 6, 5, -32);
        await drag(page, { x: c.x - 85, y: c.y - 70 }, { x: c.x + 85, y: c.y + 65 }, { hold });
      };
      await boxOverStep();
      assert.deepEqual(await controlled(page), [], "the upper deck prevents selection");
      await page.click('.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await boxOverStep();
      assert.deepEqual(await controlled(page), ["Goblin"], "the same box selects the uncovered pawn");
    });
  });

  await run("54. Ctrl+Left/Right steps through every authored pose, including rapid taps", async () => {
    await reset({ globalLight: true });
    const path = "isomap-tests/four-poses.png";
    const colors = [[235, 15, 20], [15, 235, 20], [20, 15, 235], [230, 225, 15]];
    publish(dataPath, path, spritesheet({
      frame: [48, 72], anchor: [24, 72], facings: ["sw", "se", "nw", "ne"],
    }, 1, 4, (_, row) => [...colors[row], 255]));
    await page.evaluate(([id, flag, path]) => canvas.scene.tokens.get(id).update({
      [flag]: path, rotation: 0, lockRotation: true,
    }, { animate: false }), [T.Hero, FLAG, path]);
    // Start from the persisted pose, not the last animated step of a preceding test's walk.
    await viewScene(page, ids.plain);
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    await select_("Hero");
    await zoomAt(5, 5, 4);
    const pose = async (rotation, x = 5, y = 5) => {
      await page.waitForFunction(([id, rotation]) => canvas.scene.tokens.get(id).rotation === rotation,
        [T.Hero, rotation], { timeout: 4000 });
      const actual = await colorAt(decodeShot(await page.screenshot()), x, y, 36);
      const expected = colors[[0, 2, 3, 1][rotation / 90]];
      assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 25),
        `${rotation}° must display ${expected}, saw ${actual.map(Math.round)}`);
    };
    await pose(0);
    // The diamond's back point crosses the opaque red pose, its front point is bare
    // floor. Neither a completely missing outline nor a CUI overlay can pass both probes.
    await page.evaluate(async id => {
      await game.settings.set(id, "flicker", false);
      canvas.tokens.releaseAll();
    }, MODULE_ID);
    await waitStats(page, "s => s.controlled === 0 && !s.hoverToken");
    await settle(page);
    const back = await cellPoint(page, 4.5, 4.5);
    const front = await cellPoint(page, 5.5, 5.5);
    // Use the unobstructed side of (6,5), away from the upright walls in column 7.
    const floor = await cellPoint(page, 5.8, 5.5);
    const before = decodeShot(await page.screenshot());
    const edgeDelta = (image, point) => difference(before, image,
      point.x - 6, point.y - 5, point.x + 6, point.y + 5);
    assert.ok(mean(before, back.x, back.y)[0] > 200, "back point lies on the opaque red sprite");
    await moveTo(page, await cellPoint(page, 5, 5, 36));
    await waitStats(page, `s => s.hoverToken === "${T.Hero}"`);
    const hovered = decodeShot(await page.screenshot());
    assert.ok(edgeDelta(hovered, back) < 0.5, "opaque token covers the back of its hover outline");
    assert.ok(edgeDelta(hovered, front) > 3, "front of token footprint is highlighted on bare floor");
    await moveTo(page, await cellPoint(page, 6, 5));
    await waitStats(page, "s => s.hoverCell && !s.hoverToken && !s.hoverDoor");
    const bare = decodeShot(await page.screenshot());
    assert.ok(edgeDelta(bare, floor) > 3 && edgeDelta(hovered, floor) < 0.5,
      `empty cell lights its own edge: ${edgeDelta(bare, floor)} vs ${edgeDelta(hovered, floor)} on Hero hover`);
    await select_("Hero");
    for (const [key, angles] of [["ArrowRight", [90, 180, 270, 0]], ["ArrowLeft", [270, 180, 90, 0]]]) {
      for (const angle of angles) {
        await page.keyboard.press(`Control+${key}`);
        await pose(angle);
      }
    }
    await page.keyboard.down("Control");
    try {
      for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight");
    } finally {
      await page.keyboard.up("Control");
    }
    await settle(page);
    await pose(270);
    assert.equal((await tokenData(page, T.Hero)).lockRotation, true);

    // The corridor runs straight along +y. While Foundry is tweening its own canvas,
    // turn twice on separate walking frames. Neither tap should start another move.
    await page.evaluate(async id => {
      game.modules.get("foundry-isomap").api.stage.fitView();
      await canvas.scene.tokens.get(id).update({ x: 600, y: 500, rotation: 0 }, { animate: false });
    }, T.Hero);
    await settle(page);
    await page.evaluate(id => {
      const token = canvas.scene.tokens.get(id);
      token.move({ x: 600, y: 1300, action: "walk", snapped: true }, {
        autoRotate: false, showRuler: false, animation: { movementSpeed: 2 },
      });
    }, T.Hero);
    await waitStats(page, "s => s.moving");
    await page.waitForFunction(id => {
      const t = canvas.scene.tokens.get(id);
      return t._source.y === 1300 && t.y < 1300;
    }, T.Hero, { timeout: 2000 });
    for (const angle of [90, 180]) {
      assert.equal((await stageState(page)).stats.moving, true, "turn before arrival");
      await page.keyboard.press("Control+ArrowRight");
      await page.waitForFunction(([id, angle]) => canvas.scene.tokens.get(id)._source.rotation === angle,
        [T.Hero, angle], { timeout: 3000 });
    }
    await settle(page);
    await waitTokenCell(page, T.Hero, 6, 13);
    await zoomAt(6, 13, 4);
    await pose(180, 6, 13);
  });

  const liveSuite = { run, browser, page, ids, reset };
  await runFrameTests(liveSuite);
  await runCombatTests(liveSuite);
  await runClipboardTests(liveSuite);
  await runPullTests(liveSuite);
  await runRemoteTests(liveSuite);
  await runWalkTests(liveSuite);
  await runConditionTests(liveSuite);
  await runPresenceTests(liveSuite);
  await runSwitchTests(liveSuite);
  await runTrackerTests(liveSuite);
  await runPoseTests(liveSuite);
  await runStudioTests(liveSuite);
  for (const name of ["webp", "editor"]) {
    const url = new URL(`./lib/${name}-tests.mjs`, import.meta.url);
    if (fs.existsSync(url)) {
      const mod = await import(url);
      await mod.run(liveSuite);
    }
  }
  await reset();
  await gm.context.close();

  await run("35b. spell template placement fails closed with clear notice when no Gamemaster is connected", async () => {
    const player = await join(browser, "Player One");
    const p = player.page;
    try {
      await waitStage(p, ids.iso);
      await p.evaluate(() => ui.notifications.clear());
      await p.click('#scene-controls button.tool[data-tool="templateCircle"]');
      await waitStats(p, "s => s.tool === 'templateCircle'");
      await drag(p, await cellPoint(p, 5, 5), await cellPoint(p, 6, 5));
      await p.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => /No active Gamemaster/i.test(n.textContent)), null, { timeout: 8000 });
      assert.equal((await stageState(p)).stats.templates, 0, "no template persisted when GM is offline");
    } finally {
      await player.context.close();
    }
  });

  await run("1b. says how to turn on acceleration when WebGL2 is missing or software", async () => {
    // Graphics acceleration off: Chrome falls back to its CPU rasterizer. The map still draws, with a warning.
    const software = await launch({ webgl: "software" });
    try {
      const { page: sp } = await join(software, "Gamemaster");
      await waitStage(sp, ids.iso);
      assert.equal((await stageState(sp)).webgl, "software");
      const notes = await notifications(sp);
      const warning = notes.find(n => /Isometric Maps is drawing/.test(n));
      assert.ok(warning, notes.join(" | "));
      assert.match(warning, /chrome:\/\/settings\/system/);
      assert.match(warning, /Use graphics acceleration when available/);
      await shot(sp, "01-software-webgl-warning");
    } finally {
      await software.close();
    }
    // No WebGL2 for the map (Foundry's own pages do not load at all without it, so it goes
    // away after joining): nothing can be drawn, and the notice says why and what to do.
    const { page: np, context } = await join(browser, "Gamemaster");
    try {
      await waitStage(np, ids.iso);
      await np.evaluate(withoutWebGL2);
      await np.evaluate(() => canvas.draw());
      await np.waitForFunction(() => /Isometric Maps cannot show/.test(
        document.querySelector("#isomap-stage .isomap-message.error")?.textContent ?? ""), null, { timeout: 30000 });
      const error = await np.evaluate(() => document.querySelector("#isomap-stage .isomap-message").textContent);
      assert.ok(!(await notifications(np)).some(n => /Isometric Maps cannot show/.test(n)), "said once, on the card");
      assert.match(error, /Arcane Library/);
      assert.match(error, /chrome:\/\/settings\/system/);
      assert.match(error, /Relaunch/);
      const state = await stageState(np);
      assert.equal(state.phase.state, "unsupported");
      assert.equal(state.webgl, "none");
      await np.waitForTimeout(500);
      await shot(np, "01-no-webgl2-notice");
    } finally {
      await context.close();
    }
  });

  await runReloadTests({ run, browser, ids });
  await runScifiTests({ run, browser, ids });
  await runCacheTests({ run, browser, ids });

  failures = summary();
} finally {
  await browser.close();
  stopServer();
}
process.exit(failures ? 1 : 0);
