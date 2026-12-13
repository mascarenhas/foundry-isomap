import assert from "node:assert/strict";
import { join } from "./browser.mjs";
import { publish } from "./bundle.mjs";
import { dataPath } from "./foundry-data.mjs";
import { cellPoint, controlled, settle, stageState, viewScene, waitStage, waitStats } from "./harness.mjs";
import { decode, difference } from "./png.mjs";
import { stackedDungeonFixture } from "./v2-fixtures.mjs";

const row = (id, popout = false) => `${popout ? "#combat-popout" : "#sidebar"} .combatant[data-combatant-id="${id}"]`;
const name = id => `${row(id)} .name`;
const pan = (id, popout = false) => `${row(id, popout)} [data-action="panToCombatant"]`;
const ping = id => `${row(id)} [data-action="pingCombatant"]`;
const park = page => page.mouse.move(720, 865);
const camera = async page => (await stageState(page)).view;

async function showTracker(page, combatId) {
  await page.waitForFunction(id => game.combats.has(id), combatId);
  await page.evaluate(async id => {
    await game.settings.set("foundry-isomap", "flicker", false);
    ui.combat.activate();
    await ui.combat.render({ combat: game.combats.get(id) });
    ui.notifications.clear();
  }, combatId);
  await page.waitForSelector("#sidebar .combatant[data-combatant-id]");
  const p = await cellPoint(page, 5, 5);
  await page.mouse.move(p.x, p.y);
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(40);
  }
  await park(page);
  await settle(page);
}

async function center(page, x, y, zoom) {
  await waitStats(page, `(s,v)=>Math.abs(v.camX-${(x - y) * 64})<.01 && Math.abs(v.camY-${(x + y) * 32})<.01`);
  assert.equal((await camera(page)).zoom, zoom);
}

async function sample(page, point, radius) {
  return decode(await page.screenshot({ clip: {
    x: Math.round(point.x) - radius, y: Math.round(point.y) - radius, width: radius * 2, height: radius * 2,
  } }));
}

async function hoverCheck(page, id, point, visible) {
  await park(page);
  await settle(page);
  const before = await sample(page, point, 7);
  await page.hover(name(id));
  await settle(page);
  const delta = difference(before, await sample(page, point, 7));
  if (visible) assert.ok(delta > 2, `visible Tracker hover changed the figure's front edge (${delta})`);
  else assert.ok(delta < 0.5, `hidden Tracker figure left no highlight (${delta})`);
  await park(page);
  await settle(page);
  assert.ok(difference(before, await sample(page, point, 7)) < 0.5, "hover-out restores the prior pixels");
}

async function offPlane(page, ids) {
  const path = "isomap-tests/track-bands.zip";
  publish(dataPath, path, stackedDungeonFixture());
  const sid = await page.evaluate(async path => (await Scene.create({
    name: "Tracker planes", navigation: true, tokenVision: false, width: 1600, height: 1400, padding: 0,
    grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 2, units: "m" },
    levels: [{ name: "Main", elevation: { bottom: 0, top: 30 }, background: { src: `#${path}` } }],
  })).id, path);
  try {
    await viewScene(page, sid);
    await waitStage(page, sid);
    const created = await page.evaluate(async actor => {
      const level = canvas.level.id;
      const doc = await game.actors.get(actor).getTokenDocument({ x: 700, y: 500, level });
      const [t] = await canvas.scene.createEmbeddedDocuments("Token", [{ ...doc.toObject(), x: 700, y: 500, level,
        flags: { "foundry-isomap": { surface: { levelId: level, band: "catwalk" } } } }]);
      const encounter = await foundry.documents.Combat.implementation.create({ active: true, scene: canvas.scene.id });
      const [c] = await foundry.documents.TokenDocument.implementation.createCombatants([t], { combat: encounter });
      return { token: t.id, row: c.id, encounter: encounter.id };
    }, ids.goblin);
    await showTracker(page, created.encounter);
    await page.click('.isomap-surface-btn[data-surface="base"]');
    await waitStats(page, `s=>s.plane==='base' && !s.shown.includes('${created.token}')`);
    const view = await camera(page);
    await page.click(name(created.row));
    await settle(page);
    assert.deepEqual(await camera(page), view, "clicking an off-plane row cannot center the camera");
    assert.equal((await stageState(page)).stats.plane, "base");
  } finally {
    await viewScene(page, ids.iso);
    await waitStage(page, ids.iso);
    await page.evaluate(id => game.scenes.get(id).delete(), sid);
  }
}

export async function runTrackerTests({ run, browser, page, ids, reset }) {
  await run("67. Tracker row hover, pan and ping use isometric visibility, not native PIXI sight", async () => {
    await reset();
    const { Hero, Goblin, Scout } = ids.tokens;
    const rows = await page.evaluate(async ({ Hero, Goblin, Scout }) => {
      // Barely any native range. The shrine's bundle lamp reaches (3,3); PIXI has no such lamp.
      await canvas.scene.updateEmbeddedDocuments("Token", [
        { _id: Hero, "sight.range": 1 }, { _id: Goblin, x: 300, y: 300, "sight.enabled": false },
      ], { animate: false });
      const combat = await foundry.documents.Combat.implementation.create({ active: true, scene: canvas.scene.id });
      const docs = [Hero, Goblin, Scout].map(id => canvas.scene.tokens.get(id));
      const members = await foundry.documents.TokenDocument.implementation.createCombatants(docs, { combat });
      return { combat: combat.id, ...Object.fromEntries(members.map(c => [c.tokenId, c.id])) };
    }, ids.tokens);
    const { page: p, context } = await join(browser, "Player One");
    const sidebar = await page.evaluate(() => ({ tab: ui.sidebar.tabGroups.primary, expanded: ui.sidebar.expanded }));
    try {
      await waitStage(p, ids.iso);
      await showTracker(page, rows.combat);
      await showTracker(p, rows.combat);
      await p.waitForFunction(id => canvas.scene.tokens.get(id).object.visible === false, Goblin);
      await waitStats(p, `s=>s.mode==='sight' && s.shown.includes('${Goblin}')`);
      await hoverCheck(p, rows[Goblin], await cellPoint(p, 3.5, 3.5), true);
      const before = await camera(p);
      await p.click(pan(rows[Goblin]));
      await center(p, 3, 3, before.zoom);
      assert.deepEqual(await controlled(p), ["Hero"], "explicit Pan To doesn't control a foreign token");
      assert.equal(await p.evaluate(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => n.textContent.includes(game.i18n.localize("COMBATANT.WarnNonVisibleToken")))), false);

      // The outgoing native ping must be replaced, not doubled. On the GM's map the
      // short pulse is distinct from hover, and must disappear without moving the camera.
      await page.evaluate(player => {
        globalThis.trackerEvents = [];
        globalThis.onTrackerEvent = (id, a) => {
          if (id === player && (a.ping || a["foundry-isomap"]?.ping)) trackerEvents.push(a);
        };
        game.socket.on("userActivity", onTrackerEvent);
      }, ids.player);
      // The wall-adjacent, native-invisible Goblin is the important case: the
      // pulse may overhang a pillar's shadow, but its anchor is visible.
      const gmBefore = await camera(page);
      const at = await cellPoint(page, 3, 3);
      const bare = await sample(page, at, 58);
      const origin = await cellPoint(p, 3, 3);
      await p.hover(ping(rows[Goblin]));
      await settle(p);
      const localBare = await sample(p, origin, 58);
      await p.click(ping(rows[Goblin]));
      await page.waitForFunction(() => trackerEvents.length > 0);
      let peak = 0, localPeak = 0;
      for (let i = 0; i < 8 && (peak < 1 || localPeak < 1); i++) {
        const [gmSample, playerSample] = await Promise.all([sample(page, at, 58), sample(p, origin, 58)]);
        peak = Math.max(peak, difference(bare, gmSample));
        localPeak = Math.max(localPeak, difference(localBare, playerSample));
        await page.waitForTimeout(55);
      }
      assert.ok(localPeak > 0.5, `sending player sees Tracker pulse (${localPeak})`);
      assert.ok(peak > 0.5, `remote GM sees Tracker pulse (${peak})`);
      await page.waitForTimeout(1400);
      assert.ok(difference(bare, await sample(page, at, 58)) < 0.2, "one-shot pulse expires");
      assert.ok(difference(localBare, await sample(p, origin, 58)) < 0.2, "outgoing pulse expires locally");
      const events = await page.evaluate(() => trackerEvents);
      assert.equal(events.length, 1);
      assert.equal(events[0]["foundry-isomap"].ping.tokenId, Goblin);
      assert.ok(!events[0].ping);
      assert.equal(await p.evaluate(() => [...document.querySelectorAll("#notifications .notification")]
        .some(n => n.textContent.includes(game.i18n.localize("COMBATANT.WarnNonVisibleToken")))), false);
      assert.deepEqual(await camera(page), gmBefore);
      await page.click(name(rows[Hero]));
      await center(page, 5, 5, gmBefore.zoom);
      assert.deepEqual(await controlled(page), ["Hero"], "native activation still controls the token");

      // Popout activation uses its own DOM root after rerender. Native pans without a
      // tracker row and a second centering request while dragging are not camera commands.
      await p.evaluate(async () => { await ui.combat.renderPopout(); await ui.combat.render(); });
      await p.click(pan(rows[Hero], true));
      await center(p, 5, 5, before.zoom);
      await p.evaluate(async () => { await ui.combat.popout.close({ animate: false }); });
      const centered = await camera(p);
      await p.evaluate(() => canvas.animatePan({ x: 1450, y: 450, duration: 100 }));
      await settle(p);
      assert.deepEqual(await camera(p), centered);
      await p.mouse.move(660, 460);
      await p.mouse.down({ button: "middle" });
      try {
        await p.mouse.move(715, 486, { steps: 8 });
        await waitStats(p, "s=>s.gesture===2");
        const local = await camera(p);
        await p.locator(pan(rows[Goblin])).evaluate(el => el.click());
        await p.waitForTimeout(350);
        assert.deepEqual(await camera(p), local, "busy gesture wins over Pan To");
      } finally {
        await p.mouse.up({ button: "middle" });
      }
      await settle(p);

      // Inverse visibility mismatch: V14 sees the whole bare Scene. The Library walls
      // must still conceal Scout even when native Tracker permits hover, pan and ping.
      await page.evaluate(async id => {
        await canvas.scene.update({ "environment.globalLight.enabled": true });
        await canvas.scene.tokens.get(id).update({ "sight.range": 120 });
      }, Hero);
      await p.waitForFunction(id => canvas.scene.tokens.get(id).object.visible === true, Scout);
      await waitStats(p, `s=>!s.shown.includes('${Scout}')`);
      await p.evaluate(() => game.modules.get("foundry-isomap").api.stage.fitView());
      await settle(p);
      const locked = await camera(p);
      await hoverCheck(p, rows[Scout], await cellPoint(p, 14.5, 4.5), false);
      // This time the full-map GM really emits a pulse. Despite receiving its
      // token id the player must not see a single changed pixel behind the wall.
      await page.evaluate(() => canvas.tokens.releaseAll());
      await waitStats(page, "s=>s.mode==='full' && s.controlled===0");
      await p.evaluate(id => {
        globalThis.scoutPulse = false;
        const listen = (_, activity) => {
          if (activity["foundry-isomap"]?.ping?.tokenId !== id) return;
          game.socket.off("userActivity", listen);
          globalThis.scoutPulse = true;
        };
        game.socket.on("userActivity", listen);
      }, Scout);
      const remote = await cellPoint(p, 14, 4);
      const obscured = await sample(p, remote, 34);
      await page.click(ping(rows[Scout]));
      await p.waitForFunction(() => globalThis.scoutPulse);
      for (let i = 0; i < 5; i++) {
        await p.waitForTimeout(75);
        assert.equal(difference(obscured, await sample(p, remote, 34)), 0, "no behind-wall pulse pixels");
      }
      await p.click(pan(rows[Scout]));
      await p.click(ping(rows[Scout]));
      await settle(p);
      assert.deepEqual(await camera(p), locked);
      await page.evaluate(id => canvas.scene.tokens.get(id).update({ hidden: true }), Goblin);
      await waitStats(p, `s=>!s.shown.includes('${Goblin}')`);
      await p.click(pan(rows[Goblin]));
      await p.click(ping(rows[Goblin]));
      await settle(p);
      assert.deepEqual(await camera(p), locked);
      await page.evaluate(id => canvas.scene.tokens.get(id).actor.toggleStatusEffect("blind", { active: true }), Hero);
      await waitStats(p, "s=>s.mode==='blank'");
      await p.click(pan(rows[Hero]));
      await p.click(ping(rows[Hero]));
      await settle(p);
      assert.deepEqual(await camera(p), locked);
      assert.equal(await page.evaluate(() => trackerEvents.length), 1, "no hidden, occluded or BLANK pings escape");
      await offPlane(page, ids);
    } finally {
      await context.close();
      await page.evaluate(async sidebar => {
        if (globalThis.onTrackerEvent) game.socket.off("userActivity", onTrackerEvent);
        delete globalThis.trackerEvents;
        delete globalThis.onTrackerEvent;
        if (sidebar.tab) ui.sidebar.changeTab(sidebar.tab, "primary");
        if (!sidebar.expanded && ui.sidebar.expanded) await ui.sidebar.collapse();
      }, sidebar);
      await reset();
    }
  });
}
