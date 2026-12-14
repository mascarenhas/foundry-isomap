// Issue #2 (v0.3.0) & Performance/Graphics Quality Addendum E2E test suites (Tests 36–44).
// Uses the synthetic fixtures in tests/lib/v2-fixtures.mjs against real Foundry V14 + HW-GPU Chromium.
import assert from "node:assert/strict";
import { base, join } from "./browser.mjs";
import {
  altClick, cellPoint, click, controlled, drag, gmCounters, mapReport, moveTo, notifications, sceneFlags, withAlt,
  settle, stageState, tokenData, viewScene, waitStage, waitStats, waitTokenCell,
} from "./harness.mjs";
import { count, decode as decodeShot, difference, luma, mean } from "./png.mjs";
import { publish } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import {
  deepMipContrastFixture,
  emissiveAndLightsFixture,
  geometryAndPropsFixture,
  largeMapStressFixture,
  legacyV1BadDoorIdFixture,
  legacyV1RegressionFixture,
  malformedV2Fixtures,
  routingEdgeCasesFixture,
  sharedTilesheetFixture,
  stackedDungeonFixture,
  stackedSightSecurityFixture,
  tallDoorFixture,
} from "./v2-fixtures.mjs";
import { MODULE_ID } from "./world.mjs";

/** Publish a temporary map in disposable Foundry data; always restore the original Scene. */
export function sceneHarness(page, ids) {
  return async function withV2Scene(opts, body) {
    const {
      name, bundle, relPath, cols, rows,
      gridDistance = 5, gridUnits = "ft", levelBase = 0, levelTop = null,
      globalLight = true, darkness = 0.85, tokenVision = true, fog = false,
      tokens = [], extraLevels = [],
    } = opts;
    publish(dataPath, relPath, bundle);
    const created = await page.evaluate(async arg => {
      const levels = [
        {
          name: "Main",
          background: { src: `#${arg.relPath}` },
          elevation: { bottom: arg.levelBase, top: arg.levelTop ?? (arg.levelBase + arg.gridDistance * 6) },
        },
        ...arg.extraLevels.map(el => ({
          name: el.name,
          background: { src: el.relPath ? `#${el.relPath}` : "" },
          elevation: { bottom: el.bottom ?? 0, top: el.top ?? 20 },
        })),
      ];
      const scene = await Scene.create({
        name: arg.name,
        active: false,
        navigation: true,
        ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
        padding: 0,
        width: arg.cols * 100,
        height: arg.rows * 100,
        grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: arg.gridDistance, units: arg.gridUnits },
        tokenVision: arg.tokenVision,
        environment: { darknessLevel: arg.darkness, globalLight: { enabled: arg.globalLight } },
        fog: { mode: arg.fog ? CONST.FOG_EXPLORATION_MODES.INDIVIDUAL : CONST.FOG_EXPLORATION_MODES.DISABLED },
        levels,
      });
      const mainLevel = scene.levels.contents[0];
      const tokIds = {};
      if (arg.tokens.length) {
        const docs = [];
        const wanted = [];
        for (let i = 0; i < arg.tokens.length; i++) {
          const spec = arg.tokens[i];
          const actor = game.actors.get(spec.actorId);
          const baseDoc = (await actor.getTokenDocument({
            x: spec.x * 100,
            y: spec.y * 100,
            elevation: spec.elevation ?? arg.levelBase,
            width: spec.width ?? 1,
            height: spec.height ?? 1,
            rotation: spec.rotation ?? 0,
            hidden: spec.hidden ?? false,
            movementAction: spec.movementAction ?? null,
            level: spec.levelIndex != null ? scene.levels.contents[spec.levelIndex].id : mainLevel.id,
          })).toObject();
          const wantId = foundry.utils.randomID();
          baseDoc._id = wantId;
          baseDoc.name = spec.name ?? actor.name;
          baseDoc.sight = {
            ...(baseDoc.sight ?? {}),
            enabled: spec.sightEnabled ?? true,
            range: spec.sightRange ?? 30,
            angle: spec.sightAngle ?? 360,
            visionMode: spec.visionMode ?? "basic",
          };
          baseDoc.flags = { ...(baseDoc.flags ?? {}), [arg.MODULE_ID]: { ...(baseDoc.flags?.[arg.MODULE_ID] ?? {}) } };
          if (spec.sheet !== undefined) baseDoc.flags[arg.MODULE_ID].spritesheet = spec.sheet;
          if (spec.surface) baseDoc.flags[arg.MODULE_ID].surface = { levelId: mainLevel.id, band: spec.surface };
          if (spec.semiGhost) baseDoc.flags[arg.MODULE_ID].semiGhost = true;
          docs.push(baseDoc);
          wanted.push({ key: spec.key ?? spec.name ?? `t${i}`, id: wantId });
        }
        const made = await scene.createEmbeddedDocuments("Token", docs, { keepId: true });
        for (const w of wanted) {
          const found = made.find(m => m.id === w.id);
          if (!found) throw new Error(`created token ${w.key} (${w.id}) missing from createEmbeddedDocuments`);
          tokIds[w.key] = found.id;
        }
      }
      return {
        sceneId: scene.id,
        levelId: mainLevel.id,
        levelIds: scene.levels.contents.map(l => l.id),
        tokens: tokIds,
      };
    }, {
      name, relPath, cols, rows, gridDistance, gridUnits, levelBase, levelTop,
      globalLight, darkness, tokenVision, fog, tokens, extraLevels, MODULE_ID,
    });
    try {
      await viewScene(page, created.sceneId);
      await waitStage(page, created.sceneId);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      return await body(created);
    } finally {
      await page.keyboard.up("Control");
      await page.keyboard.up("Shift");
      await page.evaluate(async MODULE_ID => {
        for (const app of foundry.applications.instances.values()) {
          if (app.hasFrame && app.options.window?.frame !== false && app.id !== "sidebar") await app.close({ animate: false });
        }
        game.modules.get(MODULE_ID)?.api?.stage?.hud?.close();
        if (ui.menu?.rendered) await ui.menu.toggle();
        if (game.paused) await game.togglePause(false, { broadcast: true });
        if (!game.settings.get(MODULE_ID, "flicker")) await game.settings.set(MODULE_ID, "flicker", true);
        if (game.settings.get(MODULE_ID, "graphicsQuality") !== "medium") {
          await game.settings.set(MODULE_ID, "graphicsQuality", "medium");
        }
      }, MODULE_ID);
      await viewScene(page, ids.iso);
      await waitStage(page, ids.iso);
      await page.evaluate(async sid => {
        const s = game.scenes.get(sid);
        if (s) await s.delete();
      }, created.sceneId);
    }
  };
}

/**
 * Registers and runs Tests 36–44 (Issue #2 v2 Acceptance Matrix + Graphics Quality / DPR2 Addendum).
 */
export async function runV2Tests({ run, browser, page, ids, reset, zoomAt }) {
  const withV2Scene = sceneHarness(page, ids);

  /** Bounds an awaited signal so a missing intercept fails fast with a clear message instead of hanging. */
  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms waiting for ${label}`)), ms);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  /** Helper to zoom a specific page (`p`) on `(x, y)` with optional `lift` in map px. */
  async function zoomPageAt(p, x, y, notches, lift = 0) {
    const cursor = await cellPoint(p, x, y, lift);
    await p.mouse.move(cursor.x, cursor.y);
    for (let i = 0; i < notches; i++) {
      await p.mouse.wheel(0, -120);
      await p.waitForTimeout(40);
    }
    await p.mouse.move(720, 860);
    await p.waitForTimeout(250);
    await settle(p);
  }

  /** Triggers WebGL2 context loss & restore on page `p` and waits for ready recovery. */
  async function loseAndRestoreContext(p) {
    await p.evaluate(() => {
      const el = document.querySelector("#isomap-stage > canvas");
      const gl = el?.getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_lose_context");
      globalThis.__isomapRestored = false;
      el.addEventListener("webglcontextrestored", () => { globalThis.__isomapRestored = true; }, { once: true });
      ext.loseContext();
      setTimeout(() => ext.restoreContext(), 80);
    });
    await p.waitForFunction(() => globalThis.__isomapRestored === true, null, { timeout: 15000 });
    await p.waitForTimeout(350);
    await settle(p);
  }

  // ---------------------------------------------------------------------------
  // 36. V1 Parity Regression
  // ---------------------------------------------------------------------------
  await run("36. v1 parity regression (legacy v1 bundle ignores v2 fields, ~/_ stay void, signed visual layers, flat doors)", async () => {
    await reset({ globalLight: true });
    await withV2Scene({
      name: "Legacy V1 Regression",
      bundle: legacyV1RegressionFixture(),
      relPath: "isomap-tests/v2-legacy-v1.zip",
      cols: 10,
      rows: 10,
      tokens: [{ key: "Hero", actorId: ids.hero, x: 4, y: 4, sheet: "" }],
    }, async ({ sceneId, tokens }) => {
      const rep = await mapReport(page);
      assert.equal(rep.version, 1, "legacy bundle reports version 1");
      assert.equal(rep.mipLevels, 3, "v1 bundle retains 3-level mip chain");
      assert.equal((await stageState(page)).stats.plane, "", "v1 stays on single plane");
      const surfVisible = await page.evaluate(() => !document.querySelector(".isomap-surface-bar")?.hidden);
      assert.equal(surfVisible, false, "v1 never displays stacked surface selector");

      // Unknown `~` (5, 4) and `_` (6, 4) stay strictly VOID in v1 (cannot walk onto either!).
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
      await waitStats(page, "s => s.controlled === 1");
      for (const [tx, ty, label] of [[5, 4, "~"], [6, 4, "_"]]) {
        let stats = null;
        await drag(page, await cellPoint(page, 4, 4, 16), await cellPoint(page, tx, ty), { hold: async () => {
          await waitStats(page, "s => s.gesture === 3");
          await page.waitForTimeout(120);
          stats = (await stageState(page)).stats;
        } });
        assert.equal(stats.pathOk, false, `v1 treats '${label}' at (${tx},${ty}) as void`);
      }

      // Walking onto signed visual-only elevation layer (-1 at (3,3), v1 floor_lift = max(0,-64) = 0): move to (2,4) first so Hero does not cover (3,3).
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 200, y: 400 }, { animate: false }), tokens.Hero);
      await settle(page);
      await drag(page, await cellPoint(page, 2, 4, 16), await cellPoint(page, 3, 3));
      await waitTokenCell(page, tokens.Hero, 3, 3);
      await settle(page);
      let td = await tokenData(page, tokens.Hero);
      assert.equal(td.surface, null, "v1 walk writes no surface flag");
      assert.equal(td.elevation, 0, "v1 visual-only layer does not mutate TokenDocument.elevation");

      // Clicking v1 door writes flat `flags.foundry-isomap.doors.legacyDoor` (NOT v2 `doorStates`).
      await page.evaluate(() => canvas.tokens.releaseAll());
      await altClick(page, await cellPoint(page, 7, 5, 24));
      await waitStats(page, "s => s.doors?.legacyDoor === 'open'");
      let flags = await sceneFlags(page);
      assert.equal(flags.doors.legacyDoor, "open", "v1 door writes flat flags.foundry-isomap.doors");
      assert.deepEqual(flags.doorStates, {}, "v1 door does not write v2 doorStates");

      // Player->GM User#query toggles a v1 door in flat `flags.foundry-isomap.doors` (never v2 `doorStates`).
      const player = await join(browser, "Player One");
      try {
        const p = player.page;
        await viewScene(p, sceneId);
        await waitStage(p, sceneId);
        await waitStats(p, "s => s.mode === 'sight' && s.doors?.legacyDoor === 'open'");
        await altClick(p, await cellPoint(p, 7, 5, 24));
        await waitStats(p, "s => s.doors?.legacyDoor === 'closed'");
        await waitStats(page, "s => s.doors?.legacyDoor === 'closed'");
        flags = await sceneFlags(page);
        assert.equal(flags.doors.legacyDoor, "closed", "v1 player door close writes flat flags.foundry-isomap.doors");
        assert.deepEqual(flags.doorStates, {}, "v1 player door close does not write v2 doorStates");
        await altClick(p, await cellPoint(p, 7, 5, 24));
        await waitStats(p, "s => s.doors?.legacyDoor === 'open'");
        flags = await sceneFlags(page);
        assert.equal(flags.doors.legacyDoor, "open", "v1 player door open writes flat flags.foundry-isomap.doors");
        assert.deepEqual(flags.doorStates, {}, "v1 player door open does not write v2 doorStates");
      } finally {
        await player.context.close();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 37. Item 1 — Stacked Walkable Surfaces, Signed Elevation, Pylon Links, 3D measurePath, Deck Occlusion, Shift/Alt Drop
  // ---------------------------------------------------------------------------
  await run("37. v2 stacked walkable surfaces, signed elevation, pylon links, 3D measurePath, deck occlusion, Shift/Alt drop & surface HUD", async () => {
    await reset({ globalLight: true });
    await withV2Scene({
      name: "Stacked Dungeon V2",
      bundle: stackedDungeonFixture(),
      relPath: "isomap-tests/v2-stacked-dungeon.zip",
      cols: 16,
      rows: 14,
      gridDistance: 2,
      gridUnits: "m",
      levelBase: 10,
      levelTop: 30,
      tokens: [
        { key: "Hero", actorId: ids.hero, x: 4, y: 5, elevation: 10, sheet: "" },
        { key: "Goblin", actorId: ids.goblin, x: 8, y: 5, elevation: 10, sheet: "", surface: "base" },
        { key: "Scout", actorId: ids.scout, x: 2, y: 4, elevation: 10, sheet: "" },
      ],
    }, async ({ sceneId, levelId, tokens }) => {
      assert.equal((await mapReport(page)).version, 2, "stacked dungeon reports version 2");
      // 1. Surface selector shows Top, Base, catwalk, upperWalk and preserves selection when switching.
      await page.waitForSelector(".isomap-surface-bar:not([hidden])");
      const surfBtns = await page.evaluate(() =>
        [...document.querySelectorAll(".isomap-surface-bar .isomap-surface-btn")].map(b => b.dataset.surface));
      assert.deepEqual(surfBtns, ["", "base", "catwalk", "upperWalk"], `surface choices (${surfBtns.join(",")})`);

      // 2. Ramp stairs down (maxStep: 0.5): Hero walks (4,5)[0] -> (5,5)[-0.5] -> (6,5)[-1.0] -> (7,5)[-1.5 lake].
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
      await waitStats(page, "s => s.controlled === 1");
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      assert.equal((await stageState(page)).stats.controlled, 1, "switching surface plane preserves selection");

      await drag(page, await cellPoint(page, 4, 5, 16), await cellPoint(page, 7, 5, -96));
      await waitTokenCell(page, tokens.Hero, 7, 5);
      await settle(page);
      let heroTd = await tokenData(page, tokens.Hero);
      assert.equal(heroTd.elevation, 10, "walking down negative ramp preserves level.elevation.base (10)");
      assert.equal(heroTd.surface?.band, "base", "Hero anchored on base band in sunken lake");

      // 3. Same-XY pylon ladder link `(7,5)` `base [-1.5] -> catwalk [+1.5]`: exact 3-cell / 6 m vertical transfer!
      await page.evaluate(async ({ id, MODULE_ID }) => {
        await canvas.scene.tokens.get(id).update({ [`flags.${MODULE_ID}.moved`]: new foundry.data.operators.ForcedDeletion() });
      }, { id: tokens.Hero, MODULE_ID });
      await page.waitForSelector('.isomap-surface-bar button.isomap-surface-traverse[data-traverse="catwalk"]');
      await page.click('.isomap-surface-bar button.isomap-surface-traverse[data-traverse="catwalk"]');
      await page.waitForFunction(([id, MODULE_ID]) =>
        canvas.scene.tokens.get(id)?.getFlag(MODULE_ID, "surface")?.band === "catwalk",
      [tokens.Hero, MODULE_ID], { timeout: 8000 });
      await settle(page);
      heroTd = await tokenData(page, tokens.Hero);
      assert.equal(heroTd.x, 700, "vertical link keeps same X");
      assert.equal(heroTd.y, 500, "vertical link keeps same Y");
      assert.equal(heroTd.elevation, 10, "vertical link preserves TokenDocument.elevation offset from level base");
      assert.equal(heroTd.surface?.levelId, levelId, "surface flag is Level-qualified");
      assert.equal(heroTd.surface?.band, "catwalk", "Hero transferred onto catwalk band");
      assert.equal(heroTd.moved, 6, `3-cell vertical link at 2 m/cell adds exactly 6 m (got ${heroTd.moved})`);
      assert.equal((await stageState(page)).stats.teleporting, false, "same-XY vertical transfer does not falsely animate teleport");

      // Reload verifies signed elevation + Level-qualified surface band survive reload!
      await viewScene(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      heroTd = await tokenData(page, tokens.Hero);
      assert.equal(heroTd.surface?.band, "catwalk", "surface band survives reload");
      assert.equal(heroTd.elevation, 10, "signed elevation offset survives reload");

      // 4. Two tokens at same XY (7,5): Hero on catwalk (+1.5), move Goblin underneath to (7,5) on base (-1.5).
      // On Top plane: Hero wins click over covered Goblin; selecting Goblin on base NEVER fades catwalk walls!
      await page.evaluate(async id => {
        await canvas.scene.tokens.get(id).update({ x: 700, y: 500 }, { animate: false });
        canvas.tokens.releaseAll();
      }, tokens.Goblin);
      await settle(page);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
      await waitStats(page, "s => s.plane === ''");
      await zoomPageAt(page, 7.5, 5.5, 3, 48);
      await click(page, await cellPoint(page, 7, 5, 120));
      await waitStats(page, "s => s.controlled === 1");
      assert.deepEqual(await controlled(page), ["Hero"], "Hero on upper catwalk wins click at shared XY (7,5)");

      // Selecting base swimmer Goblin at (7,5) MUST NOT fade catwalk walls (same-band cutaway invariant!).
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Goblin);
      await waitStats(page, "s => s.controlled === 1");
      await settle(page);
      assert.equal((await stageState(page)).stats.faded, 0, "base swimmer selection never fades upper catwalk walls");

      // Move Goblin to deck hole (8,6) on base -> visible & clickable through hole even on Top plane!
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 800, y: 600 }, { animate: false }), tokens.Goblin);
      await page.evaluate(() => canvas.tokens.releaseAll());
      await settle(page);
      await click(page, await cellPoint(page, 8, 6, -72));
      await waitStats(page, "s => s.controlled === 1");
      assert.deepEqual(await controlled(page), ["Goblin"], "lower token visible & clickable through catwalk hole (8,6)");

      // Move Goblin to (6,5) (z=-1.0, sprite center (64,384) directly occluded by opaque catwalk (8,7));
      // open HUD on Base plane, switch to Top -> HUD hides cleanly behind deck!
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 600, y: 500 }, { animate: false }), tokens.Goblin);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await settle(page);
      await click(page, await cellPoint(page, 6, 5, -40), { button: "right" });
      await page.waitForSelector(`.isomap-token-hud[data-token-id="${tokens.Goblin}"]:not([hidden])`);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
      await waitStats(page, "s => s.plane === ''");
      await page.waitForFunction(() => document.querySelector(".isomap-token-hud")?.hidden === true, null, { timeout: 6000 });

      // 5. Elevated door `catwalkDoor` at (9,5) z=+1.5 opens on Top/catwalk and is absent on Base plane.
      await page.evaluate(() => canvas.tokens.releaseAll());
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      await altClick(page, await cellPoint(page, 9, 5, 130));
      await waitStats(page, "s => s.doors?.catwalkDoor === 'open'");
      assert.equal((await sceneFlags(page)).doorStates?.[levelId]?.catwalkDoor, "open", "elevated catwalkDoor persisted in Level-scoped doorStates");

      // 6. Dais (+0.5) & flying actor behind tall foreground wall (3,5), and -2.5 cistern behind rim (11,12) trigger occlusion silhouettes!
      await page.evaluate(async ({ s, g }) => {
        await canvas.scene.updateEmbeddedDocuments("Token", [
          { _id: s, x: 200, y: 400, movementAction: "fly" },
          { _id: g, x: 900, y: 1000 },
        ], { animate: false });
        canvas.scene.tokens.get(s).object.control({ releaseOthers: true });
        canvas.scene.tokens.get(g).object.control({ releaseOthers: false });
      }, { s: tokens.Scout, g: tokens.Goblin });
      await settle(page);
      assert.ok((await stageState(page)).stats.occluded >= 1,
        `tokens behind tall foreground wall / cistern rim trigger silhouette occlusion (occluded=${(await stageState(page)).stats.occluded})`);

      // 7. Real synchronous Actor drag-and-drop onto catwalk with Shift (unsnapped) and Alt+GM (hidden)!
      const dropPt = await cellPoint(page, 8.28, 5.22, 96);
      const beforeTokCount = await page.evaluate(() => canvas.scene.tokens.size);
      await page.evaluate(({ pt, actorId, shiftKey, altKey }) => {
        const stage = document.getElementById("isomap-stage");
        const actor = game.actors.get(actorId);
        const dt = new DataTransfer();
        dt.setData("text/plain", JSON.stringify({ type: "Actor", uuid: actor.uuid }));
        stage.dispatchEvent(new DragEvent("drop", {
          bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y, shiftKey, altKey, dataTransfer: dt,
        }));
      }, { pt: dropPt, actorId: ids.scout, shiftKey: true, altKey: false });
      await page.waitForFunction(n => canvas.scene.tokens.size === n + 1, beforeTokCount, { timeout: 8000 });
      const shiftDrop = await page.evaluate(MODULE_ID => {
        const t = canvas.scene.tokens.contents.at(-1);
        return { x: t.x, y: t.y, elevation: t.elevation, hidden: t.hidden, surface: t.getFlag(MODULE_ID, "surface") };
      }, MODULE_ID);
      assert.equal(shiftDrop.surface?.band, "catwalk", "Shift-drop lands atomically on catwalk band");
      assert.equal(shiftDrop.elevation, 10, "Shift-drop preserves level.elevation.base");
      assert.ok(shiftDrop.x % 100 !== 0 || shiftDrop.y % 100 !== 0,
        `Shift-drop preserves unsnapped sub-cell position (${shiftDrop.x}, ${shiftDrop.y})`);

      const altPt = await cellPoint(page, 6, 5, 96);
      await page.evaluate(({ pt, actorId }) => {
        const stage = document.getElementById("isomap-stage");
        const actor = game.actors.get(actorId);
        const dt = new DataTransfer();
        dt.setData("text/plain", JSON.stringify({ type: "Actor", uuid: actor.uuid }));
        stage.dispatchEvent(new DragEvent("drop", {
          bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y, shiftKey: false, altKey: true, dataTransfer: dt,
        }));
      }, { pt: altPt, actorId: ids.scout });
      await page.waitForFunction(n => canvas.scene.tokens.size === n + 2, beforeTokCount, { timeout: 8000 });
      const altDrop = await page.evaluate(MODULE_ID => {
        const t = canvas.scene.tokens.contents.at(-1);
        return { hidden: t.hidden, surface: t.getFlag(MODULE_ID, "surface") };
      }, MODULE_ID);
      assert.equal(altDrop.hidden, true, "Alt+GM drop creates hidden token atomically");
      assert.equal(altDrop.surface?.band, "catwalk", "Alt+GM drop sets catwalk band atomically");

      // 8. Real cross-band Ctrl+Left-Drag teleport (catwalk -> base) + genuine negative-lake template placement + context loss!
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
      await waitStats(page, "s => s.plane === '' && s.controlled === 1");
      const goblinBeforeTp = await tokenData(page, tokens.Goblin);
      await page.keyboard.down("Control");
      try {
        await drag(page, await cellPoint(page, 7, 5, 112), await cellPoint(page, 2, 2, 0));
      } finally {
        await page.keyboard.up("Control");
      }
      await waitTokenCell(page, tokens.Hero, 2, 2);
      await settle(page);
      const heroAfterTp = await tokenData(page, tokens.Hero);
      const goblinAfterTp = await tokenData(page, tokens.Goblin);
      assert.equal(heroAfterTp.x, 200, "Hero teleported to target X=200");
      assert.equal(heroAfterTp.y, 200, "Hero teleported to target Y=200");
      assert.equal(heroAfterTp.surface?.band, "base", "Ctrl+Left-Drag cross-band teleport commits base support band");
      assert.equal(heroAfterTp.elevation, 10, "cross-band teleport preserves level.elevation.base");
      assert.deepEqual([goblinAfterTp.x, goblinAfterTp.y], [goblinBeforeTp.x, goblinBeforeTp.y], "unselected Goblin did not move");

      // Switch to Base plane and genuinely place a circle template on the negative lake (-1.5 -> -96 px lift) at (8, 6)!
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await page.click('#scene-controls button.tool[data-tool="templateCircle"]');
      await waitStats(page, "s => s.tool === 'templateCircle'");
      await drag(page, await cellPoint(page, 8, 6, -96), await cellPoint(page, 9, 6, -96));
      await waitStats(page, "s => s.templates === 1");
      const storedTpls = Object.values((await sceneFlags(page)).templates ?? {}).filter(t => t && t.levelId === levelId);
      assert.equal(storedTpls.length, 1, "exactly 1 negative-lake template stored");
      assert.equal(storedTpls[0].surface, "base", `negative-lake template stored on base band (got ${storedTpls[0].surface})`);
      assert.ok(Math.abs(storedTpls[0].x - 8) < 0.75 && Math.abs(storedTpls[0].y - 6) < 0.75,
        `negative-lake template stored at signed lake coords ~(8,6), not unlifted/top (got ${storedTpls[0].x},${storedTpls[0].y})`);
      await page.click('#scene-controls button.tool[data-tool="select"]');
      await loseAndRestoreContext(page);
      assert.equal((await stageState(page)).phase.state, "ready", "stacked v2 scene recovers cleanly from WebGL2 context loss");
    });

    // 9. Code Review R1 (#136 #2) — Mixed-viewer under-deck SIGHT isolation & hidden-to-visible animated walk!
    await withV2Scene({
      name: "Stacked Sight Security V2",
      bundle: stackedSightSecurityFixture(),
      relPath: "isomap-tests/v2-sight-security.zip",
      cols: 15,
      rows: 10,
      globalLight: false,
      darkness: 0.9,
      fog: true,
      tokens: [
        { key: "DeckViewer", name: "DeckViewer", actorId: ids.hero, x: 5, y: 4, sheet: "", sightRange: 60, surface: "upper" },
        { key: "BaseViewer", name: "BaseViewer", actorId: ids.hero, x: 2, y: 5, sheet: "", sightRange: 60, surface: "base" },
        { key: "UnderNpc", name: "UnderNpc", actorId: ids.goblin, x: 5, y: 5, sheet: "", sightEnabled: false, surface: "base" },
        { key: "WalkNpc", name: "WalkNpc", actorId: ids.scout, x: 13, y: 5, sheet: "", sightEnabled: false, surface: "base" },
      ],
    }, async ({ sceneId, tokens }) => {
      const player = await join(browser, "Player One");
      const p = player.page;
      try {
        await viewScene(p, sceneId);
        await waitStage(p, sceneId);
        // Control BOTH DeckViewer (on upper deck with XY LOS) AND BaseViewer (on base behind sight wall x=3.5).
        await p.evaluate(({ d, b }) => {
          canvas.scene.tokens.get(d).object.control({ releaseOthers: true });
          canvas.scene.tokens.get(b).object.control({ releaseOthers: false });
        }, { d: tokens.DeckViewer, b: tokens.BaseViewer });
        await waitStats(p, "s => s.mode === 'sight' && s.viewers === 2");
        await settle(p);
        assert.equal((await stageState(p)).stats.shown.includes(tokens.UnderNpc), false,
          "mixed deck LOS + behind-wall base viewer must NOT reveal under-deck NPC on Top plane");

        // Switching local plane to Base via the ladder at (5,4) must STILL NOT reveal UnderNpc!
        await p.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
        await waitStats(p, "s => s.plane === 'base'");
        await settle(p);
        assert.equal((await stageState(p)).stats.shown.includes(tokens.UnderNpc), false,
          "switching local view to Base plane must NOT grant deck viewer sight through solid deck");

        // Positive control: moving BaseViewer east of wall x=3.5 to (4,5) gives a SINGLE base viewer both LOS and band access!
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 500 }, { animate: false }), tokens.BaseViewer);
        await waitStats(p, `s => s.shown.includes(${JSON.stringify(tokens.UnderNpc)})`);

        // Animated walk hidden-to-visible (#136 #2): WalkNpc walks from hidden (13,5) across sight curtain x=9.5 to visible (7,5).
        await p.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.BaseViewer);
        await waitStats(p, "s => s.mode === 'sight' && s.viewers === 1");
        await settle(p);
        assert.equal((await stageState(p)).stats.shown.includes(tokens.WalkNpc), false,
          "WalkNpc starts strictly hidden behind sight curtain x=9.5");
        // Trigger smooth Titan walk (6 cells -> ~1.09s total; first ~636ms rendered behind x=9.5 even though destination is visible!).
        // Use `{ animate: false }` (matching Bridge#moveToken) so Foundry commits `document.x = 700` immediately and Titan runs its walk animation.
        const walkOriginPt = await cellPoint(p, 13, 5, 16);
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 700, y: 500 }, { animate: false }), tokens.WalkNpc);
        await waitStats(p, "s => s.moving === true", 4000);
        const midShown = (await stageState(p)).stats.shown;
        assert.equal(midShown.includes(tokens.WalkNpc), false,
          "hidden-to-visible animated walk must NOT expose WalkNpc in stats.shown while rendered position is still behind wall");
        await moveTo(p, walkOriginPt, 2);
        assert.equal((await stageState(p)).stats.hoverToken, "",
          "hidden origin of walking token must NOT be pickable/hoverable");
        await waitStats(p, `s => !s.moving && s.shown.includes(${JSON.stringify(tokens.WalkNpc)})`, 8000);
      } finally {
        await player.context.close();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 38. Items 2 & 6 — Non-Orthogonal Bevels, Custom Spans, twoSided Lighting, Diagonal Doors, 2x2 Footprints, sortLine & lightOffset
  // ---------------------------------------------------------------------------
  await run("38. v2 non-orthogonal bevels, custom spans, twoSided lighting, diagonal doors, 2x2 footprints, sortLine & lightOffset", async () => {
    await reset({ globalLight: false, darkness: 1.0 });
    await withV2Scene({
      name: "Geometry and Props V2",
      bundle: geometryAndPropsFixture(),
      relPath: "isomap-tests/v2-geometry-props.zip",
      cols: 14,
      rows: 14,
      globalLight: false,
      darkness: 1.0,
      tokens: [
        { key: "West", actorId: ids.hero, x: 5, y: 4, sheet: "", sightRange: 40 },
        { key: "East", actorId: ids.goblin, x: 9, y: 4, sheet: "", sightRange: 40 },
        { key: "Scout", actorId: ids.scout, x: 3, y: 7, sheet: "", sightRange: 40 },
      ],
    }, async ({ tokens }) => {
      // 1. twoSided:true partition at (7, 4) in MODE_SIGHT:
      //    West viewer (red room) sees red-lit partition (NEVER borrows unseen blue from east!).
      //    East viewer (blue room) sees blue-lit partition (NEVER borrows unseen red from west!).
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.West);
      await waitStats(page, "s => s.mode === 'sight' && s.viewers === 1");
      await zoomPageAt(page, 7, 4, 5, 32);
      const westShot = await page.screenshot().then(decodeShot);
      const partPt = await cellPoint(page, 7, 4, 48);
      const westColor = mean(westShot, partPt.x, partPt.y, 12);
      assert.ok(westColor[0] > westColor[2] + 25 && westColor[0] > 70,
        `twoSided partition lit RED from west side without borrowing unseen blue (rgb=${westColor.map(Math.round)}, pt=${Math.round(partPt.x)},${Math.round(partPt.y)}, mode=${(await stageState(page)).stats.mode}, viewers=${(await stageState(page)).stats.viewers})`);

      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.East);
      await waitStats(page, "s => s.mode === 'sight' && s.viewers === 1");
      await settle(page);
      const eastShot = await page.screenshot().then(decodeShot);
      const eastColor = mean(eastShot, partPt.x, partPt.y, 12);
      assert.ok(eastColor[2] > eastColor[0] + 25 && eastColor[2] > 70,
        `twoSided partition lit BLUE from east side without borrowing unseen red (rgb=${eastColor.map(Math.round)})`);

      // 2. Diagonal door `diagDoor` at (4, 4) (`wall-nw`, `twoSided: true`): hover & click from west side in SIGHT!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.West);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      const diagPt = await cellPoint(page, 4, 4, 36);
      await withAlt(page, async () => {
        await moveTo(page, diagPt, 4);
        await waitStats(page, "s => s.hoverDoor === 'diagDoor'");
        await click(page, diagPt);
      });
      await waitStats(page, "s => s.doors?.diagDoor === 'open'");

      // 3. Reversed custom NW bevel endpoints `(3, 8)` vs `(7, 8)` give identical front/back ordering,
      //    and edge-on `dx == dy` custom wall `(10, 10)` renders cleanly without NaN.
      await page.evaluate(() => canvas.scene.update({ "environment.globalLight.enabled": true }));
      await page.waitForTimeout(150);
      await settle(page);
      // Place Scout strictly behind forward NW bevel (3,8) at (2,7) vs behind reversed NW bevel (7,8) at (6,7),
      // plus negative control IN FRONT at (4,9): BOTH bevels must actively fade (`>= 1`), front control must NOT (`0`).
      await page.evaluate(async id => {
        await canvas.scene.tokens.get(id).update({ x: 200, y: 700 }, { animate: false });
        canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
      }, tokens.Scout);
      await settle(page);
      const fwdStats = (await stageState(page)).stats;
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 600, y: 700 }, { animate: false }), tokens.Scout);
      await settle(page);
      const revStats = (await stageState(page)).stats;
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 900 }, { animate: false }), tokens.Scout);
      await settle(page);
      const frontStats = (await stageState(page)).stats;
      assert.ok(fwdStats.faded >= 1 && revStats.faded >= 1,
        `forward and reversed custom NW bevels BOTH actively cut away behind token (fwd=${fwdStats.faded}, rev=${revStats.faded})`);
      assert.equal(frontStats.faded, 0, `negative control in front of bevels does not cut away (front=${frontStats.faded})`);

      // 4. 2x2 boulder (3,10) lit brightly outside its own sight box + contrasting lightOffset:[0,0] vs [0.8,0]!
      await page.evaluate(() => {
        canvas.tokens.releaseAll();
        return canvas.scene.update({ "environment.globalLight.enabled": false });
      });
      await page.waitForTimeout(150);
      await settle(page);
      const fullShot = await page.screenshot().then(decodeShot);
      const boulderPt = await cellPoint(page, 3.8, 10.8, 40);
      const boulderLum = luma(mean(fullShot, boulderPt.x, boulderPt.y, 10));
      assert.ok(boulderLum > 45, `2x2 boulder receives light outside its own sight box (luma=${boulderLum.toFixed(1)})`);
      const zeroOffPt = await cellPoint(page, 11, 5, 32);
      const shiftOffPt = await cellPoint(page, 11, 6, 32);
      const lumZeroOff = luma(mean(fullShot, zeroOffPt.x, zeroOffPt.y, 6));
      const lumShiftOff = luma(mean(fullShot, shiftOffPt.x, shiftOffPt.y, 6));
      assert.ok(lumShiftOff > lumZeroOff + 40,
        `lightOffset:[0,0] stays dark west of wall while [0.8,0] samples bright east lamp (zero=${lumZeroOff.toFixed(1)}, shift=${lumShiftOff.toFixed(1)})`);

      // 5. Contrasting explicit `sortLine` order controls:
      //    Identical cyan panels at (9,11) (sortLine y=11.45 -> IN FRONT of token at (9,11)) vs
      //    (11,11) (sortLine y=10.55 -> BEHIND token at (11,11)).
      await page.evaluate(async ({ s, e }) => {
        await canvas.scene.update({ "environment.globalLight.enabled": true });
        await canvas.scene.updateEmbeddedDocuments("Token", [
          { _id: s, x: 900, y: 1100 },
          { _id: e, x: 1100, y: 1100 },
        ], { animate: false });
        canvas.tokens.releaseAll();
      }, { s: tokens.Scout, e: tokens.East });
      await page.waitForTimeout(150);
      await settle(page);
      await zoomPageAt(page, 10, 11, 4, 24);
      const sortShot = await page.screenshot().then(decodeShot);
      const frontPropPt = await cellPoint(page, 9, 11, 28);
      const backPropPt = await cellPoint(page, 11, 11, 28);
      const isCyan = c => c[2] > c[0] + 60 && c[1] > c[0] + 60;
      const frontCyanPx = count(sortShot, frontPropPt.x - 10, frontPropPt.y - 14, frontPropPt.x + 10, frontPropPt.y + 14, isCyan);
      const backCyanPx = count(sortShot, backPropPt.x - 10, backPropPt.y - 14, backPropPt.x + 10, backPropPt.y + 14, isCyan);
      assert.ok(frontCyanPx > backCyanPx + 40,
        `explicit sortLine places (9,11) cyan panel in front of pawn and (11,11) behind pawn (frontCyan=${frontCyanPx}, backCyan=${backCyanPx})`);
    });
  });

  // ---------------------------------------------------------------------------
  // 39. Item 3 — Emissive, Unlit, Premultiplied Additive, Negative Controls & Per-Light Flicker/Halo Controls
  // ---------------------------------------------------------------------------
  await run("39. v2 emissive, unlit, premultiplied additive blend, negative controls (sight/fog/BLANK) & per-light flicker/halo controls", async () => {
    await reset({ globalLight: false, darkness: 1.0 });
    await withV2Scene({
      name: "Emissive and Lights V2",
      bundle: emissiveAndLightsFixture(),
      relPath: "isomap-tests/v2-emissive-lights.zip",
      cols: 14,
      rows: 12,
      globalLight: false,
      darkness: 1.0,
      fog: true,
      tokens: [
        { key: "West", actorId: ids.hero, x: 3, y: 4, sheet: "", sightRange: 50 },
        { key: "East", actorId: ids.goblin, x: 9, y: 4, sheet: "", sightRange: 50 },
      ],
    }, async ({ tokens }) => {
      // 1. Dark west room (zero local lights, controlled West viewer):
      //    ordinary (2,4) dark < emissive 0.5 (3,6) < unlit:true (4,4), and placement emissive:0 / unlit:false overrides layer!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.West);
      await waitStats(page, "s => s.mode === 'sight' && s.viewers === 1");
      await zoomPageAt(page, 4.2, 5.6, 3, 16);
      const darkShot = decodeShot(await page.screenshot());
      const sampleAt = async (x, y, lift = 28, r = 6) => {
        const pt = await cellPoint(page, x, y, lift);
        return mean(darkShot, pt.x, pt.y, r);
      };
      const lumOrd = luma(await sampleAt(2, 4));
      const lumOverride0 = luma(await sampleAt(2, 6));
      const lumOverrideFalse = luma(await sampleAt(2, 7));
      const lumHalf = luma(await sampleAt(3, 6));
      const lumUnlit = luma(await sampleAt(4, 4));
      assert.ok(lumUnlit > 140, `unlit:true beacon renders full bright in dark room (luma=${lumUnlit.toFixed(1)})`);
      assert.ok(lumHalf > lumOrd + 15 && lumHalf < lumUnlit - 15,
        `emissive:0.5 renders strictly between ordinary and unlit (ord=${lumOrd.toFixed(1)}, half=${lumHalf.toFixed(1)}, unlit=${lumUnlit.toFixed(1)})`);
      assert.ok(Math.abs(lumOverride0 - lumOrd) < 25 && Math.abs(lumOverrideFalse - lumOrd) < 25,
        `placement emissive:0 & unlit:false override layer emissive:0.8 (o0=${lumOverride0.toFixed(1)}, of=${lumOverrideFalse.toFixed(1)}, ord=${lumOrd.toFixed(1)})`);

      // 2. Premultiplied additive (`ONE+ONE`): half-alpha white strip at (5,4) brightens WITHOUT dimming underlying floor,
      //    matched non-saturating sRGB-180 pair `(4,8)` (`alpha:0.5`) vs `(4,7)` (`alpha:1.0`) proves linear ~0.5x delta
      //    (explicitly rejecting squared-alpha 0.25x!), and tinted green additive strip (5,6) adds green!
      const floorRef = luma(await sampleAt(4, 5, 0, 8));
      const addHalfLum = luma(await sampleAt(5, 4, 16, 8));
      assert.ok(addHalfLum > floorRef + 90,
        `half-alpha white additive strip adds ~127 luma without dimming or squaring (add=${addHalfLum.toFixed(1)}, floor=${floorRef.toFixed(1)})`);
      const addMidHalf = luma(await sampleAt(4, 8, 16, 6));
      const addMidFull = luma(await sampleAt(4, 7, 16, 6));
      const deltaHalf = addMidHalf - floorRef;
      const deltaFull = addMidFull - floorRef;
      const addRatio = deltaHalf / Math.max(deltaFull, 1);
      assert.ok(deltaFull > 120 && addRatio >= 0.40 && addRatio <= 0.60,
        `premultiplied ONE+ONE half-vs-full additive ratio ~0.50 (rejects squared 0.25): ratio=${addRatio.toFixed(3)} (dHalf=${deltaHalf.toFixed(1)}, dFull=${deltaFull.toFixed(1)}, floor=${floorRef.toFixed(1)})`);
      const addGreen = await sampleAt(5, 6, 20, 6);
      assert.ok(addGreen[1] > addGreen[0] + 35 && addGreen[1] > addGreen[2] + 30,
        `tinted additive green strip adds green channel (rgb=${addGreen.map(Math.round)})`);

      // 3. Negative controls behind closed sight wall (x=6.5) for GM (bounded by GM ghost, zero emissive glow)
      //    and for Player One (strictly pitch black 0.0 behind sight wall, zero emissive/additive leakage)!
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      const negShot = await page.screenshot().then(decodeShot);
      const unseenUnlitPt = await cellPoint(page, 9, 5, 28);
      const unseenAddPt = await cellPoint(page, 9, 7, 20);
      assert.ok(luma(mean(negShot, unseenUnlitPt.x, unseenUnlitPt.y, 10)) < 15,
        `GM unseen unlit behind sight wall shows only dim ghost, no emissive glow (${luma(mean(negShot, unseenUnlitPt.x, unseenUnlitPt.y, 10)).toFixed(1)})`);
      assert.ok(luma(mean(negShot, unseenAddPt.x, unseenAddPt.y, 10)) < 15,
        `GM unseen additive behind sight wall does not glow (${luma(mean(negShot, unseenAddPt.x, unseenAddPt.y, 10)).toFixed(1)})`);

      // Explore east room, then return to west room -> remembered east unlit/additive must NOT glow at full brightness!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.East);
      await waitStats(page, "s => s.explored > 0");
      await settle(page);
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.West);
      await settle(page);
      const memShot = await page.screenshot().then(decodeShot);
      const memUnlitLum = luma(mean(memShot, unseenUnlitPt.x, unseenUnlitPt.y, 10));
      assert.ok(memUnlitLum < 70, `remembered-only unlit does not glow at full strength (luma=${memUnlitLum.toFixed(1)})`);

      // 4. Per-light controls in east room: steady halo:false (11,3) vs steady haloRadius:1 (8,3) vs haloRadius:2.5 (8,8),
      //    plus disabling global flicker freezes frame-to-frame output cleanly!
      await page.evaluate(() => canvas.tokens.releaseAll());
      await settle(page);
      const haloShot = await page.screenshot().then(decodeShot);
      const pNoHalo = await cellPoint(page, 11, 3, 36);
      const pSmallHalo = await cellPoint(page, 8, 3, 36);
      const pBigHalo = await cellPoint(page, 8, 8, 36);
      const isBrightHalo = c => luma(c) > 195;
      const noHaloPx = count(haloShot, pNoHalo.x - 24, pNoHalo.y - 24, pNoHalo.x + 24, pNoHalo.y + 24, isBrightHalo);
      const smallHaloPx = count(haloShot, pSmallHalo.x - 36, pSmallHalo.y - 36, pSmallHalo.x + 36, pSmallHalo.y + 36, isBrightHalo);
      const bigHaloPx = count(haloShot, pBigHalo.x - 60, pBigHalo.y - 60, pBigHalo.x + 60, pBigHalo.y + 60, isBrightHalo);
      assert.equal(noHaloPx, 0, `halo:false suppresses glow billboard (px=${noHaloPx})`);
      assert.ok(bigHaloPx > smallHaloPx && smallHaloPx > 10,
        `haloRadius:2.5 draws strictly larger glow halo than 1.0 (small=${smallHaloPx}, big=${bigHaloPx})`);

      // Disabling global flicker renders steady on next frame (zero frame-to-frame drift).
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "flicker", false), MODULE_ID);
      await page.waitForTimeout(150);
      await settle(page);
      const steadyA = await page.screenshot().then(decodeShot);
      await page.waitForTimeout(350);
      const steadyB = await page.screenshot().then(decodeShot);
      assert.equal(difference(steadyA, steadyB, 200, 120, 1200, 780), 0,
        "disabling global flicker renders identical steady frames");
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "flicker", true), MODULE_ID);

      // Player One negative controls: pitch-black 0.0 behind sight wall (x=6.5) AND in MODE_BLANK!
      const player = await join(browser, "Player One");
      const p = player.page;
      try {
        await viewScene(p, await page.evaluate(() => canvas.scene.id));
        await waitStage(p, await page.evaluate(() => canvas.scene.id));
        await waitStats(p, "s => s.mode === 'sight' && s.viewers === 1");
        await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
        await p.waitForTimeout(120);
        await settle(p);
        const pSightShot = await p.screenshot().then(decodeShot);
        const pUnseenUnlit = await cellPoint(p, 9, 5, 28);
        const pUnseenAdd = await cellPoint(p, 9, 7, 20);
        assert.equal(luma(mean(pSightShot, pUnseenUnlit.x, pUnseenUnlit.y, 10)), 0, "player sees 0.0 luma on unseen unlit behind sight wall");
        assert.equal(luma(mean(pSightShot, pUnseenAdd.x, pUnseenAdd.y, 10)), 0, "player sees 0.0 luma on unseen additive behind sight wall");

        await page.evaluate(id => game.actors.get(id).createEmbeddedDocuments("ActiveEffect",
          [{ name: "Burrowed", img: "icons/svg/mole.svg", statuses: [CONFIG.specialStatusEffects.BURROW] }]), ids.hero);
        await waitStats(p, "s => s.mode === 'blank'");
        await settle(p);
        const blankShot = await p.screenshot().then(decodeShot);
        const bPt = await cellPoint(p, 4, 4, 28);
        assert.ok(luma(mean(blankShot, bPt.x, bPt.y, 12)) < 15, "MODE_BLANK suppresses emissive/additive glow");
      } finally {
        await player.context.close();
        await page.evaluate(async aid => {
          const a = game.actors.get(aid);
          const effs = a?.effects.map(e => e.id) ?? [];
          if (effs.length) await a.deleteEmbeddedDocuments("ActiveEffect", effs);
        }, ids.hero);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 40. Item 4 — Secret Doors, Authenticated GM mapAction Query, Off-Scene --policy, 4 Blocker Combos & Toggleable Features
  // ---------------------------------------------------------------------------
  await run("40. v2 secret doors, authenticated GM mapAction query, off-scene --policy service, 4 blocker combos & toggleable features", async () => {
    await reset({ globalLight: true });
    await withV2Scene({
      name: "Secret Doors & Features V2",
      bundle: stackedDungeonFixture(),
      relPath: "isomap-tests/v2-secret-features.zip",
      cols: 16,
      rows: 14,
      globalLight: false,
      darkness: 0.9,
      tokens: [
        { key: "Hero", actorId: ids.hero, x: 11, y: 4, sheet: "", sightRange: 40 },
        { key: "Scout", actorId: ids.scout, x: 13, y: 4, sheet: "", sightRange: 20 },
      ],
      extraLevels: [{ name: "Second Level", relPath: "isomap-tests/v2-secret-features.zip" }],
    }, async ({ sceneId, levelId, levelIds, tokens }) => {
      const player = await join(browser, "Player One");
      const p = player.page;
      try {
        await viewScene(p, sceneId);
        await waitStage(p, sceneId);
        await waitStats(p, "s => s.mode === 'sight' && s.controlled === 1");

        // 1. Secret door has NO runtime flag override initially!
        assert.deepEqual((await sceneFlags(page)).doorStates, {}, "secretDoor starts with zero runtime flag overrides");
        assert.equal((await stageState(page)).stats.doors.secretDoor, "secret", "GM sees secretDoor in stats.doors");
        assert.equal("secretDoor" in (await stageState(p)).stats.doors, false, "player stats.doors omits unrevealed secretDoor");

        // Player scans entire panel height of secretDoor (12, 4): zero hoverDoor, zero pointer cursor, click does nothing!
        await p.evaluate(() => ui.notifications.clear());
        await withAlt(p, async () => {
          for (const lift of [0, 24, 48, 72]) {
            const pt = await cellPoint(p, 12, 4, lift);
            await moveTo(p, pt, 3);
            const st = (await stageState(p)).stats;
            assert.equal(st.hoverDoor, "", `player hoverDoor empty over secretDoor at lift=${lift}`);
            const cursor = await p.evaluate(() => document.querySelector("#isomap-stage > canvas")?.dataset.cursor ?? "");
            assert.notEqual(cursor, "pointer", `player cursor not pointer over secretDoor at lift=${lift}`);
          }
          await click(p, await cellPoint(p, 12, 4, 36));
        });
        await page.waitForTimeout(200);
        assert.deepEqual((await sceneFlags(page)).doorStates, {}, "player clicking unrevealed secret leaves flags untouched");

        // 2. Unauthorized, spoofed, legacy socket, gmOnly:false feature, paused, off-Level & malformed writes all fail closed!
        await p.evaluate(sid => game.socket.emit("module.foundry-isomap",
          { action: "door", scene: sid, id: "ironDoor", state: "open", user: game.user.id }), sceneId);
        await page.waitForTimeout(200);
        assert.deepEqual((await sceneFlags(page)).doorStates, {}, "legacy door socket cannot mutate flags");

        const pSecretQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "secretDoor", state: "open" }), { sid: sceneId, lid: levelId });
        const pUnknownQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "doesNotExist", state: "open" }), { sid: sceneId, lid: levelId });
        assert.deepEqual(pSecretQ, { ok: false, code: "denied" }, "player query on secretDoor denied");
        assert.deepEqual(pUnknownQ, pSecretQ, "secretDoor denial is indistinguishable from unknown door");

        // Player cannot toggle even `gmOnly: false` feature (`bankPublic`)!
        const pFeatQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "feature", scene: sid, levelId: lid, id: "bankPublic", active: false }), { sid: sceneId, lid: levelId });
        assert.deepEqual(pFeatQ, { ok: false, code: "denied" }, "player cannot toggle gmOnly:false feature");

        // Off-Level & malformed queries denied.
        const offLevelQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open" }), { sid: sceneId, lid: levelIds[1] });
        assert.deepEqual(offLevelQ, { ok: false, code: "denied" }, "off-Level player door query denied");
        const badOpQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "dropTable", scene: sid, levelId: lid }), { sid: sceneId, lid: levelId });
        assert.deepEqual(badOpQ, { ok: false, code: "denied" }, "malformed op denied");

        // Paused player door query rejected!
        await page.evaluate(() => game.togglePause(true, { broadcast: true }));
        await p.waitForFunction(() => game.paused);
        const pausedDoorQ = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open" }), { sid: sceneId, lid: levelId });
        assert.deepEqual(pausedDoorQ, { ok: false, code: "paused" }, "paused player door query rejected");
        await page.evaluate(() => game.togglePause(false, { broadcast: true }));
        await p.waitForFunction(() => !game.paused);

        // 3. GM reveal (`secret -> closed`): secretDoor has authored `blockSight: false`, so Scout at (13,4) becomes visible on reveal!
        assert.equal((await stageState(p)).stats.shown.includes(tokens.Scout), false,
          "unrevealed secretDoor blocks sight even with blockSight:false");
        const revRes = await page.evaluate(() => game.modules.get("foundry-isomap").api.revealDoor("secretDoor"));
        assert.equal(revRes.ok, true, "GM revealDoor succeeds");
        await waitStats(p, "s => s.doors?.secretDoor === 'closed'");
        await settle(p);
        assert.equal((await stageState(p)).stats.shown.includes(tokens.Scout), true,
          "revealed secretDoor honors authored blockSight:false (admits sight while still closed!)");

        // Player opens revealed secretDoor, then serialized GM lock vs Player toggle race!
        const openRes = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "secretDoor", state: "open", expected: "closed" }), { sid: sceneId, lid: levelId });
        assert.equal(openRes.ok, true, "player opens revealed secretDoor");
        await waitStats(page, "s => s.doors?.secretDoor === 'open'");

        const [lockRace, toggleRace] = await Promise.all([
          page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
            { op: "door", scene: sid, levelId: lid, id: "secretDoor", state: "locked", expected: "open" }), { sid: sceneId, lid: levelId }),
          p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
            { op: "door", scene: sid, levelId: lid, id: "secretDoor", state: "closed", expected: "open" }), { sid: sceneId, lid: levelId }),
        ]);
        assert.equal([lockRace.ok, toggleRace.ok].filter(Boolean).length, 1,
          `serialized lock vs toggle race admits exactly 1 winner (gm=${lockRace.ok}/${lockRace.code}, p=${toggleRace.ok}/${toggleRace.code})`);

        // 4. GM Map Features & Secret Doors dialog: toggle `bridgeSwitch` ON + re-conceal `secretDoor`!
        await page.click('#scene-controls button.tool[data-tool="mapFeatures"]');
        await page.waitForSelector('.isomap-feature-row input[data-feature-id="bridgeSwitch"]');
        await page.evaluate(() => foundry.applications.instances.get("isomap-map-features")?.setPosition({ left: 90, top: 80 }));
        await page.check('.isomap-feature-row input[data-feature-id="bridgeSwitch"]');
        await waitStats(page, "s => s.doors?.featureDoor === 'closed'");
        await settle(page);
        assert.equal((await sceneFlags(page)).features?.[levelId]?.bridgeSwitch, true, "bridgeSwitch persisted in Level-scoped features flag");
        assert.equal((await sceneFlags(page)).features?.[levelIds[1]], undefined, "Level 2 features remain isolated");
        // Verify synchronized bridge cell override: pit (11,6) is now walkable `#`, inverse console swapped, featureDoor active!
        await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
        await drag(page, await cellPoint(page, 11, 4, 16), await cellPoint(page, 11, 6));
        await waitTokenCell(page, tokens.Hero, 11, 6);
        await settle(page);

        // Re-conceal `secretDoor` via dialog -> removes override (`ForcedDeletion`) and blocks sight again!
        await page.click('.isomap-secret-toggle[data-secret-door-id="secretDoor"]');
        await waitStats(page, "s => s.doors?.secretDoor === 'secret'");
        await waitStats(p, "s => !('secretDoor' in s.doors)");
        assert.equal((await sceneFlags(page)).doorStates?.[levelId]?.secretDoor, undefined,
          "re-concealing secretDoor deletes override flag cleanly");

        // Reset All features restores defaults via ForcedDeletion.
        await page.click('.isomap-feature-reset[data-action="reset-features"]');
        await waitStats(page, "s => !('featureDoor' in s.doors)");
        assert.equal((await sceneFlags(page)).features?.[levelId], undefined, "reset features clears Level flag cleanly");
        await page.evaluate(() => foundry.applications.instances.get("isomap-map-features")?.close());
        await page.waitForTimeout(100);

        // 4b. Code Review / A/B regression (#144, #145, #147): repeated mounted GM door & feature toggles
        //     must NOT invalidate live policy via V14 `BaseScene.shimData` nonenumerable `background` getter,
        //     and must trigger ZERO additional ZIP fetches!
        const mountedRel = "isomap-tests/v2-secret-features.zip";
        const zipBeforeToggles = await page.evaluate(rel =>
          performance.getEntriesByType("resource").filter(e => e.name.includes(rel)).length, mountedRel);
        let extraZipRequests = 0;
        const mountedGlob = `**/${mountedRel}*`;
        await page.route(mountedGlob, async route => {
          extraZipRequests++;
          await route.continue();
        });
        try {
          for (const [nextState, expState] of [["open", "closed"], ["closed", "open"], ["open", "closed"], ["closed", "open"]]) {
            const r = await page.evaluate(({ sid, lid, nextState, expState }) =>
              game.users.activeGM.query("foundry-isomap.mapAction",
                { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: nextState, expected: expState }),
              { sid: sceneId, lid: levelId, nextState, expState });
            assert.equal(r.ok, true, `mounted GM ironDoor -> ${nextState} succeeds (${JSON.stringify(r)})`);
            await waitStats(page, `s => s.doors?.ironDoor === '${nextState}'`);
          }
          for (const active of [true, false]) {
            const rf = await page.evaluate(({ sid, lid, active }) =>
              game.users.activeGM.query("foundry-isomap.mapAction",
                { op: "feature", scene: sid, levelId: lid, id: "bridgeSwitch", active }),
              { sid: sceneId, lid: levelId, active });
            assert.equal(rf.ok, true, `mounted GM bridgeSwitch -> ${active} succeeds (${JSON.stringify(rf)})`);
            await waitStats(page, active ? "s => s.doors?.featureDoor === 'closed'" : "s => !('featureDoor' in s.doors)");
          }
          const zipAfterToggles = await page.evaluate(rel =>
            performance.getEntriesByType("resource").filter(e => e.name.includes(rel)).length, mountedRel);
          assert.equal(extraZipRequests, 0,
            `repeated mounted GM door/feature toggles trigger 0 ZIP network requests (got ${extraZipRequests})`);
          assert.equal(zipAfterToggles, zipBeforeToggles,
            `repeated mounted GM toggles add 0 ZIP resource entries (${zipBeforeToggles} -> ${zipAfterToggles})`);
        } finally {
          await page.unroute(mountedGlob);
        }

        // 5. All 4 closed-door blocker combos (`ironDoor`, `grateDoor`, `curtainDoor`, `archDoor`)!
        // Drag the pawn through each closed door to exercise its movement blocker independently.
        await page.evaluate(async id => {
          await canvas.scene.tokens.get(id).update({ x: 1100, y: 1000 }, { animate: false });
          canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
        }, tokens.Hero);
        await settle(page);
        // `curtainDoor` at (12, 10) (`blockMove: false, blockSight: true`): Hero walks right through while closed!
        await drag(page, await cellPoint(page, 11, 10, 16), await cellPoint(page, 13, 10));
        await waitTokenCell(page, tokens.Hero, 13, 10);
        assert.equal((await stageState(page)).stats.doors.curtainDoor, "closed", "curtainDoor stays closed when walked through");
        // `archDoor` at (12, 11) (`blockMove: false, blockSight: false`): Hero walks right through while closed!
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1100, y: 1100 }, { animate: false }), tokens.Hero);
        await settle(page);
        await drag(page, await cellPoint(page, 11, 11, 16), await cellPoint(page, 13, 11));
        await waitTokenCell(page, tokens.Hero, 13, 11);
        assert.equal((await stageState(page)).stats.doors.archDoor, "closed", "archDoor stays closed when walked through");
        // `ironDoor` at (12, 8) (`blockMove: true`) and `grateDoor` at (12, 9) (`blockMove: true, blockSight: false`): block movement!
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1100, y: 900 }, { animate: false }), tokens.Hero);
        await settle(page);
        let grateDrag = null;
        await drag(page, await cellPoint(page, 11, 9, 16), await cellPoint(page, 13, 9), { hold: async () => {
          await waitStats(page, "s => s.gesture === 3");
          await page.waitForTimeout(120);
          grateDrag = (await stageState(page)).stats;
        } });
        assert.equal(grateDrag.pathOk, false, "closed grateDoor (blockMove:true) blocks movement");
        await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1100, y: 800 }, { animate: false }), tokens.Hero);
        await settle(page);
        let ironDrag = null;
        await drag(page, await cellPoint(page, 11, 8, 16), await cellPoint(page, 13, 8), { hold: async () => {
          await waitStats(page, "s => s.gesture === 3");
          await page.waitForTimeout(120);
          ironDrag = (await stageState(page)).stats;
        } });
        assert.equal(ironDrag.pathOk, false, "closed ironDoor (blockMove:true) blocks movement");

        // 6. Off-scene GM `--policy` service on a NEVER-MOUNTED valid v2 bundle (guaranteed not in GM LRU!),
        //    real stale-source race (delayed HTTP read while Level background.src changes), template ops stale-source
        //    rejection, receipt-deadline expiry, and GM handover (`userConnected`)!
        await viewScene(page, ids.plain);
        const neverRel = "isomap-tests/v2-never-mounted.zip";
        const staleRel = "isomap-tests/v2-stale-race.zip";
        const staleReplRel = "isomap-tests/v2-stale-replacement.zip";
        const expiryRel = "isomap-tests/v2-expiry-race.zip";
        const harmlessRel = "isomap-tests/v2-harmless-user-edit.zip";
        const handoverRel = "isomap-tests/v2-gm-handover.zip";
        const freshBundle = stackedDungeonFixture();
        publish(dataPath, neverRel, freshBundle);
        publish(dataPath, staleRel, freshBundle);
        publish(dataPath, staleReplRel, freshBundle);
        publish(dataPath, expiryRel, freshBundle);
        publish(dataPath, harmlessRel, freshBundle);
        publish(dataPath, handoverRel, freshBundle);

        const offScenes = await page.evaluate(async ({ neverRel, staleRel, heroId }) => {
          const makeOff = async (name, rel) => {
            const s = await Scene.create({
              name, active: false, navigation: true, tokenVision: true,
              ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
              padding: 0, width: 1600, height: 1400,
              grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
              levels: [{ name: "Main", background: { src: `#${rel}` } }],
            });
            const lid = s.levels.contents[0].id;
            const actor = game.actors.get(heroId);
            const doc = (await actor.getTokenDocument({ x: 1100, y: 800, level: lid })).toObject();
            await s.createEmbeddedDocuments("Token", [doc]);
            return { sid: s.id, lid };
          };
          return {
            never: await makeOff("NeverMountedOffSceneV2", neverRel),
            navigation: await makeOff("MountDuringReadV2", neverRel),
            stale: await makeOff("StaleRaceOffSceneV2", staleRel),
            broken: await makeOff("BrokenBundleOffScene", "isomap-tests/does-not-exist-404.zip"),
          };
        }, { neverRel, staleRel, heroId: ids.hero });

        try {
          // 6a. Never-mounted valid v2 bundle: Player views it while GM stays on Plain -> GM runs real --policy lookup!
          await viewScene(p, offScenes.never.sid);
          await waitStage(p, offScenes.never.sid);
          const neverRes = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
            { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.never);
          assert.equal(neverRes.ok, true, `never-mounted off-scene --policy lookup succeeds (got ${JSON.stringify(neverRes)})`);
          await waitStats(p, "s => s.doors?.ironDoor === 'open'");

          // A navigation handoff, unlike an actual source change, must not reject the caller.
          // Hold the first ZIP request only: the replacement reader must proceed independently.
          const nav = offScenes.navigation;
          await viewScene(p, nav.sid);
          await waitStage(p, nav.sid);
          for (const entering of [true, false]) {
            const held = Promise.withResolvers();
            const release = Promise.withResolvers();
            const glob = `**/${neverRel}*`;
            let reads = 0;
            const holdFirst = async route => {
              if (++reads === 1) {
                held.resolve();
                await release.promise;
              }
              // Unmount/reader replacement can abort the intercepted request.
              await route.continue().catch(() => {});
            };
            await page.route(glob, holdFirst);
            try {
              const query = () => p.evaluate(({ sid, lid, entering }) => game.users.activeGM.query("foundry-isomap.mapAction",
                { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: entering ? "open" : "closed",
                  expected: entering ? "closed" : "open" }, { timeout: 9000 }), { ...nav, entering });

              // First transition: GM is on Plain when the player starts a headless policy read.
              // Second: GM's live map fetch starts first, and the query waits on that mount.
              if (!entering) {
                await viewScene(page, nav.sid);
                await withTimeout(held.promise, 5000, "incomplete live map fetch");
                await page.evaluate(() => {
                  const name = "foundry-isomap.mapAction";
                  const original = CONFIG.queries[name];
                  // Signal only after the real authenticated handler has admitted the request
                  // and reached its first await. Do not substitute or change its result.
                  globalThis.navQuery = { original, received: false };
                  CONFIG.queries[name] = (...args) => {
                    const result = original(...args);
                    globalThis.navQuery.received = true;
                    return result;
                  };
                });
              }
              const started = performance.now();
              const pending = query();
              if (entering) {
                await withTimeout(held.promise, 5000, "player's pending off-scene policy read");
                await viewScene(page, nav.sid);
              } else {
                await page.waitForFunction(() => globalThis.navQuery.received, null, { timeout: 3000 });
                await viewScene(page, ids.plain);
              }
              const result = await pending;
              const state = entering ? "open" : "closed";
              assert.deepEqual(result, { ok: true, state }, `player door action survives GM ${entering ? "arrival" : "departure"}`);
              assert.ok(performance.now() - started < 6000, "navigation did not restart the policy read budget");
              assert.equal(reads, 2, "one held read and one replacement read");
              await waitStats(p, `s => s.doors.ironDoor === '${state}'`);
              assert.equal((await sceneFlags(page, nav.sid)).doorStates[nav.lid]?.ironDoor, entering ? "open" : undefined,
                "Level override is persisted on open and removed on return to authored state");
            } finally {
              release.resolve();
              await page.unroute(glob, holdFirst);
              if (!entering) await page.evaluate(() => {
                if (globalThis.navQuery) CONFIG.queries["foundry-isomap.mapAction"] = globalThis.navQuery.original;
                delete globalThis.navQuery;
              });
              if (await page.evaluate(() => canvas.scene.id) !== ids.plain) await viewScene(page, ids.plain);
            }
          }

          // 6b. Real stale-source race: hold GM's fetch of `v2-stale-race.zip`, mutate Level background.src mid-read,
          //     then release HTTP 200 bytes -> door + all 4 template ops fail closed with ZERO late writes!
          await viewScene(p, offScenes.stale.sid);
          await waitStage(p, offScenes.stale.sid);
          let fetchArrived;
          const fetchArrivedP = new Promise(r => { fetchArrived = r; });
          let releaseStaleFetch;
          const releaseStaleP = new Promise(r => { releaseStaleFetch = r; });
          const staleGlob = `**/${staleRel}*`;
          await page.route(staleGlob, async route => {
            fetchArrived();
            await releaseStaleP;
            await route.continue().catch(() => {});
          });
          try {
            const raceDoorP = p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
            const raceTplBandedP = p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.template",
              { op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 4, y: 4, distance: 1.5, surface: "base", color: "#00ff00" } }), offScenes.stale);

            await withTimeout(fetchArrivedP, 8000, `stale-race fetch of ${staleRel}`);
            // Mutate Level background.src while the GM's off-scene --policy fetch is held in flight!
            await page.evaluate(async ({ sid, lid, repl }) => {
              const s = game.scenes.get(sid);
              await s.updateEmbeddedDocuments("Level", [{ _id: lid, "background.src": `#${repl}` }]);
            }, { ...offScenes.stale, repl: staleReplRel });
            await page.waitForTimeout(150);
            releaseStaleFetch();

            const [rDoor, rBanded] = await Promise.all([raceDoorP, raceTplBandedP]);
            assert.equal(rDoor.ok, false, `stale-source door race fails closed (got ${JSON.stringify(rDoor)})`);
            assert.equal(rBanded.ok, false, `stale-source banded template add fails closed (got ${JSON.stringify(rBanded)})`);
            await page.waitForTimeout(200);
            const staleAfter = await sceneFlags(page, offScenes.stale.sid);
            assert.deepEqual(staleAfter.doorStates, {}, "stale-source race left zero late door writes");
            assert.deepEqual(staleAfter.templates, {}, "stale-source race left zero late template writes");
          } finally {
            releaseStaleFetch?.();
            await page.unroute(staleGlob);
          }

          // All 4 template action types (banded add, unbanded add, delete real ID, clear real template) reject stale bundleSrc!
          // Seed and exercise delete + clear with the SAME authorized actor (`p`, Player One) so denial proves
          // stale-source rejection rather than ownership denial (#183 #4).
          const seedTpl = await p.evaluate(({ sid, lid, src }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "add", scene: sid, levelId: lid, bundleSrc: `#${src}`,
              template: { kind: "circle", x: 5, y: 5, distance: 1.5, color: "#00ff00" } }),
            { ...offScenes.stale, src: staleReplRel });
          assert.equal(seedTpl.ok, true, `player current-source template add succeeds (got ${JSON.stringify(seedTpl)})`);
          const staleSrc = `#${staleRel}`;
          const rStaleBanded = await p.evaluate(({ sid, lid, staleSrc }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "add", scene: sid, levelId: lid, bundleSrc: staleSrc,
              template: { kind: "circle", x: 4, y: 4, distance: 1.5, surface: "base", color: "#00ff00" } }),
            { ...offScenes.stale, staleSrc });
          const rStaleUnbanded = await p.evaluate(({ sid, lid, staleSrc }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "add", scene: sid, levelId: lid, bundleSrc: staleSrc,
              template: { kind: "circle", x: 6, y: 6, distance: 1.5, color: "#00ff00" } }),
            { ...offScenes.stale, staleSrc });
          const rStaleDel = await p.evaluate(({ sid, lid, staleSrc, tid }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "delete", scene: sid, levelId: lid, bundleSrc: staleSrc, id: tid }),
            { ...offScenes.stale, staleSrc, tid: seedTpl.id });
          const rStaleClear = await p.evaluate(({ sid, lid, staleSrc }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "clear", scene: sid, levelId: lid, bundleSrc: staleSrc }),
            { ...offScenes.stale, staleSrc });
          assert.equal(rStaleBanded.ok, false, `stale bundleSrc banded template add fails closed (${JSON.stringify(rStaleBanded)})`);
          assert.equal(rStaleUnbanded.ok, false, `stale bundleSrc unbanded template add fails closed (${JSON.stringify(rStaleUnbanded)})`);
          assert.equal(rStaleDel.ok, false, `same-owner stale bundleSrc template delete fails closed (${JSON.stringify(rStaleDel)})`);
          assert.equal(rStaleClear.ok, false, `same-owner stale bundleSrc template clear fails closed (${JSON.stringify(rStaleClear)})`);
          assert.equal(Object.keys((await sceneFlags(page, offScenes.stale.sid)).templates).length, 1,
            "stale template ops left player-owned template untouched with zero extra writes");
          // Same-actor positive controls with current `bundleSrc`: delete succeeds on `seedTpl.id`, then clear succeeds on `seedTpl2.id`!
          const delOk = await p.evaluate(({ sid, lid, src, tid }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "delete", scene: sid, levelId: lid, bundleSrc: `#${src}`, id: tid }),
            { ...offScenes.stale, src: staleReplRel, tid: seedTpl.id });
          assert.equal(delOk.ok, true, `same-owner current-source template delete succeeds (${JSON.stringify(delOk)})`);
          assert.deepEqual((await sceneFlags(page, offScenes.stale.sid)).templates, {}, "same-owner delete emptied templates");
          const seedTpl2 = await p.evaluate(({ sid, lid, src }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "add", scene: sid, levelId: lid, bundleSrc: `#${src}`,
              template: { kind: "circle", x: 5, y: 5, distance: 1.5, color: "#00ff00" } }),
            { ...offScenes.stale, src: staleReplRel });
          assert.equal(seedTpl2.ok, true, `player re-seeds template for clear check (${JSON.stringify(seedTpl2)})`);
          const clearOk = await p.evaluate(({ sid, lid, src }) => game.users.activeGM.query("foundry-isomap.template",
            { op: "clear", scene: sid, levelId: lid, bundleSrc: `#${src}` }),
            { ...offScenes.stale, src: staleReplRel });
          assert.equal(clearOk.ok, true, `same-owner current-source template clear succeeds (${JSON.stringify(clearOk)})`);
          assert.deepEqual((await sceneFlags(page, offScenes.stale.sid)).templates, {}, "same-owner clear emptied templates");

          // 6c. Receipt-deadline expiry (> 6s delayed fetch) fails closed with zero late writes, then fresh lookup works!
          await page.evaluate(async ({ sid, lid, rel }) => {
            await game.scenes.get(sid).updateEmbeddedDocuments("Level", [{ _id: lid, "background.src": `#${rel}` }]);
          }, { ...offScenes.stale, rel: expiryRel });
          let releaseExpiry;
          const releaseExpiryP = new Promise(r => { releaseExpiry = r; });
          const expiryGlob = `**/${expiryRel}*`;
          await page.route(expiryGlob, async route => {
            await releaseExpiryP;
            await route.continue().catch(() => {});
          });
          try {
            const expRes = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
            assert.equal(expRes.ok, false, `expired off-scene lookup fails closed (got ${JSON.stringify(expRes)})`);
            releaseExpiry();
            await page.waitForTimeout(250);
            assert.deepEqual((await sceneFlags(page, offScenes.stale.sid)).doorStates, {},
              "late response after deadline expiry produces zero late writes");
          } finally {
            releaseExpiry?.();
            await page.unroute(expiryGlob);
          }
          const afterExpiryOk = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
            { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
          assert.equal(afterExpiryOk.ok, true, `fresh lookup after expiry succeeds cleanly (got ${JSON.stringify(afterExpiryOk)})`);

          // 6d. Harmless GM `User` edit MUST NOT abort a held read or wipe LRU; REAL `activeGM.id` handover
          //     during a held read MUST abort with zero late flag write, then succeed cleanly after return (#183 #2)!
          // 6d-i. Harmless GM `updateUser` (`color` change) while off-scene fetch is held in flight:
          await page.evaluate(async ({ sid, lid, rel, MODULE_ID }) => {
            const s = game.scenes.get(sid);
            await s.update({ [`flags.${MODULE_ID}.doorStates`]: new foundry.data.operators.ForcedDeletion() });
            await s.updateEmbeddedDocuments("Level", [{ _id: lid, "background.src": `#${rel}` }]);
          }, { ...offScenes.stale, rel: harmlessRel, MODULE_ID });
          let harmlessArrived;
          const harmlessArrivedP = new Promise(r => { harmlessArrived = r; });
          let releaseHarmless;
          const releaseHarmlessP = new Promise(r => { releaseHarmless = r; });
          let harmlessFetchCount = 0;
          const harmlessGlob = `**/${harmlessRel}*`;
          const origGmColor = await page.evaluate(() => game.user.color?.css ?? String(game.user.color ?? "#3a7d44"));
          await page.route(harmlessGlob, async route => {
            harmlessFetchCount += 1;
            if (harmlessFetchCount === 1) {
              harmlessArrived();
              await releaseHarmlessP;
            }
            await route.continue().catch(() => {});
          });
          try {
            const harmlessQ = p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
            await withTimeout(harmlessArrivedP, 8000, `harmless-user-edit fetch of ${harmlessRel}`);
            const nextGmColor = origGmColor.toLowerCase() === "#123456" ? "#654321" : "#123456";
            await page.evaluate(col => game.user.update({ color: col }), nextGmColor);
            await page.waitForTimeout(150);
            releaseHarmless();
            const harmlessRes = await harmlessQ;
            assert.equal(harmlessRes.ok, true,
              `harmless GM User color edit must NOT abort held off-scene read (got ${JSON.stringify(harmlessRes)})`);
            assert.equal((await sceneFlags(page, offScenes.stale.sid)).doorStates?.[offScenes.stale.lid]?.ironDoor, "open",
              "held read after harmless GM User edit writes expected door state");
            // Second query on same bundle must hit LRU (zero extra fetch -> LRU was NOT cleared by harmless edit!).
            const harmlessCached = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "closed", expected: "open" }), offScenes.stale);
            assert.equal(harmlessCached.ok, true, `follow-up cached query succeeds (${JSON.stringify(harmlessCached)})`);
            assert.equal(harmlessFetchCount, 1,
              `harmless GM User edit preserved LRU with zero re-fetch (got ${harmlessFetchCount})`);
          } finally {
            releaseHarmless?.();
            await page.unroute(harmlessGlob);
            await page.evaluate(col => game.user.update({ color: col }), origGmColor);
          }

          // 6d-ii. Real `activeGM.id` transition while a policy fetch is held in flight:
          //        Create `GM Handover` as GAMEMASTER with explicit lowest ID ("0000000000000000") so V14
          //        `Users#activeGM` deterministically hands over authority (`newActiveGmId !== oldActiveGmId`).
          //        Pre-stage `/join` before holding the fetch so clicking Join triggers `userConnected` cleanly
          //        inside the 6s read budget; assert rejection + zero late write, disconnect, and assert return!
          await page.evaluate(async ({ sid, lid, rel, MODULE_ID }) => {
            const s = game.scenes.get(sid);
            await s.update({ [`flags.${MODULE_ID}.doorStates`]: new foundry.data.operators.ForcedDeletion() });
            await s.updateEmbeddedDocuments("Level", [{ _id: lid, "background.src": `#${rel}` }]);
          }, { ...offScenes.stale, rel: handoverRel, MODULE_ID });
          const oldActiveGmId = await page.evaluate(() => game.users.activeGM?.id ?? null);
          assert.ok(oldActiveGmId, "primary GM starts as activeGM");
          const gm2Id = await page.evaluate(async () => {
            const id = game.users.has("0000000000000000") ? "0000000000000001" : "0000000000000000";
            return (await User.create({ _id: id, name: "GM Handover", role: CONST.USER_ROLES.GAMEMASTER }, { keepId: true })).id;
          });
          let gm2Ctx = null;
          let handoverArrived;
          const handoverArrivedP = new Promise(r => { handoverArrived = r; });
          let releaseHandover;
          const releaseHandoverP = new Promise(r => { releaseHandover = r; });
          const handoverGlob = `**/${handoverRel}*`;
          try {
            gm2Ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
            const gm2Page = await gm2Ctx.newPage();
            await gm2Page.goto(`${base}/join`);
            await gm2Page.waitForSelector('select[name="userId"]');
            await gm2Page.waitForFunction(() => [...document.querySelectorAll('select[name="userId"] option')]
              .some(o => o.textContent.trim() === "GM Handover" && !o.disabled), null, { timeout: 10000 });
            await gm2Page.selectOption('select[name="userId"]', { label: "GM Handover" });
            assert.equal(await page.evaluate(() => game.users.activeGM?.id ?? null), oldActiveGmId,
              "disconnected second GM does not take over activeGM before joining");

            await page.route(handoverGlob, async route => {
              handoverArrived();
              await releaseHandoverP;
              await route.continue().catch(() => {});
            });
            const heldHandoverP = p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
            await withTimeout(handoverArrivedP, 8000, `GM handover fetch of ${handoverRel}`);

            // Connect the lower-ID GAMEMASTER mid-read -> fires real `userConnected` & forces `activeGM.id` transition!
            const gm2JoinNav = gm2Page.waitForURL(`${base}/game`, { timeout: 10000 }).catch(() => {});
            await gm2Page.click('button[name="join"]');
            await page.waitForFunction(oldId => game.users.activeGM?.id && game.users.activeGM.id !== oldId,
              oldActiveGmId, { timeout: 6000 });
            const newActiveGmId = await page.evaluate(() => game.users.activeGM?.id ?? null);
            assert.equal(newActiveGmId, gm2Id, `lower-ID GM took over activeGM (got ${newActiveGmId}, expected ${gm2Id})`);
            assert.notEqual(newActiveGmId, oldActiveGmId, "observed real activeGM.id transition mid-read");

            releaseHandover();
            const heldRes = await heldHandoverP;
            assert.equal(heldRes.ok, false, `held read aborted on real activeGM handover (got ${JSON.stringify(heldRes)})`);
            assert.notEqual(heldRes.code, "timeout",
              `handover abort failed due to authority loss, not 6s timeout (got ${JSON.stringify(heldRes)})`);
            await page.waitForTimeout(250);
            assert.deepEqual((await sceneFlags(page, offScenes.stale.sid)).doorStates, {},
              "aborted held read across GM handover produced zero late door writes");

            // Disconnect second GM -> `userConnected` returns activeGM to original GM, fresh query succeeds!
            await gm2JoinNav;
            await page.unroute(handoverGlob);
            await gm2Ctx.close();
            gm2Ctx = null;
            await page.waitForFunction(id => game.users.activeGM?.id === id, oldActiveGmId, { timeout: 8000 });
            await p.waitForFunction(id => game.users.activeGM?.id === id, oldActiveGmId, { timeout: 8000 });
            assert.equal(await page.evaluate(() => game.users.activeGM?.id ?? null), oldActiveGmId,
              "activeGM returned to original GM after second GM disconnected");
            const postHandover = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
              { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open", expected: "closed" }), offScenes.stale);
            assert.equal(postHandover.ok, true, `fresh off-scene query succeeds after activeGM returns (got ${JSON.stringify(postHandover)})`);
            assert.equal((await sceneFlags(page, offScenes.stale.sid)).doorStates?.[offScenes.stale.lid]?.ironDoor, "open",
              "post-handover door write persisted cleanly");
          } finally {
            releaseHandover?.();
            await page.unroute(handoverGlob).catch(() => {});
            if (gm2Ctx) await gm2Ctx.close();
            await page.waitForFunction(id => game.users.activeGM?.id === id, oldActiveGmId, { timeout: 8000 }).catch(() => {});
            await page.evaluate(uid => game.users.get(uid)?.delete(), gm2Id);
          }

          // 6e. Missing 404 bundle still fails closed cleanly.
          const brokenRes = await p.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
            { op: "door", scene: sid, levelId: lid, id: "ironDoor", state: "open" }), offScenes.broken);
          assert.equal(brokenRes.ok, false, "missing/failed off-scene bundle fails closed");
        } finally {
          await page.evaluate(sids => Scene.deleteDocuments(sids.filter(id => game.scenes.has(id))),
            Object.values(offScenes).map(s => s.sid));
        }
      } finally {
        await player.context.close();
      }
    });

    // 7. Code Review R1/R2 (#136 #4, #183 #3) — Legacy v1 bundle with BOTH `"isomap:enc:vault"` and `"vault"`,
    //    a dotted ID (`"a.b"`), a >128-char ID, and `"goodLegacyDoor"`:
    //    raw flat override `{ "isomap:enc:vault": "open" }` in `doors` never collides with `"vault"`, and
    //    toggling dotted `"a.b"` round-trips through sibling `flags.foundry-isomap.doorsEncoded` across reload!
    await withV2Scene({
      name: "Legacy V1 Bad Door IDs",
      bundle: legacyV1BadDoorIdFixture(),
      relPath: "isomap-tests/v1-bad-door-ids.zip",
      cols: 10,
      rows: 10,
      tokens: [{ key: "Hero", actorId: ids.hero, x: 5, y: 5, sheet: "" }],
    }, async ({ sceneId }) => {
      assert.equal((await mapReport(page)).version, 1, "legacy bad-door-id bundle loads as v1");
      // Seed pre-existing raw flat override `{ "isomap:enc:vault": "open" }` directly in `flags.foundry-isomap.doors`!
      await page.evaluate(async ({ sid, MODULE_ID }) => {
        await game.scenes.get(sid).update({ flags: { [MODULE_ID]: { doors: { "isomap:enc:vault": "open" } } } });
      }, { sid: sceneId, MODULE_ID });
      await waitStats(page, 's => s.doors?.["isomap:enc:vault"] === "open"');
      const initDoors = (await stageState(page)).stats.doors;
      assert.equal(initDoors["isomap:enc:vault"], "open", "raw flat key 'isomap:enc:vault' stays verbatim 'open'");
      assert.equal(initDoors.vault, "closed", "raw 'isomap:enc:vault' override NEVER decodes into or opens 'vault'");
      assert.equal(initDoors["a.b"], "closed", "dotted legacy v1 door 'a.b' starts closed");

      // Round-trip toggle dotted ID `"a.b"` at (3, 6): closed -> open -> full scene reload -> closed!
      await altClick(page, await cellPoint(page, 3, 6, 36));
      await waitStats(page, 's => s.doors?.["a.b"] === "open"');
      const flagsOpen = await sceneFlags(page, sceneId);
      assert.equal(flagsOpen.doorsEncoded["k_a%2Eb"], "open",
        `dotted legacy v1 door persists in sibling doorsEncoded flag (got ${JSON.stringify(flagsOpen.doorsEncoded)})`);
      assert.equal(flagsOpen.doors["isomap:enc:vault"], "open", "toggling dotted door leaves doors['isomap:enc:vault'] intact");
      assert.equal(flagsOpen.doors.vault, undefined, "toggling dotted door never touches doors['vault']");
      assert.equal((await stageState(page)).stats.doors.vault, "closed", "'vault' remains closed after dotted toggle");

      // Full scene unmount + reload verifies `doorStates(scene)` + snapshot preserve all three without collision!
      await viewScene(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await settle(page);
      const reloadedDoors = (await stageState(page)).stats.doors;
      assert.equal(reloadedDoors["a.b"], "open", "dotted legacy v1 door 'a.b' survives scene reload");
      assert.equal(reloadedDoors["isomap:enc:vault"], "open", "'isomap:enc:vault' survives scene reload");
      assert.equal(reloadedDoors.vault, "closed", "'vault' remains closed across scene reload");

      // Toggle dotted `"a.b"` back to closed + verify unrelated `"goodLegacyDoor"` works!
      await altClick(page, await cellPoint(page, 3, 6, 36));
      await waitStats(page, 's => s.doors?.["a.b"] === "closed"');
      const flagsClosed = await sceneFlags(page, sceneId);
      assert.equal(flagsClosed.doorsEncoded["k_a%2Eb"], "closed", "dotted legacy v1 door round-trips back to closed in doorsEncoded");
      assert.equal(flagsClosed.doors["isomap:enc:vault"], "open", "round-trip leaves 'isomap:enc:vault' untouched");
      await altClick(page, await cellPoint(page, 7, 5, 36));
      await waitStats(page, "s => s.doors?.goodLegacyDoor === 'open'");
    });
  });

  // ---------------------------------------------------------------------------
  // 41. Item 5 — Shared Tilesheets, Slot Reuse, XOR flipX, Fractional Offsets, Alpha/Tint & Malformed Bundle Errors
  // ---------------------------------------------------------------------------
  await run("41. v2 shared tilesheets, slot reuse, XOR flipX, fractional offsets, alpha/tint & malformed bundle rejections", async () => {
    await reset({ globalLight: true });
    let baseReport = null;
    await withV2Scene({
      name: "Shared Tilesheet V2",
      bundle: sharedTilesheetFixture(),
      relPath: "isomap-tests/v2-tilesheet-base.zip",
      cols: 10,
      rows: 10,
      tokens: [{ key: "Hero", actorId: ids.hero, x: 2, y: 2, sheet: "" }],
    }, async () => {
      baseReport = await mapReport(page);
      assert.equal(baseReport.version, 2);
      assert.equal(baseReport.uniqueImages, 2, `decodes each PNG path once (got ${baseReport.uniqueImages})`);
      assert.equal(baseReport.uniqueRects, 5, `packs each unique normalized rect once (got ${baseReport.uniqueRects})`);

      // Verify door alternate tile swap from shared sheet + clean WebGL2 context restore!
      await zoomPageAt(page, 4.5, 4.5, 4, 24);
      const beforeDoor = await page.screenshot().then(decodeShot);
      await altClick(page, await cellPoint(page, 5, 5, 24));
      await waitStats(page, "s => s.doors?.sheetDoor === 'open'");
      await settle(page);
      const afterDoor = await page.screenshot().then(decodeShot);
      const doorPt = await cellPoint(page, 5, 5, 20);
      assert.ok(difference(beforeDoor, afterDoor, doorPt.x - 45, doorPt.y - 45, doorPt.x + 45, doorPt.y + 45) > 2,
        "door switches to alternate open rect from shared tilesheet");

      // Check adjacent contrasting red vs green tiles AND verify asymmetric XOR `flipX` + fractional `offset` pixels!
      // Sample at fitView (zoom ~1.0 on 10x10) so all five test pillars stay well clear of Foundry's right #sidebar!
      // Rect A is an asymmetric left-heavy red L-pillar (upper half red on left, transparent on right):
      // - (2,3) unflipped & (2,6) double-flipped (def XOR placement) -> upper-left RED, upper-right NOT red!
      // - (4,3) placement-flipped & (6,3) def-flipped -> upper-right RED, upper-left NOT red!
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(120);
      await settle(page);
      const sheetShot = await page.screenshot().then(decodeShot);
      const isRed = c => c[0] > 160 && c[1] < 70 && c[2] < 70;
      const isGreen = c => c[1] > 150 && c[0] < 70 && c[2] < 80;
      const sideCounts = async (cx, cy) => {
        const pt = await cellPoint(page, cx, cy, 42);
        const left = count(sheetShot, pt.x - 24, pt.y - 10, pt.x - 3, pt.y + 10, isRed);
        const right = count(sheetShot, pt.x + 3, pt.y - 10, pt.x + 24, pt.y + 10, isRed);
        return { left, right };
      };
      const sUnflip = await sideCounts(2, 3);
      const sPlaceFlip = await sideCounts(4, 3);
      const sDefFlip = await sideCounts(6, 3);
      const sXorUnflip = await sideCounts(2, 6);
      assert.ok(sUnflip.left > sUnflip.right + 15, `unflipped redBase is left-heavy (${JSON.stringify(sUnflip)})`);
      assert.ok(sPlaceFlip.right > sPlaceFlip.left + 15, `placement flipX mirrors redBase to right-heavy (${JSON.stringify(sPlaceFlip)})`);
      assert.ok(sDefFlip.right > sDefFlip.left + 15, `definition flipX renders right-heavy (${JSON.stringify(sDefFlip)})`);
      assert.ok(sXorUnflip.left > sXorUnflip.right + 15, `def XOR placement flipX cancels back to left-heavy (${JSON.stringify(sXorUnflip)})`);

      // Fractional ground offset [0.25, -0.25] shifts greenTile at (4,6) to (4.25, 5.75), away from opposite (3.75, 6.25)!
      const greenShiftedPt = await cellPoint(page, 4.25, 5.75, 28);
      const greenOppPt = await cellPoint(page, 3.75, 6.25, 28);
      const greenShiftedPx = count(sheetShot, greenShiftedPt.x - 16, greenShiftedPt.y - 16, greenShiftedPt.x + 16, greenShiftedPt.y + 16, isGreen);
      const greenOppPx = count(sheetShot, greenOppPt.x - 16, greenOppPt.y - 16, greenOppPt.x + 16, greenOppPt.y + 16, isGreen);
      assert.ok(greenShiftedPx > 40 && greenShiftedPx > greenOppPx + 30,
        `fractional offset [0.25,-0.25] places green tile at shifted position (shifted=${greenShiftedPx}, opposite=${greenOppPx})`);

      // Context loss preserves shared tilesheet textures cleanly.
      await loseAndRestoreContext(page);
      const postLoss = await page.screenshot().then(decodeShot);
      assert.ok(count(postLoss, greenShiftedPt.x - 24, greenShiftedPt.y - 24, greenShiftedPt.x + 24, greenShiftedPt.y + 24, isGreen) > 40,
        "shared tilesheet survives WebGL2 context loss");
    });

    // Adding 4 more logical aliases to identical rects keeps `uniqueImages` and `uniqueRects` IDENTICAL!
    await withV2Scene({
      name: "Shared Tilesheet V2 Extra Aliases",
      bundle: sharedTilesheetFixture({ extraAliases: true }),
      relPath: "isomap-tests/v2-tilesheet-aliases.zip",
      cols: 10,
      rows: 10,
    }, async () => {
      const aliasReport = await mapReport(page);
      assert.equal(aliasReport.uniqueImages, baseReport.uniqueImages, "extra aliases do not re-decode PNGs");
      assert.equal(aliasReport.uniqueRects, baseReport.uniqueRects, "extra aliases reuse existing physical atlas slots");
    });

    // Malformed v2 fixtures fail cleanly with contextual error messages!
    const malformed = malformedV2Fixtures();
    for (const [key, pattern] of [
      ["badRect", /oobTile|rect|bounds|outside/i],
      ["unknownFeature", /missingFeature|feature/i],
      ["unlitAndEmissive", /unlit|emissive/i],
      ["badVersion", /version|3/i],
      ["conflictingSupportHeights", /badDeck|elevation|height|overlap|surface/i],
      ["sevenFeatureConflict", /badDeck8|elevation|height|overlap|surface|conflict/i],
      ["oversizedTileDims", /tileWidth|tileHeight|dimension|size|large|limit|atlas|exceed/i],
    ]) {
      const rel = `isomap-tests/v2-malformed-${key}.zip`;
      publish(dataPath, rel, malformed[key]);
      const sid = await page.evaluate(async ({ name, rel }) => {
        const s = await Scene.create({
          name, active: false, navigation: true, padding: 0, width: 400, height: 400,
          grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
          levels: [{ name: "Main", background: { src: `#${rel}` } }],
        });
        return s.id;
      }, { name: `Malformed ${key}`, rel });
      try {
        await viewScene(page, sid);
        await page.waitForFunction(() => game.modules.get("foundry-isomap")?.api?.stage?.state?.phase?.state === "failed",
          null, { timeout: 15000 });
        const msg = (await stageState(page)).phase.message ?? "";
        assert.match(msg, pattern, `malformed ${key} fails with contextual message (got: ${msg})`);
      } finally {
        await viewScene(page, ids.iso);
        await waitStage(page, ids.iso);
        await page.evaluate(id => game.scenes.get(id)?.delete(), sid);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // 42. Item 7 — Terrain Costs (~ Water +8 vs Swim), Low Railings (move:"walk"), _ Pit vs . Void, Alternating Rules & Mid-Drag Bridge Toggle
  // ---------------------------------------------------------------------------
  await run("42. v2 terrain costs (~ water +8 vs swim), low railings (move:\"walk\"), _ pit vs . void, alternating rules & mid-drag bridge toggle", async () => {
    await reset({ globalLight: true });
    await withV2Scene({
      name: "Terrain Rules V2",
      bundle: stackedDungeonFixture(),
      relPath: "isomap-tests/v2-terrain-rules.zip",
      cols: 16,
      rows: 14,
      gridDistance: 5,
      gridUnits: "ft",
      tokens: [
        { key: "Hero", actorId: ids.hero, x: 4, y: 3, sheet: "" },
        { key: "Goblin", actorId: ids.goblin, x: 2, y: 7, sheet: "" },
      ],
    }, async ({ sceneId, tokens }) => {
      // 1. Water detour vs swim: work on Base plane so catwalk overhang at (6..8,5) z=+1.5 doesn't intercept (6,3).
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
      await waitStats(page, "s => s.controlled === 1");
      let dryDetour = null;
      await drag(page, await cellPoint(page, 4, 3, 24), await cellPoint(page, 9, 3), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        dryDetour = (await stageState(page)).stats;
      } });
      const dryDist = parseFloat(dryDetour.path);
      assert.ok(dryDist >= 35, `ordinary walk detours north around water canal instead of cutting through ~ (path=${dryDetour.path})`);

      // Explicit target water cell (6, 3) IS allowed and measures real grid distance (10 ft, NOT +80 ft penalty!).
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 300 }, { animate: false }), tokens.Hero);
      await settle(page);
      let explicitWater = null;
      await drag(page, await cellPoint(page, 4, 3, 24), await cellPoint(page, 6, 3), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        explicitWater = (await stageState(page)).stats;
      } });
      assert.equal(explicitWater.path, "10 ft", `explicit water target measures real distance, not penalty (${explicitWater.path})`);

      // `movementAction: "swim"` walks straight across water canal (4,3) -> (9,3) in 25 ft!
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 400, y: 300, movementAction: "swim" }, { animate: false }), tokens.Hero);
      await settle(page);
      let swimRoute = null;
      await drag(page, await cellPoint(page, 4, 3, 24), await cellPoint(page, 9, 3), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        swimRoute = (await stageState(page)).stats;
      } });
      assert.equal(swimRoute.path, "25 ft", `swim cuts straight through water without +8 penalty (${swimRoute.path})`);

      // 2. Low railing `move: "walk", sight: false` at x=3.5, y=6.5..8.5 vs high wall at x=3.5, y=9.5..10.5.
      //    Walk and semi-ghost blocked; fly and jump pass low railing, while high wall still blocks fly & jump!
      await page.evaluate(async ({ id, MODULE_ID }) => {
        await canvas.scene.tokens.get(id).update({ x: 300, y: 700, movementAction: null, [`flags.${MODULE_ID}.semiGhost`]: false }, { animate: false });
        canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
      }, { id: tokens.Goblin, MODULE_ID });
      await settle(page);
      // Walk from (3,7) -> (4,7) across low railing must detour around the railing (distance > 5 ft).
      let walkRail = null;
      await drag(page, await cellPoint(page, 3, 7, 16), await cellPoint(page, 4, 7), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        walkRail = (await stageState(page)).stats;
      } });
      assert.ok(parseFloat(walkRail.path) > 5, `walk cannot cross low railing directly (${walkRail.path})`);

      // Semi-ghost STILL blocked by low railing!
      await page.evaluate(async ({ id, MODULE_ID }) => {
        await canvas.scene.tokens.get(id).update({ x: 300, y: 700, [`flags.${MODULE_ID}.semiGhost`]: true }, { animate: false });
      }, { id: tokens.Goblin, MODULE_ID });
      await settle(page);
      let sgRail = null;
      await drag(page, await cellPoint(page, 3, 7, 16), await cellPoint(page, 4, 7), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        sgRail = (await stageState(page)).stats;
      } });
      assert.ok(parseFloat(sgRail.path) > 5, `semiGhost still blocked by low railing (${sgRail.path})`);

      // Fly crosses low railing directly in 5 ft, but CANNOT cross high wall (3,10) -> (4,10) in 5 ft!
      await page.evaluate(async ({ id, MODULE_ID }) => {
        await canvas.scene.tokens.get(id).update({ x: 300, y: 700, movementAction: "fly", [`flags.${MODULE_ID}.semiGhost`]: false }, { animate: false });
      }, { id: tokens.Goblin, MODULE_ID });
      await settle(page);
      let flyRail = null;
      await drag(page, await cellPoint(page, 3, 7, 16), await cellPoint(page, 4, 7), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        flyRail = (await stageState(page)).stats;
      } });
      assert.equal(flyRail.path, "5 ft", `fly passes directly over low railing (${flyRail.path})`);
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 300, y: 1000 }, { animate: false }), tokens.Goblin);
      await settle(page);
      let flyHigh = null;
      await drag(page, await cellPoint(page, 3, 10, 16), await cellPoint(page, 4, 10), { hold: async () => {
        await waitStats(page, "s => s.pathOk && s.path !== ''");
        flyHigh = (await stageState(page)).stats;
      } });
      assert.ok(parseFloat(flyHigh.path) > 5, `high wall still blocks fly (${flyHigh.path})`);

      // 3. `_` open pit drop (11,7) vs `.` void border (0,7): fly can hover on `_` pit, CANNOT stand on `.` void; jump crosses `_` without landing!
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1200, y: 700, movementAction: "fly" }, { animate: false }), tokens.Goblin);
      await settle(page);
      let flyPit = null;
      await drag(page, await cellPoint(page, 12, 7, 16), await cellPoint(page, 11, 7), { hold: async () => {
        await waitStats(page, "s => s.gesture === 3");
        await page.waitForTimeout(120);
        flyPit = (await stageState(page)).stats;
      } });
      assert.equal(flyPit.pathOk, true, "fly can hover/cross open pit `_`");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 100, y: 700, movementAction: "fly" }, { animate: false }), tokens.Goblin);
      await settle(page);
      let flyVoid = null;
      await drag(page, await cellPoint(page, 1, 7, 16), await cellPoint(page, 0, 7), { hold: async () => {
        await waitStats(page, "s => s.gesture === 3");
        await page.waitForTimeout(120);
        flyVoid = (await stageState(page)).stats;
      } });
      assert.equal(flyVoid.pathOk, false, "fly cannot land on `.` void");

      // Jump cannot land on `_` pit (11, 7), and walk cannot walk onto `_`.
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1200, y: 700, movementAction: "jump" }, { animate: false }), tokens.Goblin);
      await settle(page);
      let jumpOnPit = null;
      await drag(page, await cellPoint(page, 12, 7, 16), await cellPoint(page, 11, 7), { hold: async () => {
        await waitStats(page, "s => s.gesture === 3");
        await page.waitForTimeout(120);
        jumpOnPit = (await stageState(page)).stats;
      } });
      assert.equal(jumpOnPit.pathOk, false, "jump cannot land directly on `_` pit");

      // 4. Mid-drag live revalidation when feature bridge (`bridgeSwitch`) retracts before release!
      await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("bridgeSwitch", true));
      await waitStats(page, "s => s.doors?.featureDoor === 'closed'");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1200, y: 600, movementAction: null }, { animate: false }), tokens.Goblin);
      await settle(page);
      await drag(page, await cellPoint(page, 12, 6, 16), await cellPoint(page, 11, 6), { hold: async () => {
        await waitStats(page, "s => s.pathOk");
        // Retract bridge while player is holding drag preview over (11, 6)!
        await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("bridgeSwitch", false));
        await waitStats(page, "s => !('featureDoor' in s.doors)");
        await page.waitForTimeout(120);
      } });
      await page.waitForTimeout(250);
      await settle(page);
      assert.equal((await tokenData(page, tokens.Goblin)).x, 1200,
        "retracting bridge mid-drag rejects landing on pit at release");

      // 5. Real Foundry `core.gridDiagonals` rules (EQUIDISTANT = 0, ALTERNATING_1 = 4, ILLEGAL = 6) +
      //    negative-cache invalidation on feature toggle & movement-mode change!
      const setV2Diag = async rule => {
        await page.evaluate(async ({ rule, sid }) => {
          await game.settings.set("core", "gridDiagonals", rule);
          const s = game.scenes.get(sid);
          s.reset();
          await canvas.draw();
        }, { rule, sid: sceneId });
        await waitStage(page, sceneId);
        await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
        await page.waitForTimeout(100);
        await settle(page);
      };
      const dragDist = async (x0, y0, x1, y1) => {
        let stats = null;
        await drag(page, await cellPoint(page, x0, y0, 16), await cellPoint(page, x1, y1), { hold: async () => {
          await waitStats(page, "s => s.gesture === 3");
          await page.waitForTimeout(120);
          stats = (await stageState(page)).stats;
          await page.keyboard.press("Escape");
        } });
        await settle(page);
        return stats;
      };
      try {
        await page.evaluate(async id => {
          await canvas.scene.tokens.get(id).update({ x: 100, y: 100, movementAction: null }, { animate: false });
          canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
        }, tokens.Goblin);
        await settle(page);
        const dEqui = await dragDist(1, 1, 3, 3);
        assert.equal(dEqui.path, "10 ft", `EQUIDISTANT 2 diagonals = 10 ft (got ${dEqui.path})`);

        await setV2Diag(4); // CONST.GRID_DIAGONALS.ALTERNATING_1
        await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Goblin);
        await settle(page);
        const dAlt1 = await dragDist(1, 1, 3, 3);
        assert.equal(dAlt1.path, "15 ft", `ALTERNATING_1 (4) 2 diagonals = 15 ft (got ${dAlt1.path})`);

        await setV2Diag(6); // CONST.GRID_DIAGONALS.ILLEGAL
        await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Goblin);
        await settle(page);
        const dIll = await dragDist(1, 1, 3, 3);
        assert.equal(dIll.path, "20 ft", `ILLEGAL (6) 2 diagonals = 20 ft orthogonal (got ${dIll.path})`);
      } finally {
        await setV2Diag(0); // Restore CONST.GRID_DIAGONALS.EQUIDISTANT
      }
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Goblin);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");

      // Negative-cache invalidation on feature toggle & movement-mode change (same endpoints!):
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1200, y: 600, movementAction: null }, { animate: false }), tokens.Goblin);
      await settle(page);
      assert.equal((await dragDist(12, 6, 11, 6)).pathOk, false, "populates negative cache when bridgeSwitch=false");
      await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("bridgeSwitch", true));
      await waitStats(page, "s => s.doors?.featureDoor === 'closed'");
      await settle(page);
      assert.equal((await dragDist(12, 6, 11, 6)).pathOk, true, "feature toggle invalidates negative cache for (12,6)->(11,6)");
      await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("bridgeSwitch", false));
      await waitStats(page, "s => !('featureDoor' in s.doors)");

      await page.evaluate(id => canvas.scene.tokens.get(id).update({ x: 1200, y: 700, movementAction: null }, { animate: false }), tokens.Goblin);
      await settle(page);
      assert.equal((await dragDist(12, 7, 11, 7)).pathOk, false, "populates negative cache walking onto _ pit");
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ movementAction: "fly" }), tokens.Goblin);
      await settle(page);
      assert.equal((await dragDist(12, 7, 11, 7)).pathOk, true, "mode switch walk->fly invalidates negative cache for _ pit");
    });

    // 6. Code Review R1 (#136 #5 & #6 + #137) — Pick-miss never fabricates raised support,
    //    `# -> .` first-step escape vs void-to-void block vs link-from-void rejection, initial unsupported warning,
    //    and diagonal-rule negative-cache invalidation (`ILLEGAL` -> `ALTERNATING_1`)!
    await withV2Scene({
      name: "Routing Edge Cases V2",
      bundle: routingEdgeCasesFixture(),
      relPath: "isomap-tests/v2-routing-edges.zip",
      cols: 10,
      rows: 8,
      tokens: [
        { key: "Hero", actorId: ids.hero, x: 5, y: 2, sheet: "" },
        { key: "Stranded", actorId: ids.goblin, x: 3, y: 3, sheet: "", surface: "base" },
        // Placed at (4,1) on the x=4 void chasm so its pawn head does not overlap base cell (3,2) in iso space!
        { key: "InitBad", actorId: ids.scout, x: 4, y: 1, sheet: "", surface: "base" },
      ],
    }, async ({ tokens }) => {
      // 6a. Initial `Surface.Unsupported` warning fires on first load for InitBad starting on `.` void (#136 #6)!
      const initNotes = await notifications(page);
      assert.ok(initNotes.some(n => /support|surface|unsupported|standing/i.test(typeof n === "string" ? n : (n?.text ?? ""))),
        `initial unsupported token emits warning on first load (got: ${JSON.stringify(initNotes)})`);

      // 6b. Dragging to empty space below isolated raised loft tile (7,2) MUST NOT fabricate support (#136 #5)!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
      await settle(page);
      await drag(page, await cellPoint(page, 5, 2, 16), await cellPoint(page, 7, 2), {
        hold: () => waitStats(page, "s => s.gesture === 3 && !s.pathOk"),
      });
      await page.waitForTimeout(250);
      await settle(page);
      assert.deepEqual([(await tokenData(page, tokens.Hero)).x, (await tokenData(page, tokens.Hero)).y], [500, 200],
        "dragging to empty void below isolated raised tile must NOT fabricate support or move token");

      // 6c. Feature switches (3,3) from `#` -> `.` void: Stranded CAN take 1st-step escape to (3,2),
      //     CANNOT transit void-to-void (3,3)->(4,3)->(5,3), and CANNOT traverse vertical link from missing surface (#136 #6)!
      await page.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Stranded);
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("vanishFloor", false));
      await page.waitForTimeout(150);
      await settle(page);

      const probeDrag = async (fx, fy, fl, tx, ty, tl) => {
        let st = null;
        await drag(page, await cellPoint(page, fx, fy, fl), await cellPoint(page, tx, ty, tl), { hold: async () => {
          await waitStats(page, "s => s.gesture === 3");
          await page.waitForTimeout(120);
          st = (await stageState(page)).stats;
          await page.keyboard.press("Escape");
        } });
        await settle(page);
        return st;
      };
      // Void-to-void blocked:
      assert.equal((await probeDrag(3, 3, 16, 4, 3, 0)).pathOk, false, "token on `#->.` void cannot step onto adjacent `.` void");
      assert.equal((await probeDrag(3, 3, 16, 5, 3, 0)).pathOk, false, "token on `#->.` void cannot transit across `.` void to (5,3)");
      // Link-from-void blocked (switch plane to loft and try dragging/traversing onto loft at (3,3)):
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
      await waitStats(page, "s => s.plane === ''");
      const linkFromVoid = await probeDrag(3, 3, 16, 3, 3, 96);
      assert.equal(linkFromVoid.pathOk, false, "token on missing `#->.` support cannot traverse vertical link to loft");
      // First-step escape to adjacent supported `#` cell (3,2) SUCCEEDS!
      await page.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
      await waitStats(page, "s => s.plane === 'base'");
      await drag(page, await cellPoint(page, 3, 3, 16), await cellPoint(page, 3, 2));
      await waitTokenCell(page, tokens.Stranded, 3, 2);

      // 6d. In-process diagonal-rule negative-cache invalidation in `astar_surface` (without stage remount!):
      //     2x2 token at (1,5) -> (2,4): all 4 orthogonal steps blocked by border `.` or `'x'` at (1,4)/(3,6),
      //     so DIAG_ILLEGAL (6) exhausts `astar_surface` and populates the negative cache; live switch to
      //     DIAG_ALTERNATING_1 (4) on the SAME Map invalidates the negative cache and succeeds diagonally!
      await page.evaluate(async id => {
        await canvas.scene.tokens.get(id).update({ x: 100, y: 500, width: 2, height: 2, movementAction: null }, { animate: false });
        canvas.scene.tokens.get(id).object.control({ releaseOthers: true });
      }, tokens.Hero);
      await settle(page);
      try {
        await page.evaluate(async () => {
          await game.settings.set("core", "gridDiagonals", CONST.GRID_DIAGONALS.ILLEGAL);
          canvas.grid.diagonals = CONST.GRID_DIAGONALS.ILLEGAL;
          Hooks.callAll("updateScene", canvas.scene, {}, {}, game.user.id);
        });
        await settle(page);
        assert.equal((await probeDrag(1.5, 5.5, 16, 2.5, 4.5, 0)).pathOk, false,
          "2x2 diagonal-only pinch (1,5)->(2,4) exhausts astar_surface under DIAG_ILLEGAL (populates negative cache)");
        await page.evaluate(async () => {
          await game.settings.set("core", "gridDiagonals", CONST.GRID_DIAGONALS.ALTERNATING_1);
          canvas.grid.diagonals = CONST.GRID_DIAGONALS.ALTERNATING_1;
          Hooks.callAll("updateScene", canvas.scene, {}, {}, game.user.id);
        });
        await settle(page);
        assert.equal((await probeDrag(1.5, 5.5, 16, 2.5, 4.5, 0)).pathOk, true,
          "live switch DIAG_ILLEGAL -> DIAG_ALTERNATING_1 invalidates astar_surface negative cache on same Map");
      } finally {
        await page.evaluate(async () => {
          await game.settings.set("core", "gridDiagonals", CONST.GRID_DIAGONALS.EQUIDISTANT);
          canvas.grid.diagonals = CONST.GRID_DIAGONALS.EQUIDISTANT;
          Hooks.callAll("updateScene", canvas.scene, {}, {}, game.user.id);
        });
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 43. Item 8 — Large-Map Stress (76x54, 448 walls, 12 doors, 22/40/53 lights), Incremental Fans, Tall Doors & 5-Level Deep Mips
  // ---------------------------------------------------------------------------
  await run("43. v2 large-map stress (76x54, 448 walls, 12 doors, 22/40/53 lights), incremental fan invalidation, tall doors & 5-level deep mips", async () => {
    await reset({ globalLight: false, darkness: 0.95 });
    // 1. 76x54 stress map with 40 lights (Medium 12 samples / High 16 samples) + incremental fan invalidation + byte-stable far room!
    await withV2Scene({
      name: "Large Stress 40L",
      bundle: largeMapStressFixture({ lightCount: 40 }),
      relPath: "isomap-tests/v2-stress-40.zip",
      cols: 76,
      rows: 54,
      globalLight: false,
      darkness: 0.95,
      tokens: [{ key: "Hero", actorId: ids.hero, x: 8, y: 6, sheet: "", sightRange: 40 }],
    }, async ({ sceneId }) => {
      const cMed = await gmCounters(page);
      assert.equal(cMed.activeLights, 40, `40 active lights (got ${cMed.activeLights})`);
      assert.equal(cMed.lightSamples, 12, `Medium preset 40 lights -> 12 samples (got ${cMed.lightSamples})`);
      assert.equal(cMed.mapTexels, 16, `Medium 76x54 -> 16 tpc (1216x864, got ${cMed.mapTexels})`);

      // Capture steady far-east room pixels BEFORE toggling localized west door!
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "flicker", false), MODULE_ID);
      await page.waitForTimeout(150);
      await settle(page);
      const farPt = await cellPoint(page, 65, 6);
      const farBox = [farPt.x - 40, farPt.y - 25, farPt.x + 40, farPt.y + 25];
      const farBefore = await page.screenshot().then(decodeShot);

      // Toggle localized west door `door_west_0` -> rebuilds ONLY intersecting west lights (< 10 of 40) & far room byte-stable!
      const beforeRebuilds = (await gmCounters(page)).lightFanRebuilds;
      const openWest = await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
        { op: "door", scene: sid, levelId: lid, id: "door_west_0", state: "open", expected: "closed" }),
      { sid: sceneId, lid: await page.evaluate(() => canvas.level.id) });
      assert.equal(openWest.ok, true);
      await waitStats(page, "s => s.doors?.door_west_0 === 'open'");
      await settle(page);
      const afterWestRebuilds = (await gmCounters(page)).lightFanRebuilds;
      const westDelta = afterWestRebuilds - beforeRebuilds;
      assert.ok(westDelta > 0 && westDelta <= 10,
        `localized door_west_0 rebuilds only intersecting lights (delta=${westDelta} of 40)`);
      const farAfter = await page.screenshot().then(decodeShot);
      assert.equal(difference(farBefore, farAfter, ...farBox), 0, "far-east steady room stays byte-identical on west door toggle");

      // Toggle move-only door `door_move_only` (`blockSight: false`) -> ZERO sight fan rebuilds!
      const beforeMoveOnly = (await gmCounters(page)).lightFanRebuilds;
      const openMoveOnly = await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
        { op: "door", scene: sid, levelId: lid, id: "door_move_only", state: "open", expected: "closed" }),
      { sid: sceneId, lid: await page.evaluate(() => canvas.level.id) });
      assert.equal(openMoveOnly.ok, true);
      await waitStats(page, "s => s.doors?.door_move_only === 'open'");
      await settle(page);
      assert.equal((await gmCounters(page)).lightFanRebuilds, beforeMoveOnly, "move-only door rebuilds 0 sight fans");

      // Rapid multi-door toggle matches a clean reload with the same persisted door flags!
      await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
        { op: "door", scene: sid, levelId: lid, id: "door_west_1", state: "open", expected: "closed" }),
      { sid: sceneId, lid: await page.evaluate(() => canvas.level.id) });
      await waitStats(page, "s => s.doors?.door_west_1 === 'open'");
      await settle(page);
      const incrementalShot = await page.screenshot().then(decodeShot);
      await viewScene(page, ids.plain);
      await viewScene(page, sceneId);
      await waitStage(page, sceneId);
      await page.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await page.waitForTimeout(150);
      await settle(page);
      const cleanReloadShot = await page.screenshot().then(decodeShot);
      const westPt = await cellPoint(page, 10, 6);
      assert.ok(difference(incrementalShot, cleanReloadShot, westPt.x - 60, westPt.y - 40, westPt.x + 60, westPt.y + 40) < 1.5,
        "incremental multi-door lighting matches clean reload");

      // High preset on 40 lights -> 16 samples and 26 tpc!
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "high"), MODULE_ID);
      await waitStats(page, "s => s.quality === 'high'");
      const cHigh = await gmCounters(page);
      assert.equal(cHigh.lightSamples, 16, `High preset 40 lights -> 16 samples (got ${cHigh.lightSamples})`);
      assert.equal(cHigh.mapTexels, 26, `High 76x54 -> 26 tpc (1976x1404, got ${cHigh.mapTexels})`);
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "medium"), MODULE_ID);
    });

    // 2. 53-light budget check (Medium 9 samples vs High 12 samples).
    await withV2Scene({
      name: "Large Stress 53L",
      bundle: largeMapStressFixture({ lightCount: 53 }),
      relPath: "isomap-tests/v2-stress-53.zip",
      cols: 76,
      rows: 54,
      globalLight: false,
      darkness: 0.95,
    }, async () => {
      assert.equal((await gmCounters(page)).activeLights, 53);
      assert.equal((await gmCounters(page)).lightSamples, 9, "Medium 53 lights -> 9 samples");
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "high"), MODULE_ID);
      await waitStats(page, "s => s.quality === 'high'");
      assert.equal((await gmCounters(page)).lightSamples, 12, "High 53 lights -> 12 samples");
      await page.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "medium"), MODULE_ID);
    });

    // 3. Tall door upper-panel click calibration on both 256x128 AND 128x64!
    for (const [tw, th, upperLift] of [[256, 128, 200], [128, 64, 100]]) {
      await withV2Scene({
        name: `Tall Door ${tw}x${th}`,
        bundle: tallDoorFixture({ tileWidth: tw, tileHeight: th }),
        relPath: `isomap-tests/v2-tall-door-${tw}x${th}.zip`,
        cols: 8,
        rows: 8,
      }, async () => {
        const upperPt = await cellPoint(page, 4, 4, upperLift);
        await withAlt(page, async () => {
          await moveTo(page, upperPt, 4);
          await waitStats(page, "s => s.hoverDoor === 'tallDoor'");
          await click(page, upperPt);
        });
        await waitStats(page, "s => s.doors?.tallDoor === 'open'");
      });
    }

    // 4. Five-level deep mips sampling BOTH level 5 (1/16, scale < 0.09375) AND level 4 (1/8, scale < 0.1875)
    //    on adjacent LAST-SHELF contrasting red/green blocks + context recovery + compact fallback (`16 -> 8`)!
    await withV2Scene({
      name: "Deep Mip Contrast",
      bundle: deepMipContrastFixture(),
      relPath: "isomap-tests/v2-deep-mip.zip",
      cols: 64,
      rows: 64,
    }, async () => {
      const deepRep = await mapReport(page);
      assert.equal(deepRep.mipLevels, 5, "v2 contrasting map packs 5 mip levels");
      assert.equal(deepRep.uniqueRects, 36, "36 padded swatches packed into distinct atlas slots");
      assert.equal(deepRep.atlasWidth, 2048, "deterministic shelf packer picks 2048px atlas width");
      assert.equal(deepRep.atlasHeight, 1088,
        "swatch_34/swatch_35 (height 96 < pawn 108) land on final non-PoT shelf row (y=976, height=1088)");
      // At fit zoom on 64x64 256x128 tiles, scale = zoom * dpr (~0.0865) < 0.09375 -> genuinely samples mip level 5 (1/16)!
      const z5 = (await stageState(page)).view.zoom;
      assert.ok(z5 < 0.09375, `fit zoom genuinely exercises level 5 (1/16) threshold < 0.09375 (zoom=${z5.toFixed(4)})`);
      const redPt5 = await cellPoint(page, 15, 15);
      const greenPt5 = await cellPoint(page, 31, 15);
      const shotMip5 = await page.screenshot().then(decodeShot);
      const redC5 = mean(shotMip5, redPt5.x, redPt5.y, 8);
      const greenC5 = mean(shotMip5, greenPt5.x, greenPt5.y, 8);
      assert.ok(redC5[0] > 180 && redC5[1] < 35, `mip level 5 (1/16) last-shelf red swatch has zero green bleed (rgb=${redC5.map(Math.round)})`);
      assert.ok(greenC5[1] > 180 && greenC5[0] < 35, `mip level 5 (1/16) last-shelf green swatch has zero red bleed (rgb=${greenC5.map(Math.round)})`);

      // Zoom in 3 notches (~0.15) into [0.09375, 0.1875) -> genuinely samples mip level 4 (1/8)!
      await zoomPageAt(page, 23, 15, 3);
      const z4 = (await stageState(page)).view.zoom;
      assert.ok(z4 >= 0.09375 && z4 < 0.1875, `zoomed view genuinely exercises level 4 (1/8) threshold (zoom=${z4.toFixed(4)})`);
      const redPt4 = await cellPoint(page, 15, 15);
      const greenPt4 = await cellPoint(page, 31, 15);
      const shotMip4 = await page.screenshot().then(decodeShot);
      const redC4 = mean(shotMip4, redPt4.x, redPt4.y, 10);
      const greenC4 = mean(shotMip4, greenPt4.x, greenPt4.y, 10);
      assert.ok(redC4[0] > 180 && redC4[1] < 35, `mip level 4 (1/8) last-shelf red swatch has zero green bleed (rgb=${redC4.map(Math.round)})`);
      assert.ok(greenC4[1] > 180 && greenC4[0] < 35, `mip level 4 (1/8) last-shelf green swatch has zero red bleed (rgb=${greenC4.map(Math.round)})`);

      await loseAndRestoreContext(page);
      assert.equal((await stageState(page)).phase.state, "ready", "5-level mip atlas survives WebGL2 context loss");
    });

    await withV2Scene({
      name: "Deep Mip Compact Fallback",
      bundle: deepMipContrastFixture({ compactFallback: true }),
      relPath: "isomap-tests/v2-deep-mip-fallback.zip",
      cols: 10,
      rows: 10,
    }, async () => {
      const rep = await mapReport(page);
      assert.equal((await stageState(page)).phase.state, "ready", "compact fallback loads without OOM/error");
      assert.ok(rep.mipLevels >= 3 && rep.mipLevels <= 4,
        `compact fallback steps down from 5 to 4/3 mip levels safely (got ${rep.mipLevels})`);
    });
  });

  // ---------------------------------------------------------------------------
  // 44. Perf & Graphics Quality Addendum — DPR=2, Client Isolation, Low/Medium/High Live Switches, Zero WebGL Leaks & Multi-Preset Fog Seam
  // ---------------------------------------------------------------------------
  await run("44. client graphicsQuality presets (Low/Medium/High), DPR=2 isolation, live switches, zero WebGL leaks & multi-preset fog-seam clipping", async () => {
    await reset({ globalLight: false, darkness: 0.9 });
    // Create a second GM user for an isolated DPR=2 context instrumented with a stage WebGL2 resource leak spy!
    const gm2Id = await page.evaluate(async () => {
      const u = await User.create({ name: "GM Quality", role: CONST.USER_ROLES.GAMEMASTER });
      return u.id;
    });

    const webglLeakInit = () => {
      const live = { fb: new Set(), tex: new Set(), rb: new Set() };
      const created = { fb: 0, tex: 0, rb: 0 };
      const isStageGl = gl => gl?.canvas?.parentElement?.id === "isomap-stage";
      const wrap = (createName, delName, bucket) => {
        const origCreate = WebGL2RenderingContext.prototype[createName];
        const origDelete = WebGL2RenderingContext.prototype[delName];
        WebGL2RenderingContext.prototype[createName] = function (...args) {
          const obj = origCreate.apply(this, args);
          if (obj && isStageGl(this)) {
            live[bucket].add(obj);
            created[bucket]++;
          }
          return obj;
        };
        WebGL2RenderingContext.prototype[delName] = function (obj, ...args) {
          if (obj && isStageGl(this)) live[bucket].delete(obj);
          return origDelete.call(this, obj, ...args);
        };
      };
      wrap("createFramebuffer", "deleteFramebuffer", "fb");
      wrap("createTexture", "deleteTexture", "tex");
      wrap("createRenderbuffer", "deleteRenderbuffer", "rb");
      globalThis.__isomapLiveGl = () => ({
        fb: live.fb.size, tex: live.tex.size, rb: live.rb.size,
        createdFb: created.fb, createdTex: created.tex, createdRb: created.rb,
      });
    };

    let gm2 = null;
    let p1 = null;
    try {
      await withV2Scene({
        name: "Quality & DPR2 Stress",
        bundle: largeMapStressFixture({ lightCount: 40 }),
        relPath: "isomap-tests/v2-quality-stress.zip",
        cols: 76,
        rows: 54,
        globalLight: false,
        darkness: 0.9,
        fog: true,
        tokens: [{ key: "Hero", actorId: ids.hero, x: 8, y: 6, sheet: "", sightRange: 40 }],
      }, async ({ sceneId, tokens }) => {
        gm2 = await join(browser, "GM Quality", { deviceScaleFactor: 2, init: webglLeakInit });
        p1 = await join(browser, "Player One", { deviceScaleFactor: 1 });
        const qPage = gm2.page;
        const pPage = p1.page;

        await viewScene(qPage, sceneId);
        await waitStage(qPage, sceneId);
        await viewScene(pPage, sceneId);
        await waitStage(pPage, sceneId);
        assert.equal(await qPage.evaluate(() => window.devicePixelRatio), 2, "GM Quality runs at DPR=2");

        // 1. Verify exact Medium defaults on DPR=2 (1440x900 target, 16 tpc, 8 viewer, 12 lamp).
        let c = await gmCounters(qPage);
        assert.deepEqual(
          [c.quality, c.targetWidth, c.targetHeight, c.mapTexels, c.viewerSamples, c.lightSamples],
          ["medium", 1440, 900, 16, 8, 12],
          `DPR=2 Medium counters mismatch: ${JSON.stringify(c)}`,
        );

        // 2. Live Low -> High -> Medium switches on DPR=2; client isolation leaves `page` (GM1) & `pPage` untouched!
        await qPage.evaluate(async MODULE_ID => {
          await game.settings.set(MODULE_ID, "flicker", false);
          await game.settings.set(MODULE_ID, "graphicsQuality", "low");
        }, MODULE_ID);
        await waitStats(qPage, "s => s.quality === 'low'");
        await settle(qPage);
        c = await gmCounters(qPage);
        assert.deepEqual(
          [c.quality, c.targetWidth, c.targetHeight, c.mapTexels, c.viewerSamples, c.lightSamples],
          ["low", 1224, 765, 13, 6, 6],
          `DPR=2 Low counters mismatch: ${JSON.stringify(c)}`,
        );
        assert.equal((await gmCounters(page)).quality, "medium", "client graphicsQuality setting is strictly isolated per client");

        // Switch to High during stopped flicker -> redraws immediately at full DPR=2 (2880x1800, 26 tpc, 12 viewer, 16 lamp)!
        await qPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "high"), MODULE_ID);
        await waitStats(qPage, "s => s.quality === 'high'");
        await settle(qPage);
        c = await gmCounters(qPage);
        assert.deepEqual(
          [c.quality, c.targetWidth, c.targetHeight, c.mapTexels, c.viewerSamples, c.lightSamples],
          ["high", 2880, 1800, 26, 12, 16],
          `DPR=2 High counters mismatch: ${JSON.stringify(c)}`,
        );

        // Compare visible lit floor brightness & explored fog count across High -> Medium (stable color, zero fog change!).
        await qPage.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.Hero);
        await waitStats(qPage, "s => s.mode === 'sight' && s.explored > 0");
        await settle(qPage);
        const exploredBefore = (await stageState(qPage)).stats.explored;
        const litPt = await cellPoint(qPage, 8, 6);
        const highShot = await qPage.screenshot().then(decodeShot);
        const scaleX = highShot.width / 1440;
        const scaleY = highShot.height / 900;
        const highLum = luma(mean(highShot, litPt.x * scaleX, litPt.y * scaleY, 16));

        await qPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "medium"), MODULE_ID);
        await waitStats(qPage, "s => s.quality === 'medium'");
        await settle(qPage);
        const medShot = await qPage.screenshot().then(decodeShot);
        const medLum = luma(mean(medShot, litPt.x * scaleX, litPt.y * scaleY, 16));
        assert.equal((await stageState(qPage)).stats.explored, exploredBefore, "quality switch does not alter explored fog");
        assert.ok(Math.abs(highLum - medLum) < 20,
          `visible lit brightness stays stable across presets (high=${highLum.toFixed(1)}, med=${medLum.toFixed(1)})`);

        // 3. Repeated Low <-> High <-> Medium switches -> tracker observes NONZERO stage FBO/tex allocations AND ZERO net leaks!
        await qPage.waitForTimeout(200);
        const glBefore = await qPage.evaluate(() => globalThis.__isomapLiveGl());
        assert.ok(glBefore.fb > 0 && glBefore.tex > 0,
          `WebGL tracker observes live stage FBOs & textures before switching (${JSON.stringify(glBefore)})`);
        for (const q of ["low", "high", "medium", "low", "high", "medium"]) {
          await qPage.evaluate(({ MODULE_ID, q }) => game.settings.set(MODULE_ID, "graphicsQuality", q), { MODULE_ID, q });
          await waitStats(qPage, `s => s.quality === '${q}'`);
          await settle(qPage);
          await qPage.waitForTimeout(120);
        }
        const glAfter = await qPage.evaluate(() => globalThis.__isomapLiveGl());
        assert.ok(glAfter.createdFb > glBefore.createdFb && glAfter.createdTex > glBefore.createdTex,
          `quality switches genuinely reallocated stage FBOs & textures (before=${JSON.stringify(glBefore)}, after=${JSON.stringify(glAfter)})`);
        assert.ok(glAfter.fb <= glBefore.fb && glAfter.tex <= glBefore.tex && glAfter.rb <= glBefore.rb,
          `zero WebGL resource leaks across 6 quality switches (before=${JSON.stringify(glBefore)}, after=${JSON.stringify(glAfter)})`);

        // 4. Real PLAYER quality switch while genuinely in `MODE_BLANK`, then restore sight & verify pixels!
        await pPage.evaluate(id => canvas.scene.tokens.get(id).object?.control({ releaseOthers: true }), tokens.Hero);
        await waitStats(pPage, "s => s.mode === 'sight' && s.viewers === 1");
        await settle(pPage);
        const pLitPt = await cellPoint(pPage, 8, 6);
        const pBeforeBlank = luma(mean(await pPage.screenshot().then(decodeShot), pLitPt.x, pLitPt.y, 12));
        assert.ok(pBeforeBlank > 35, `player sees lit floor before BLANK (luma=${pBeforeBlank.toFixed(1)})`);

        await page.evaluate(aid => game.actors.get(aid).createEmbeddedDocuments("ActiveEffect",
          [{ name: "Burrowed", img: "icons/svg/mole.svg", statuses: [CONFIG.specialStatusEffects.BURROW] }]), ids.hero);
        await waitStats(pPage, "s => s.mode === 'blank'");
        assert.equal((await stageState(pPage)).stats.mode, "blank", "player genuinely entered MODE_BLANK before quality switch");
        await pPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "low"), MODULE_ID);
        await pPage.waitForTimeout(200);
        assert.equal((await stageState(pPage)).stats.mode, "blank", "player remains in MODE_BLANK after quality switch");

        await page.evaluate(async aid => {
          const a = game.actors.get(aid);
          const effs = a?.effects.map(e => e.id) ?? [];
          if (effs.length) await a.deleteEmbeddedDocuments("ActiveEffect", effs);
        }, ids.hero);
        await waitStats(pPage, "s => s.mode === 'sight' && s.viewers === 1");
        await settle(pPage);
        const pAfterRestore = luma(mean(await pPage.screenshot().then(decodeShot), pLitPt.x, pLitPt.y, 12));
        assert.ok(pAfterRestore > 35 && Math.abs(pAfterRestore - pBeforeBlank) < 25,
          `player restores SIGHT with expected lit pixels after BLANK quality switch (before=${pBeforeBlank.toFixed(1)}, after=${pAfterRestore.toFixed(1)})`);
        assert.equal(await pPage.evaluate(MODULE_ID => game.settings.get(MODULE_ID, "graphicsQuality"), MODULE_ID), "low",
          "player graphicsQuality remains Low after BLANK -> SIGHT");
        await pPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "medium"), MODULE_ID);

        // GM DPR=2 WebGL2 context loss preserves selected Low preset dimensions!
        await qPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "low"), MODULE_ID);
        await waitStats(qPage, "s => s.quality === 'low'");
        await settle(qPage);
        await loseAndRestoreContext(qPage);
        c = await gmCounters(qPage);
        assert.deepEqual([c.quality, c.targetWidth, c.mapTexels], ["low", 1224, 13],
          "Low preset dimensions survive WebGL2 context loss");
        await qPage.evaluate(async MODULE_ID => {
          await game.settings.set(MODULE_ID, "graphicsQuality", "medium");
          await game.settings.set(MODULE_ID, "flicker", true);
        }, MODULE_ID);
      });

      // 5. Test 35 class fog-clipping seam across ALL 3 presets (Low/Medium/High) at fit & zoom on Arcane Library!
      await reset({ darkness: 0.85, globalLight: false, fog: false });
      await page.evaluate(h => canvas.scene.tokens.get(h).update({ x: 900, y: 1000, rotation: 270, "sight.range": 30, "sight.angle": 360 },
        { animate: false }), ids.tokens.Hero);
      const pPage = p1.page;
      await viewScene(pPage, ids.iso);
      await waitStage(pPage, ids.iso);
      await pPage.evaluate(id => canvas.scene.tokens.get(id).object?.control({ releaseOthers: true }), ids.tokens.Hero);
      await waitStats(pPage, "s => s.mode === 'sight' && s.viewers === 1");
      const isoLevelId = await page.evaluate(() => canvas.level.id);

      for (const preset of ["low", "medium", "high"]) {
        await pPage.evaluate(({ MODULE_ID, preset }) => game.settings.set(MODULE_ID, "graphicsQuality", preset), { MODULE_ID, preset });
        await pPage.waitForTimeout(150);
        await pPage.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
        await pPage.waitForTimeout(150);
        await settle(pPage);
        const beforeFit = await pPage.screenshot().then(decodeShot);
        await page.evaluate(async ({ sid, lid }) => {
          await game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 10, y: 10, distance: 2.5, color: "#00ff00" },
          });
        }, { sid: ids.iso, lid: isoLevelId });
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const afterFit = await pPage.screenshot().then(decodeShot);
        const knownFit = await cellPoint(pPage, 10, 10);
        const unseenFit = await cellPoint(pPage, 11.4, 10);
        assert.ok(count(afterFit, knownFit.x - 20, knownFit.y - 12, knownFit.x + 20, knownFit.y + 12,
          c => c[1] > c[0] + 20 && c[1] > c[2] + 20) > 10, `${preset} fit positive control shows green on known (10,10)`);
        assert.equal(difference(beforeFit, afterFit, unseenFit.x - 14, unseenFit.y - 10, unseenFit.x + 14, unseenFit.y + 10), 0,
          `${preset} fit fog seam leaks 0 RGB delta into unseen Library`);

        // Zoomed-in seam check on the same preset!
        await zoomPageAt(pPage, 10.5, 10, 5);
        const afterZoom = await pPage.screenshot().then(decodeShot);
        await page.click('#scene-controls button.tool[data-tool="clearTemplates"]');
        await waitStats(pPage, "s => s.templates === 0");
        await settle(pPage);
        const beforeZoom = await pPage.screenshot().then(decodeShot);
        const unseenZoom = await cellPoint(pPage, 11.2, 10);
        assert.equal(difference(beforeZoom, afterZoom, unseenZoom.x - 24, unseenZoom.y - 16, unseenZoom.x + 24, unseenZoom.y + 16), 0,
          `${preset} zoomed fog seam leaks 0 RGB delta into unseen Library`);
      }
      await pPage.evaluate(MODULE_ID => game.settings.set(MODULE_ID, "graphicsQuality", "medium"), MODULE_ID);

      // 6. Code Review R1 (#136 #1 & #137) — Real mid-preview deck toggle, Top-vs-Base visibility + pill/delete-hitbox
      //    suppression (never falling through to v1!), 2-px thin-beam `deck_overlaps` vs open hole control,
      //    partial-overhang template occlusion, and fog off/on + sight coverage changes on the SAME XY!
      await withV2Scene({
        name: "Stacked Template Occlusion V2",
        bundle: stackedSightSecurityFixture(),
        relPath: "isomap-tests/v2-stacked-occlusion.zip",
        cols: 15,
        rows: 10,
        globalLight: false,
        darkness: 0.9,
        fog: true,
        tokens: [
          { key: "BaseHero", name: "BaseHero", actorId: ids.hero, x: 4, y: 2, sheet: "", sightRange: 60, surface: "base" },
          { key: "DeckHero", name: "DeckHero", actorId: ids.hero, x: 5, y: 4, sheet: "", sightRange: 60, surface: "upper" },
        ],
      }, async ({ sceneId, levelId, tokens }) => {
        const isGreenTpl = c => c[1] > c[0] + 18 && c[1] > c[2] + 18;
        await viewScene(pPage, sceneId);
        await waitStage(pPage, sceneId);
        await pPage.evaluate(({ b, d }) => {
          canvas.scene.tokens.get(b).object.control({ releaseOthers: true });
          canvas.scene.tokens.get(d).object.control({ releaseOthers: false });
        }, { b: tokens.BaseHero, d: tokens.DeckHero });
        await waitStats(pPage, "s => s.mode === 'sight' && s.viewers === 2");
        await settle(pPage);

        // 6a. Mid-preview deck toggle: start circle preview on Base from uncovered (6,4) (no upper tile at (7,5))
        //     extending under solid upper deck tile (6,6) -> base (5,5)!
        //     Pin Player One's user color to `#00ff00` so live preview fill is unambiguously green vs brown deck / gray stone.
        const origPlayerColor = await page.evaluate(async pid => {
          const u = game.users.get(pid);
          const prev = u.color?.css ?? String(u.color ?? "#ff6b35");
          await u.update({ color: "#00ff00" });
          return prev;
        }, ids.player);
        await pPage.waitForFunction(() => (game.user.color?.css ?? String(game.user.color ?? "")).toLowerCase() === "#00ff00", { timeout: 5000 });
        await settle(pPage);
        await pPage.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
        await waitStats(pPage, "s => s.plane === ''");
        await pPage.click('#scene-controls button.tool[data-tool="templateCircle"]');
        await waitStats(pPage, "s => s.tool === 'templateCircle'");
        const beforePrev = await pPage.screenshot().then(decodeShot);
        const openBasePt = await cellPoint(pPage, 6, 4, 0);
        const underDeckPt = await cellPoint(pPage, 5, 5, 0);
        await moveTo(pPage, openBasePt, 3);
        await pPage.mouse.down({ button: "left" });
        try {
          await moveTo(pPage, underDeckPt, 6);
          await waitStats(pPage, "s => s.gesture === 5");
          await pPage.waitForTimeout(140);
          const prevClosed = await pPage.screenshot().then(decodeShot);
          assert.ok(count(prevClosed, openBasePt.x - 16, openBasePt.y - 10, openBasePt.x + 16, openBasePt.y + 10, isGreenTpl) > 10,
            "uncovered base cell (6,4) shows green template preview (positive control)");
          assert.equal(difference(beforePrev, prevClosed, underDeckPt.x - 14, underDeckPt.y - 8, underDeckPt.x + 14, underDeckPt.y + 8), 0,
            "opaque upper deck clips base template preview at (5,5) to 0 RGB delta");

          // Toggle upperDeckOn OFF mid-preview -> (5,5) becomes green live without releasing mouse!
          await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("upperDeckOn", false));
          await pPage.waitForFunction(({ sid, lid, MODULE_ID }) =>
            game.scenes.get(sid)?.flags?.[MODULE_ID]?.features?.[lid]?.upperDeckOn === false,
            { sid: sceneId, lid: levelId, MODULE_ID }, { timeout: 8000 });
          await pPage.waitForTimeout(220);
          const prevOpened = await pPage.screenshot().then(decodeShot);
          assert.ok(count(prevOpened, underDeckPt.x - 16, underDeckPt.y - 10, underDeckPt.x + 16, underDeckPt.y + 10, isGreenTpl) > 10,
            "toggling upper deck OFF mid-preview immediately reveals green preview at (5,5)");

          // Toggle upperDeckOn back ON mid-preview (restoring default deletes override flag) -> re-occludes (5,5) to 0 green pixels!
          await page.evaluate(() => game.modules.get("foundry-isomap").api.setFeature("upperDeckOn", true));
          await pPage.waitForFunction(({ sid, lid, MODULE_ID }) =>
            game.scenes.get(sid)?.flags?.[MODULE_ID]?.features?.[lid]?.upperDeckOn !== false,
            { sid: sceneId, lid: levelId, MODULE_ID }, { timeout: 8000 });
          await pPage.waitForTimeout(220);
          const prevReclosed = await pPage.screenshot().then(decodeShot);
          assert.equal(count(prevReclosed, underDeckPt.x - 14, underDeckPt.y - 8, underDeckPt.x + 14, underDeckPt.y + 8, isGreenTpl), 0,
            "toggling upper deck back ON mid-preview re-occludes (5,5)");
        } finally {
          await pPage.keyboard.press("Escape");
          await pPage.mouse.up({ button: "left" });
          await page.evaluate(async ({ pid, col }) => {
            await game.users.get(pid)?.update({ color: col });
          }, { pid: ids.player, col: origPlayerColor });
        }
        await pPage.click('#scene-controls button.tool[data-tool="select"]');
        await waitStats(pPage, "s => s.tool === 'select'");

        // 6b. Top-vs-Base visibility + pill & delete-hitbox suppression (#136 Blocker #1):
        //     Add from Player One (`pPage`) so `tpl.owner === true` (removable delete pill!) — proving suppression
        //     is real on Top plane rather than merely non-owner read-only!
        //     Base template centered at (5,5) under solid upper deck MUST show 0 green delta AND NO clickable delete pill on Top!
        await settle(pPage);
        const topBase0 = await pPage.screenshot().then(decodeShot);
        const addTpl6b = await pPage.evaluate(async ({ sid, lid }) =>
          game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 5, y: 5, distance: 1.0, surface: "base", color: "#00ff00" },
          }), { sid: sceneId, lid: levelId });
        assert.equal(addTpl6b?.ok, true, `player adds base template at (5,5) (${JSON.stringify(addTpl6b)})`);
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const topWithTpl = await pPage.screenshot().then(decodeShot);
        assert.equal(difference(topBase0, topWithTpl, underDeckPt.x - 14, underDeckPt.y - 8, underDeckPt.x + 14, underDeckPt.y + 8), 0,
          "Top plane hides base template fill behind solid upper deck (0 RGB delta)");
        await moveTo(pPage, underDeckPt, 3);
        assert.equal((await stageState(pPage)).stats.hoverTemplate, "",
          "rejected v2 pill behind solid upper deck does NOT register hoverTemplate (no v1 fallthrough)");
        await click(pPage, underDeckPt);
        await pPage.waitForTimeout(200);
        assert.equal((await stageState(pPage)).stats.templates, 1,
          "clicking suppressed pill location on Top plane must NOT delete hidden base template");

        // Switch to Base plane -> green pixels appear AND pill/delete hitbox works!
        await pPage.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
        await waitStats(pPage, "s => s.plane === 'base'");
        await settle(pPage);
        const baseWithTpl = await pPage.screenshot().then(decodeShot);
        assert.ok(count(baseWithTpl, underDeckPt.x - 16, underDeckPt.y - 10, underDeckPt.x + 16, underDeckPt.y + 10, isGreenTpl) > 10,
          "Base plane reveals green template fill at (5,5) (positive control)");
        await moveTo(pPage, underDeckPt, 3);
        await waitStats(pPage, "s => s.hoverTemplate !== ''");
        await click(pPage, underDeckPt);
        await waitStats(pPage, "s => s.templates === 0");

        // 6c. 2-px off-center thin-beam `deck_overlaps` suppression vs transparent-hole positive control (#136 #1):
        await pPage.click('.isomap-surface-bar button.isomap-surface-btn[data-surface=""]');
        await waitStats(pPage, "s => s.plane === ''");
        await settle(pPage);
        // Base template at (6,2) directly under isolated 2-px off-center beam at upper (7,3): pill bbox hits beam -> suppressed!
        const addTplBeam = await pPage.evaluate(async ({ sid, lid }) =>
          game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 6, y: 2, distance: 0.5, surface: "base", color: "#00ff00" },
          }), { sid: sceneId, lid: levelId });
        assert.equal(addTplBeam?.ok, true, `player adds beam-occluded template at (6,2) (${JSON.stringify(addTplBeam)})`);
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const beamPt = await cellPoint(pPage, 6, 2, 0);
        await moveTo(pPage, beamPt, 3);
        assert.equal((await stageState(pPage)).stats.hoverTemplate, "",
          "2-px off-center upper beam suppresses base template pill & hitbox via conservative deck_overlaps");
        await click(pPage, beamPt);
        await pPage.waitForTimeout(180);
        assert.equal((await stageState(pPage)).stats.templates, 1, "clicking beam-occluded pill does not delete template");
        await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.template",
          { op: "clear", scene: sid, levelId: lid }), { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 0");

        // Open-hole control at base (8,5) (open deck hole (9,6) surrounded by solidDeck at (7,5), (8,4), (8,6)):
        // 1) At fit zoom (~0.8), base cell (8,5) IS drawn and all base cells are known (`screen_rect_known === true`),
        //    but the 2px-padded pill overlaps neighboring solidDeck tiles -> `screen_rect_known_v2 === false` MUST
        //    suppress both pill and delete hitbox without falling through to v1 (#136 Blocker #1)!
        const addTplHole = await pPage.evaluate(async ({ sid, lid }) =>
          game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 8, y: 5, distance: 0.5, surface: "base", color: "#00ff00" },
          }), { sid: sceneId, lid: levelId });
        assert.equal(addTplHole?.ok, true, `player adds open-hole template at (8,5) (${JSON.stringify(addTplHole)})`);
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const holeFitPt = await cellPoint(pPage, 8, 5, 0);
        await moveTo(pPage, holeFitPt, 3);
        assert.equal((await stageState(pPage)).stats.hoverTemplate, "",
          "low-zoom pill overlapping surrounding deck around (8,5) hole is suppressed without v1 fallthrough (#136 #1)");
        await click(pPage, holeFitPt);
        await pPage.waitForTimeout(180);
        assert.equal((await stageState(pPage)).stats.templates, 1,
          "clicking suppressed low-zoom hole pill does not delete template");

        // 2) Zooming into (8,5) shrinks the pill strictly inside the 1-cell open hole -> positive control hover & delete!
        await zoomPageAt(pPage, 8, 5, 6);
        const holeZoomPt = await cellPoint(pPage, 8, 5, 0);
        await moveTo(pPage, holeZoomPt, 3);
        await waitStats(pPage, "s => s.hoverTemplate !== ''");
        await click(pPage, holeZoomPt);
        await waitStats(pPage, "s => s.templates === 0");
        await pPage.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
        await pPage.waitForTimeout(120);
        await settle(pPage);

        // 6d. Partial-overhang template-occlusion control (#136 #1):
        //     upper (9,3) `halfOverhang` covers west half of base (8,2) while leaving center (8,2) uncovered ->
        //     uncovered neighbor (8,1) shows green (positive control), while opaque west overhang is NOT painted through!
        const beforeOverhang = await pPage.screenshot().then(decodeShot);
        await page.evaluate(async ({ sid, lid }) => {
          await game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 8, y: 2, distance: 1.0, surface: "base", color: "#00ff00" },
          });
        }, { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const afterOverhang = await pPage.screenshot().then(decodeShot);
        const overPosPt = await cellPoint(pPage, 8, 1, 0);
        assert.ok(count(afterOverhang, overPosPt.x - 16, overPosPt.y - 10, overPosPt.x + 16, overPosPt.y + 10, isGreenTpl) > 10,
          "uncovered neighbor (8,1) of partial-overhang template draws green (positive control)");
        const overCenter = await cellPoint(pPage, 8, 2, 0);
        const zOver = (await stageState(pPage)).view.zoom;
        const westOverX = Math.round(overCenter.x - 24 * zOver);
        assert.equal(difference(beforeOverhang, afterOverhang, westOverX - 6, overCenter.y - 4, westOverX + 6, overCenter.y + 4), 0,
          "partial opaque deck overhang is NOT painted through by base template fill/stroke");
        await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.template",
          { op: "clear", scene: sid, levelId: lid }), { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 0");

        // 6d-ii. Near-tip diamond overhang sample (#183 #1):
        //        upper (8,2) `tipTab` has ONLY a 2x2 opaque tab at local [122,124)x[31,33) (relative [58,60)x[-1,1),
        //        strictly inside the diamond tip but outside the old 10-strip inscribed half-span of 55.65px) ->
        //        `deck_overlaps_diamond` MUST occlude base (7,1)'s known interior fill (0 RGB delta at center & tip),
        //        while uncovered neighbor (6,1) draws green (positive control)!
        const beforeTip = await pPage.screenshot().then(decodeShot);
        await page.evaluate(async ({ sid, lid }) => {
          await game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 7, y: 1, distance: 1.0, surface: "base", color: "#00ff00" },
          });
        }, { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const afterTip = await pPage.screenshot().then(decodeShot);
        const tipNeighborPt = await cellPoint(pPage, 6, 1, 0);
        assert.ok(count(afterTip, tipNeighborPt.x - 16, tipNeighborPt.y - 10, tipNeighborPt.x + 16, tipNeighborPt.y + 10, isGreenTpl) > 10,
          "uncovered neighbor (6,1) of near-tip overhang template draws green (positive control)");
        const tipCenter = await cellPoint(pPage, 7, 1, 0);
        const zTip = (await stageState(pPage)).view.zoom;
        const eastTipX = Math.round(tipCenter.x + 58 * zTip);
        assert.equal(difference(beforeTip, afterTip, tipCenter.x - 14, tipCenter.y - 8, tipCenter.x + 14, tipCenter.y + 8), 0,
          "near-tip 2x2 opaque tab [122,124)x[31,33) suppresses known interior fill at base (7,1) center (0 RGB delta)");
        assert.equal(difference(beforeTip, afterTip, eastTipX - 4, tipCenter.y - 3, eastTipX + 4, tipCenter.y + 3), 0,
          "near-tip 2x2 opaque tab [122,124)x[31,33) is NOT painted through by base template fill/stroke");
        await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.template",
          { op: "clear", scene: sid, levelId: lid }), { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 0");

        // 6e. Fog off/on & sight-coverage changes on the SAME XY (5,7) behind `sightDoor` (#137):
        await page.evaluate(async ({ b, sid }) => {
          await game.scenes.get(sid).update({ "fog.mode": CONST.FOG_EXPLORATION_MODES.DISABLED });
          await game.scenes.get(sid).tokens.get(b).update({ x: 200, y: 700 }, { animate: false });
        }, { b: tokens.BaseHero, sid: sceneId });
        await pPage.waitForFunction(({ sid, b }) =>
          game.scenes.get(sid)?.fog?.mode === CONST.FOG_EXPLORATION_MODES.DISABLED
          && game.scenes.get(sid)?.tokens?.get(b)?.x === 200, { sid: sceneId, b: tokens.BaseHero }, { timeout: 6000 });
        await pPage.evaluate(id => canvas.scene.tokens.get(id).object.control({ releaseOthers: true }), tokens.BaseHero);
        await waitStats(pPage, "s => s.mode === 'sight' && s.viewers === 1");
        await pPage.click('.isomap-surface-bar button.isomap-surface-btn[data-surface="base"]');
        await waitStats(pPage, "s => s.plane === 'base'");
        await settle(pPage);
        const sameXyPt = await cellPoint(pPage, 5, 7, 0);
        const beforeSameXy = await pPage.screenshot().then(decodeShot);
        await page.evaluate(async ({ sid, lid }) => {
          await game.users.activeGM.query("foundry-isomap.template", {
            op: "add", scene: sid, levelId: lid, template: { kind: "circle", x: 5, y: 7, distance: 1.0, surface: "base", color: "#00ff00" },
          });
        }, { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.templates === 1");
        await settle(pPage);
        const unseenSameXy = await pPage.screenshot().then(decodeShot);
        assert.equal(difference(beforeSameXy, unseenSameXy, sameXyPt.x - 14, sameXyPt.y - 8, sameXyPt.x + 14, sameXyPt.y + 8), 0,
          "fog=false & closed sightDoor: unseen (5,7) shows 0 RGB template delta");

        // Open sightDoor -> SAME XY (5,7) becomes seen -> green appears!
        await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "sightDoor", state: "open", expected: "closed" }), { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.doors?.sightDoor === 'open'");
        await settle(pPage);
        const seenSameXy = await pPage.screenshot().then(decodeShot);
        assert.ok(count(seenSameXy, sameXyPt.x - 16, sameXyPt.y - 10, sameXyPt.x + 16, sameXyPt.y + 10, isGreenTpl) > 10,
          "opening sightDoor reveals template on SAME XY (5,7)");

        // Enable fog exploration so (5,7) is remembered, close sightDoor -> remembered template visible with fog=true,
        // then switch fog=false -> SAME XY (5,7) drops back to 0 green pixels (`seen_grid` honors snap.fog)!
        await page.evaluate(sid => game.scenes.get(sid).update({ "fog.mode": CONST.FOG_EXPLORATION_MODES.INDIVIDUAL }), sceneId);
        await pPage.waitForFunction(sid =>
          game.scenes.get(sid)?.fog?.mode === CONST.FOG_EXPLORATION_MODES.INDIVIDUAL, sceneId, { timeout: 6000 });
        await waitStats(pPage, "s => s.explored > 0");
        await settle(pPage);
        await page.evaluate(({ sid, lid }) => game.users.activeGM.query("foundry-isomap.mapAction",
          { op: "door", scene: sid, levelId: lid, id: "sightDoor", state: "closed", expected: "open" }), { sid: sceneId, lid: levelId });
        await waitStats(pPage, "s => s.doors?.sightDoor === 'closed'");
        await settle(pPage);
        const fogOnSameXy = await pPage.screenshot().then(decodeShot);
        assert.ok(count(fogOnSameXy, sameXyPt.x - 16, sameXyPt.y - 10, sameXyPt.x + 16, sameXyPt.y + 10, isGreenTpl) > 8,
          "fog=true remembers explored (5,7) and keeps template visible behind closed sightDoor");
        await page.evaluate(sid => game.scenes.get(sid).update({ "fog.mode": CONST.FOG_EXPLORATION_MODES.DISABLED }), sceneId);
        await pPage.waitForFunction(sid =>
          game.scenes.get(sid)?.fog?.mode === CONST.FOG_EXPLORATION_MODES.DISABLED, sceneId, { timeout: 6000 });
        await pPage.waitForTimeout(150);
        await settle(pPage);
        const fogOffSameXy = await pPage.screenshot().then(decodeShot);
        assert.equal(count(fogOffSameXy, sameXyPt.x - 14, sameXyPt.y - 8, sameXyPt.x + 14, sameXyPt.y + 8, isGreenTpl), 0,
          "toggling fog=false immediately clears remembered template on SAME XY (5,7)");
      });
    } finally {
      if (gm2) await gm2.context.close();
      if (p1) await p1.context.close();
      await page.evaluate(async ({ uid, aid }) => {
        const a = game.actors.get(aid);
        const effs = a?.effects.map(e => e.id) ?? [];
        if (effs.length) await a.deleteEmbeddedDocuments("ActiveEffect", effs);
        await game.users.get(uid)?.delete();
      }, { uid: gm2Id, aid: ids.hero });
    }
  });
}
