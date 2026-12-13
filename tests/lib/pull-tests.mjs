import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { publish } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import { cellPoint, controlled, drag, sceneFlags, settle, stageState, viewScene, waitStage, waitStats } from "./harness.mjs";
import { decode, luma, mean } from "./png.mjs";
import { stackedSightSecurityFixture } from "./v2-fixtures.mjs";
import { MODULE_ID } from "./world.mjs";

const BUTTON = '#scene-controls button.tool[data-tool="isomapPull"]';

async function camera(page) {
  const { camX, camY, zoom } = (await stageState(page)).view;
  return { camX, camY, zoom };
}

async function zoomIn(page) {
  const before = await camera(page);
  await page.mouse.move(830, 520);
  await page.mouse.wheel(0, -120);
  await waitStats(page, `(s,v) => s.settled && v.zoom > ${before.zoom}`);
  return camera(page);
}

async function query(from, to, request) {
  return from.evaluate(({ to, request }) => game.users.get(to).query("foundry-isomap.pullView", request,
    { timeout: 3000 }), { to, request });
}

async function pull(gm, player, id) {
  await gm.waitForFunction(id => {
    const user = game.users.get(id);
    return user.active && user.viewedScene === canvas.scene.id && user.viewedLevel === canvas.level.id;
  }, id);
  const before = await camera(player);
  const expected = await zoomIn(gm);
  assert.notEqual(before.zoom, expected.zoom);
  assert.ok(before.camX !== expected.camX && before.camY !== expected.camY, "pull moves both axes");
  await gm.evaluate(() => ui.notifications.clear());
  await gm.click(BUTTON);
  await gm.waitForFunction(() => [...document.querySelectorAll("#notifications .notification")]
    .some(n => n.textContent.includes(game.i18n.format("ISOMAP.Pulled", { n: 1, m: 1 }))));
  await waitStats(player, `(s,v) => Math.abs(v.camX - ${expected.camX}) < 0.002
    && Math.abs(v.camY - ${expected.camY}) < 0.002 && Math.abs(v.zoom - ${expected.zoom}) < 0.00002`);
  await settle(player);
  assert.deepEqual(await camera(player), expected, "the actual camera reached the GM center and scale");
}

async function createStacked(page, ids) {
  const path = "isomap-tests/pull-stacked.zip";
  publish(dataPath, path, stackedSightSecurityFixture());
  return page.evaluate(async ({ path, ids, module }) => {
    const scene = await Scene.create({
      name: "View Pull", navigation: true, ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED },
      width: 1500, height: 1000, padding: 0, tokenVision: true,
      grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 5, units: "ft" },
      fog: { mode: CONST.FOG_EXPLORATION_MODES.INDIVIDUAL },
      environment: { darknessLevel: 0.9, globalLight: { enabled: false } },
      levels: [{ name: "Main", elevation: { bottom: 0, top: 30 }, background: { src: `#${path}` } }],
    });
    const level = scene.levels.contents[0].id;
    const tokens = [];
    for (const [actorId, x] of [[ids.hero, 2], [ids.goblin, 7]]) {
      const token = await game.actors.get(actorId).getTokenDocument({ level, x: x * 100, y: 500 });
      tokens.push({ ...token.toObject(), sight: { enabled: true, range: 60, angle: 360 },
        flags: { [module]: { spritesheet: "", surface: { levelId: level, band: "base" } } } });
    }
    const made = await scene.createEmbeddedDocuments("Token", tokens);
    return { id: scene.id, npc: made.find(t => t.actorId === ids.goblin).id };
  }, { path, ids, module: MODULE_ID });
}

export async function runPullTests({ run, browser, page, ids, reset }) {
  await run("59. Pull Players to View is GM-authenticated, one-shot, Scene/Level-bound and sight-safe", async () => {
    await reset({ globalLight: true });
    const { context, page: p } = await join(browser, "Player One");
    let stacked;
    let stale;
    try {
      await waitStage(p, ids.iso);
      await waitStats(p, "s => s.mode === 'sight'");
      assert.equal(await p.locator(BUTTON).count(), 0);
      assert.equal(await p.evaluate(() => !!ui.controls.controls.tokens.tools.isomapPull), false);
      stale = await page.evaluateHandle(() => ui.controls.controls.tokens.tools.isomapPull.onChange);
      const selection = await controlled(p);
      const flags = await sceneFlags(page);
      await pull(page, p, ids.player);
      const pulled = await camera(p);
      await drag(p, { x: 770, y: 500 }, { x: 670, y: 435 }, { button: "middle", hold: () => p.waitForTimeout(350) });
      await settle(p);
      const moved = await camera(p);
      assert.ok(Math.abs(moved.camX - pulled.camX) > 20 && Math.abs(moved.camY - pulled.camY) > 20);
      await zoomIn(p);
      assert.deepEqual(await camera(page), pulled, "local pan and zoom do not move the GM");
      assert.deepEqual(await controlled(p), selection);
      assert.deepEqual(await sceneFlags(page), flags, "pull writes no game state");

      const request = await page.evaluate(module => {
        const stage = game.modules.get(module).api.stage;
        return { sceneId: stage.scene.id, levelId: stage.bridge.levelId, bundleSrc: stage.mountedBundleSrc,
          camX: 0, camY: 480, zoom: 1.3 };
      }, MODULE_ID);
      const after = await camera(p);
      for (const bad of [{ sceneId: ids.plain }, { levelId: "other" }, { bundleSrc: "#other.zip" },
        { zoom: 0 }, { camX: "1" }, { camY: null }]) {
        assert.equal(await query(page, ids.player, { ...request, ...bad }), false, JSON.stringify(bad));
      }
      // A real non-GM sender tries to claim the GM's identity on both target roles.
      const gm = await page.evaluate(() => game.user.id);
      const otherId = await page.evaluate(async () =>
        (await User.create({ name: "Camera Guest", role: CONST.USER_ROLES.PLAYER })).id);
      let guest;
      try {
        guest = await join(browser, "Camera Guest");
        await waitStage(guest.page, ids.iso);
        const fake = { ...request, user: gm, userId: gm, isGM: true };
        assert.equal(await query(guest.page, ids.player, fake), false);
        assert.equal(await query(guest.page, gm, fake), false);
        await settle(p);
        assert.deepEqual(await camera(p), after);
        assert.deepEqual(await camera(page), pulled);
        await waitStats(guest.page, "s => s.mode === 'blank'");
        const blank = await camera(guest.page);
        assert.equal(await query(page, otherId, request), false);
        await settle(guest.page);
        assert.deepEqual(await camera(guest.page), blank, "no queued camera change in BLANK");
      } finally {
        await guest?.context.close();
        await page.evaluate(async id => { await game.users.get(id).delete(); }, otherId);
      }

      // While panning, the local user keeps the gesture, not a deferred pull after release.
      await drag(p, { x: 720, y: 420 }, { x: 810, y: 480 }, { button: "middle", hold: async () => {
        await waitStats(p, "s => s.gesture === 2");
        assert.equal(await query(page, ids.player, request), false);
        await p.waitForTimeout(350);
      } });
      await settle(p);
      assert.notEqual((await camera(p)).zoom, request.zoom);
      await viewScene(p, ids.plain);
      await p.waitForFunction(module => !game.modules.get(module).api.stage, MODULE_ID);
      assert.equal(await query(page, ids.player, request), false);
      assert.equal(await p.evaluate(() => canvas.scene.id), ids.plain);

      stacked = await createStacked(page, ids);
      for (const client of [page, p]) {
        await viewScene(client, stacked.id);
        await waitStage(client, stacked.id);
      }
      assert.equal(await stale.evaluate(click => click()), false, "a previous Scene's callback cannot pull this Scene");
      await p.click('.isomap-surface-btn[data-surface="base"]');
      await waitStats(p, "s => s.mode === 'sight' && s.plane === 'base'");
      assert.equal(await p.locator('.isomap-surface-btn[data-surface="upper"]').count(), 0);
      await page.click('.isomap-surface-btn[data-surface="upper"]');
      await waitStats(page, "s => s.plane === 'upper'");
      const before = (await stageState(p)).stats;
      assert.ok(!before.shown.includes(stacked.npc));
      await pull(page, p, ids.player);
      const now = (await stageState(p)).stats;
      assert.equal(now.plane, "base", "GM cannot pull a player to an inaccessible upper band");
      assert.equal(now.mode, "sight");
      assert.equal(now.explored, before.explored);
      assert.deepEqual(now.shown, before.shown);
      const npc = await cellPoint(p, 7, 5, 25);
      assert.ok(npc.x > 150 && npc.x < 1100 && npc.y > 100 && npc.y < 800);
      assert.ok(luma(mean(decode(await p.screenshot()), npc.x, npc.y)) < 5, "no pixels from the room behind the sight wall");
    } finally {
      await stale?.dispose();
      await context.close();
      await reset();
      if (stacked) await page.evaluate(async id => { await game.scenes.get(id).delete(); }, stacked.id);
    }
  });
}
